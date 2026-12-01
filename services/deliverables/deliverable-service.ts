import type { Db, Queryable } from "@/lib/db/types";
import { audit } from "@/lib/audit";
import { endOfDayIST } from "@/lib/clock";
import { canonicalType, deliverableStatus, extractUrls, normaliseEvidenceUrl, parseDeliverables, type DeliverableItem } from "@/lib/rules/deliverables";
import { scheduleJob } from "@/lib/jobs/schedule";
import type { InboundExtraction } from "@/lib/gemini/schemas";
import type { Invitation } from "@/types/domain";

/** Create tracking rows for a newly confirmed invitation (from the stored plan or the brief). */
export async function createDeliverables(q: Queryable, inv: Invitation): Promise<number> {
  const planRow = await q.query<{ deliverables_plan: { items: DeliverableItem[] } | null }>("select deliverables_plan from invitations where id = $1", [inv.id]);
  const plan = planRow.rows[0]?.deliverables_plan?.items?.length ? planRow.rows[0].deliverables_plan!.items : parseDeliverables(inv.deliverables).items;
  let n = 0;
  for (const it of plan) {
    const r = await q.query(
      `insert into deliverables (invitation_id, deliverable_type, description, quantity, due_date) values ($1,$2,$3,$4,$5)
       on conflict (invitation_id, deliverable_type) do nothing returning id`,
      [inv.id, it.type, it.type === "brief" ? inv.deliverables : `${it.quantity} ${it.label}${it.quantity > 1 ? "s" : ""} (brief: ${inv.deliverables})`, it.quantity, inv.postDeadline],
    );
    n += r.rows.length;
  }
  await scheduleJob(q, { type: "DELIVERABLE_DEADLINE", scheduledAt: endOfDayIST(inv.postDeadline), idempotencyKey: `deliverable-deadline:${inv.id}`, invitationId: inv.id, campaignId: inv.campaignId });
  await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, actorType: "SYSTEM", action: "DELIVERABLES_CREATED", newValue: plan });
  return n;
}

/**
 * Record evidence from a creator email. Each new unique link counts once toward one deliverable;
 * duplicate links never add credit. Links are stored, never fetched (no server-side requests).
 */
export async function recordSubmission(q: Queryable, inv: Invitation, x: InboundExtraction, messageId: string, text: string, now: Date): Promise<string> {
  const dels = (await q.query("select * from deliverables where invitation_id = $1 order by created_at", [inv.id])).rows;
  if (!dels.length) return "No deliverables are being tracked for this invitation.";
  const assigned = new Set<string>();
  const credit = new Map<string, string[]>(); // deliverable id -> urls
  const byType = new Map(dels.map((d) => [d.deliverable_type as string, d]));

  for (const item of x.submitted_items) {
    const c = canonicalType(item.type);
    const d = c ? byType.get(c.type) : undefined;
    if (!d) continue;
    for (const raw of item.urls) {
      const u = normaliseEvidenceUrl(raw);
      if (!u || assigned.has(u)) continue;
      assigned.add(u);
      credit.set(d.id as string, [...(credit.get(d.id as string) ?? []), u]);
    }
  }
  // Unlabelled links: only assign when exactly one deliverable is still outstanding.
  const allUrls = new Set([...x.deliverable_evidence_urls.map((u) => normaliseEvidenceUrl(u)).filter(Boolean) as string[], ...extractUrls(text)]);
  const leftovers = [...allUrls].filter((u) => !assigned.has(u));
  const outstanding = dels.filter((d) => ["PENDING", "PARTIALLY_SUBMITTED", "OVERDUE"].includes(d.status as string));
  if (leftovers.length && outstanding.length === 1) credit.set(outstanding[0].id as string, [...(credit.get(outstanding[0].id as string) ?? []), ...leftovers]);

  const unassigned = leftovers.length && outstanding.length !== 1 ? leftovers : [];
  for (const d of dels) {
    const urls = credit.get(d.id as string) ?? [];
    let added = 0;
    for (const u of urls) {
      const ins = await q.query(
        "insert into deliverable_evidence (deliverable_id, invitation_id, url, message_id) values ($1,$2,$3,$4) on conflict (invitation_id, url) do nothing returning id",
        [d.id, inv.id, u, messageId],
      );
      added += ins.rows.length;
    }
    if (!added) continue;
    const cnt = Number((await q.query<{ n: number }>("select count(*)::int as n from deliverable_evidence where deliverable_id = $1", [d.id])).rows[0].n);
    const overdue = (d.status as string) === "OVERDUE";
    const status = deliverableStatus(Number(d.quantity), cnt, false, overdue);
    await q.query(
      "update deliverables set submitted_quantity = $2, status = $3, evidence_url = coalesce(evidence_url, $4), evidence_message_id = $5, submitted_at = case when $3 = 'SUBMITTED' then $6::timestamptz else submitted_at end where id = $1",
      [d.id, cnt, status, urls[0], messageId, now],
    );
    await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, actorType: "CREATOR", action: "DELIVERABLE_SUBMITTED", previousValue: { status: d.status, submitted: d.submitted_quantity }, newValue: { type: d.deliverable_type, status, submitted: cnt, urls } });
  }
  if (unassigned.length) await audit(q, { invitationId: inv.id, actorType: "CREATOR", action: "DELIVERABLE_EVIDENCE_UNASSIGNED", newValue: unassigned, reason: "Links could not be matched to a specific deliverable; manager review needed." });

  const fresh = (await q.query("select deliverable_type, quantity, submitted_quantity, status from deliverables where invitation_id = $1 order by created_at", [inv.id])).rows;
  return fresh.map((d) => `${d.deliverable_type}: ${Math.min(Number(d.submitted_quantity), Number(d.quantity))}/${d.quantity} received`).join("; ");
}

/** Deadline job: anything not fully submitted by the end of the posting day becomes OVERDUE. */
export async function markOverdue(db: Db, invitationId: string): Promise<number> {
  return db.tx(async (q) => {
    const r = await q.query(
      "update deliverables set status = 'OVERDUE' where invitation_id = $1 and status in ('PENDING','PARTIALLY_SUBMITTED') returning id, deliverable_type",
      [invitationId],
    );
    if (r.rows.length) await audit(q, { invitationId, actorType: "SCHEDULER", action: "DELIVERABLE_OVERDUE", newValue: r.rows.map((x) => x.deliverable_type) });
    return r.rows.length;
  });
}

export async function verifyDeliverable(db: Db, deliverableId: string, managerEmail: string, now: Date): Promise<void> {
  await db.tx(async (q) => {
    const d = (await q.query("select * from deliverables where id = $1 for update", [deliverableId])).rows[0];
    if (!d) throw new Error("Deliverable not found");
    if (Number(d.submitted_quantity) < Number(d.quantity)) throw new Error("Only fully submitted deliverables can be verified");
    await q.query("update deliverables set status = 'VERIFIED', verified_at = $2, verified_by = $3 where id = $1", [deliverableId, now, managerEmail]);
    await audit(q, { invitationId: d.invitation_id as string, actorType: "MANAGER", actor: managerEmail, action: "DELIVERABLE_VERIFIED", newValue: { type: d.deliverable_type } });
  });
}
