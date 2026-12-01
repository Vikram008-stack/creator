import type { Db, Queryable, Row } from "@/lib/db/types";
import { audit, logEvent } from "@/lib/audit";
import { addMinutes, now as clockNow } from "@/lib/clock";
import { opaqueToken } from "@/lib/ids";
import { approvalReplyTo, enqueueEmail } from "@/lib/jobs/enqueue";
import { scheduleJob } from "@/lib/jobs/schedule";
import { latestReply } from "@/lib/email/inbound";
import { parseApprovalReply, renderApprovalReceipt, renderApprovalRequest, type ApprovalItem, type EmailPreview } from "@/lib/email/approval";
import { toPaiseOrNull } from "@/lib/money";
import type { InboundExtraction } from "@/lib/gemini/schemas";
import { decideAndApply } from "../negotiation/negotiation-service";
import { dashboardUrl } from "../common";

export interface PendingDecisionView {
  id: string;
  inviteId: string;
  invitationId: string;
  creatorName: string;
  creatorEmail: string;
  managerEmail: string;
  receivedAt: Date;
  replyText: string;
  decision: string;
  rule: string;
  reason: string;
  previousStatus: string;
  proposedStatus: string;
  proposedFee: number | null;
  previews: EmailPreview[];
  status: string;
  batchSentAt: Date | null;
  decidedAt: Date | null;
  decidedBy: string | null;
  result: string | null;
}

const SELECT = `select pd.*, i.external_invite_id, c.name as creator_name, c.email as creator_email, b.sent_at as batch_sent_at
  from pending_decisions pd join invitations i on i.id = pd.invitation_id join creators c on c.id = i.creator_id
  left join approval_batches b on b.id = pd.batch_id`;

function view(r: Row): PendingDecisionView {
  return {
    id: r.id as string, inviteId: r.external_invite_id as string, invitationId: r.invitation_id as string, creatorName: r.creator_name as string, creatorEmail: r.creator_email as string,
    managerEmail: r.manager_email as string, receivedAt: r.received_at as Date, replyText: r.reply_text as string, decision: r.decision as string, rule: r.rule as string,
    reason: r.reason as string, previousStatus: r.previous_status as string, proposedStatus: r.proposed_status as string, proposedFee: toPaiseOrNull(r.proposed_fee as string | null),
    previews: (r.previews as EmailPreview[]) ?? [], status: r.status as string, batchSentAt: (r.batch_sent_at as Date) ?? null, decidedAt: (r.decided_at as Date) ?? null,
    decidedBy: (r.decided_by as string) ?? null, result: (r.result as string) ?? null,
  };
}

export async function listDecisions(q: Queryable, scope: { email: string; admin: boolean }): Promise<{ pending: PendingDecisionView[]; recent: PendingDecisionView[] }> {
  const vis = "($1::boolean or pd.manager_email = $2)";
  const pending = (await q.query(`${SELECT} where pd.status = 'PENDING' and ${vis} order by pd.received_at, pd.created_at`, [scope.admin, scope.email.toLowerCase()])).rows.map(view);
  const recent = (await q.query(`${SELECT} where pd.status <> 'PENDING' and ${vis} order by pd.decided_at desc nulls last limit 15`, [scope.admin, scope.email.toLowerCase()])).rows.map(view);
  return { pending, recent };
}

const toItem = (v: PendingDecisionView): ApprovalItem => ({
  inviteId: v.inviteId, creatorName: v.creatorName, creatorEmail: v.creatorEmail, replyText: v.replyText, decision: v.decision, rule: v.rule, reason: v.reason,
  previousStatus: v.previousStatus, proposedStatus: v.proposedStatus, proposedFee: v.proposedFee, previews: v.previews,
});

/**
 * Email the manager one list of the decisions waiting for approval (those not yet listed).
 * Waits while replies are still arriving (newest < 60 s old) unless forced.
 */
export async function sendApprovalDigest(db: Db, manager: string, opts: { force?: boolean } = {}): Promise<string> {
  const mgr = manager.toLowerCase();
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const rows = (await q.query(`${SELECT} where pd.status = 'PENDING' and pd.batch_id is null and pd.manager_email = $1 order by pd.received_at, pd.created_at for update of pd`, [mgr])).rows;
    if (!rows.length) return "nothing waiting";
    if (!opts.force) {
      const fresh = (await q.query("select 1 from pending_decisions where status = 'PENDING' and batch_id is null and manager_email = $1 and created_at > now() - interval '60 seconds' limit 1", [mgr])).rows.length;
      if (fresh) {
        await scheduleJob(q, { type: "APPROVAL_DIGEST", scheduledAt: addMinutes(now, 1), idempotencyKey: `approval-digest:${mgr}:after:${rows[rows.length - 1].id}`, payload: { manager: mgr } });
        return "replies still arriving; approval email in 1 minute";
      }
    }
    const token = opaqueToken(32);
    const batch = (await q.query<{ id: string }>("insert into approval_batches (manager_email, token, item_count, sent_at) values ($1,$2,$3,$4) returning id", [mgr, token, rows.length, now])).rows[0].id;
    await q.query("update pending_decisions set batch_id = $1 where id = any($2::uuid[])", [batch, rows.map((r) => r.id)]);
    const mail = renderApprovalRequest(rows.map(view).map(toItem), dashboardUrl("/escalations"));
    await enqueueEmail(q, { idempotencyKey: `approval-request:${batch}`, messageType: "APPROVAL_REQUEST", audience: "MANAGER", recipient: mgr, subject: mail.subject, bodyText: mail.text, bodyHtml: mail.html, replyTo: approvalReplyTo(token) });
    await audit(q, { actorType: "SYSTEM", action: "APPROVAL_REQUEST_SENT", newValue: { manager: mgr, items: rows.length, invites: rows.map((r) => r.external_invite_id) } });
    return `approval email queued to ${mgr} (${rows.length} decisions)`;
  });
}

