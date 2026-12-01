import type { Queryable } from "@/lib/db/types";
import { audit } from "@/lib/audit";
import { toPaise, toPaiseOrNull } from "@/lib/money";
import { summariseBudget } from "@/lib/rules/budget";
import { OUTREACH_ACCOUNTED } from "@/lib/rules/state-machine";
import { renderSummaryEmail, type SummaryLine } from "@/lib/email/templates";
import { enqueueEmail } from "@/lib/jobs/enqueue";
import type { InvitationStatus } from "@/types/domain";
import { dashboardUrl } from "../common";

/**
 * Send "Creator outreach summary" exactly once per upload per manager, as soon as every
 * invitation in the upload is accounted for (CONFIRMED / DECLINED / NO_RESPONSE / ESCALATED).
 * Safe under concurrency: the upload row is locked and each summary has a unique idempotency key.
 * Lines are generated from the database, never by Gemini.
 */
export async function maybeSendSummary(q: Queryable, uploadId: string, now: Date): Promise<{ sent: number; pending: number }> {
  const up = await q.query("select id, summary_completed_at from uploads where id = $1 for update", [uploadId]);
  if (!up.rows[0] || up.rows[0].summary_completed_at) return { sent: 0, pending: 0 };
  const rows = (
    await q.query(
      `select i.id, i.external_invite_id, i.status, i.confirmed_fee, i.standard_fee_snapshot, i.max_fee_snapshot, i.current_offer, i.manager_email,
              c.campaign_name, c.campaign_budget_optional
       from invitations i join campaigns c on c.id = i.campaign_id where i.upload_id = $1 order by i.external_invite_id`,
      [uploadId],
    )
  ).rows;
  const pending = rows.filter((r) => !OUTREACH_ACCOUNTED.has(r.status as InvitationStatus)).length;
  if (!rows.length || pending > 0) return { sent: 0, pending };

  const byManager = new Map<string, typeof rows>();
  for (const r of rows) {
    const m = (r.manager_email as string).toLowerCase();
    byManager.set(m, [...(byManager.get(m) ?? []), r]);
  }
  let sent = 0;
  for (const [manager, list] of byManager) {
    const lines: SummaryLine[] = list.map((r) => ({
      inviteId: r.external_invite_id as string,
      status: r.status as SummaryLine["status"],
      confirmedFee: r.status === "CONFIRMED" ? toPaiseOrNull(r.confirmed_fee as string | null) : null,
    }));
    const budget = summariseBudget(
      list.map((r) => ({ status: r.status as InvitationStatus, standardFee: toPaise(r.standard_fee_snapshot as string), maxFee: toPaise(r.max_fee_snapshot as string), currentOffer: toPaiseOrNull(r.current_offer as string | null), confirmedFee: toPaiseOrNull(r.confirmed_fee as string | null) })),
    );
    const pendingDecisions = list.filter((r) => r.status === "ESCALATED").map((r) => r.external_invite_id as string);
    const campaigns = [...new Set(list.map((r) => r.campaign_name as string))];
    const mail = renderSummaryEmail({
      lines, confirmedSpend: budget.confirmedSpend, approvedAllocation: budget.maxApprovedBudget, compliant: budget.compliant,
      pendingDecisions, dashboardUrl: dashboardUrl(`/uploads/${uploadId}`), campaigns,
    });
    const key = `summary:${uploadId}:${manager}`;
    const ins = await q.query(
      `insert into campaign_summaries (upload_id, manager_email, idempotency_key, snapshot, body_text) values ($1,$2,$3,$4,$5)
       on conflict (idempotency_key) do nothing returning id`,
      [uploadId, manager, key, JSON.stringify({ lines, budget, pendingDecisions, campaigns, generatedAt: now.toISOString() }), mail.text],
    );
    if (!ins.rows.length) continue;
    await enqueueEmail(q, { idempotencyKey: key, messageType: "SUMMARY", audience: "MANAGER", recipient: manager, subject: mail.subject, bodyText: mail.text, bodyHtml: mail.html, uploadId });
    sent += 1;
  }
  await q.query("update uploads set summary_completed_at = $2, status = 'COMPLETED' where id = $1", [uploadId, now]);
  await q.query("update campaigns set summary_sent_at = $2, status = 'OUTREACH_COMPLETE' where upload_id = $1", [uploadId, now]);
  await audit(q, { uploadId, actorType: "SYSTEM", action: "SUMMARY_SENT", newValue: { managers: [...byManager.keys()], invitations: rows.length } });
  return { sent, pending: 0 };
}