/** Execute one held decision exactly as previewed (re-checked against the current state). */
export async function approveDecision(db: Db, id: string, by: string, via: "EMAIL" | "DASHBOARD"): Promise<{ ok: boolean; detail: string }> {
  const r = (await db.query("select * from pending_decisions where id = $1", [id])).rows[0];
  if (!r) return { ok: false, detail: "not found" };
  if (r.status !== "PENDING") return { ok: false, detail: `already ${String(r.status).toLowerCase()}` };
  const inj = (r.injection as { suspected?: boolean; matches?: string[] }) ?? {};
  try {
    const detail = await decideAndApply(
      db,
      { invitationId: r.invitation_id as string, messageId: r.message_id as string, text: r.reply_text as string, receivedAt: r.received_at as Date },
      r.extraction as InboundExtraction,
      r.provider as string,
      { suspected: !!inj.suspected, matches: inj.matches ?? [] },
      { pendingId: id, decision: r.decision as string, rule: r.rule as string, by, via },
    );
    return { ok: !detail.startsWith("stale"), detail };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 400);
    await db.query("update pending_decisions set status = 'FAILED', decided_at = now(), decided_by = $2, decided_via = $3, result = $4 where id = $1 and status = 'PENDING'", [id, by, via, msg]);
    logEvent("error", "approval_execute_failed", { id, error: msg });
    return { ok: false, detail: `failed: ${msg}` };
  }
}

export async function rejectDecision(db: Db, id: string, by: string, via: "EMAIL" | "DASHBOARD", note: string | null = null): Promise<{ ok: boolean; detail: string }> {
  return db.tx(async (q) => {
    const r = (await q.query("update pending_decisions set status = 'REJECTED', decided_at = now(), decided_by = $2, decided_via = $3, decision_note = $4, result = 'Rejected: nothing was sent to the creator' where id = $1 and status = 'PENDING' returning invitation_id, decision, rule", [id, by, via, note])).rows[0];
    if (!r) return { ok: false, detail: "not pending" };
    await audit(q, { invitationId: r.invitation_id as string, actorType: "MANAGER", actor: by, action: "DECISION_REJECTED", newValue: { decision: r.decision, rule: r.rule, via }, reason: note });
    return { ok: true, detail: "rejected; nothing sent" };
  });
}

/** The manager replied to an approval email: approve / reject the listed decisions. */
export async function processApprovalReply(db: Db, batchId: string, messageId: string, from: string, text: string): Promise<string> {
  const batch = (await db.query("select * from approval_batches where id = $1", [batchId])).rows[0];
  if (!batch) return "approval batch missing";
  const rows = (await db.query(`${SELECT} where pd.batch_id = $1 and pd.status = 'PENDING' order by pd.received_at, pd.created_at`, [batchId])).rows.map(view);
  const cmd = parseApprovalReply(latestReply(text), [...new Set(rows.map((r) => r.inviteId))]);
  await db.query("update email_messages set processing_status = 'PROCESSED' where id = $1", [messageId]);
  const results: Array<{ inviteId: string; action: "APPROVED" | "REJECTED" | "FAILED" | "STALE"; detail: string }> = [];
  for (const r of rows) {
    if (cmd.reject.has(r.inviteId)) {
      const out = await rejectDecision(db, r.id, from, "EMAIL");
      results.push({ inviteId: r.inviteId, action: out.ok ? "REJECTED" : "FAILED", detail: out.detail });
    } else if (cmd.approve.has(r.inviteId)) {
      const out = await approveDecision(db, r.id, from, "EMAIL");
      results.push({ inviteId: r.inviteId, action: out.ok ? "APPROVED" : out.detail.startsWith("stale") ? "STALE" : "FAILED", detail: out.detail });
    }
  }
  const stillPending = rows.filter((r) => !cmd.approve.has(r.inviteId) && !cmd.reject.has(r.inviteId)).map((r) => r.inviteId);
  const note = !rows.length
    ? "Everything in this approval request was already decided. Nothing changed."
    : !cmd.understood
      ? `Your reply could not be read, so nothing was changed. Reply with APPROVE ALL, APPROVE <invite IDs> or REJECT <invite IDs>. Waiting: ${stillPending.join(", ")}`
      : `Your reply was applied.${stillPending.length ? ` Still waiting for your decision: ${stillPending.join(", ")}.` : ""} Approved emails are being sent now; rejected ones were not sent.`;
  const mail = renderApprovalReceipt(results.length ? results : rows.map((r) => ({ inviteId: r.inviteId, action: "STALE" as const, detail: "no change" })), note);
  await db.tx(async (q) => {
    await enqueueEmail(q, { idempotencyKey: `approval-receipt:${messageId}`, messageType: "APPROVAL_RECEIPT", audience: "MANAGER", recipient: batch.manager_email as string, subject: mail.subject, bodyText: mail.text, bodyHtml: mail.html, replyTo: approvalReplyTo(batch.token as string) });
    await audit(q, { actorType: "MANAGER", actor: from, action: "APPROVAL_REPLY_APPLIED", newValue: { approved: results.filter((r) => r.action === "APPROVED").length, rejected: results.filter((r) => r.action === "REJECTED").length, understood: cmd.understood } });
  });
  return `approval reply: ${results.filter((r) => r.action === "APPROVED").length} approved, ${results.filter((r) => r.action === "REJECTED").length} rejected`;
}
