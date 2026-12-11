import type { Db, Queryable, Row } from "@/lib/db/types";
import { audit, logEvent } from "@/lib/audit";
import { addMinutes, now as clockNow } from "@/lib/clock";
import { emailProvider, ProviderError } from "@/lib/resend/provider";
import { writeCreatorEmail } from "@/lib/gemini";
import { getInvitation, updateInvitation } from "@/lib/repo";
import type { CreatorEmailKind, CreatorFacts } from "@/lib/email/templates";
import { isSuppressed } from "./suppression";
import { loadContext } from "../common";
import { escalateTechnical } from "./outreach-service";
import { maybeSendSummary } from "../summary/summary-service";
import { emailAllowlist, fromAddress, inboundDomain, isTestMode } from "@/lib/env";

const MAX_SEND_ATTEMPTS = 5;
const LEASE_MINUTES = 3;

const BATCH = 6; // emails sent in parallel
const TIME_BUDGET_MS = 35_000; // stay well inside the 60 s serverless limit

/**
 * Claim and send queued emails in small parallel batches. Only a batch that is about to be sent is
 * claimed, and no new batch starts after the time budget, so a request ending never strands a
 * claimed email for the whole lease. Status is re-checked immediately before each send.
 */
export async function drainOutbox(db: Db, limit = 60): Promise<{ sent: number; failed: number; cancelled: number }> {
  const started = Date.now();
  const stats = { sent: 0, failed: 0, cancelled: 0 };
  let handled = 0;
  while (handled < limit && Date.now() - started < TIME_BUDGET_MS) {
    const t = await clockNow(db);
    const claimed = await db.tx(async (q) =>
      (
        await q.query(
          `update email_outbox set status = 'SENDING', attempts = attempts + 1, locked_until = $1
           where id in (
             select id from email_outbox
             where (status = 'PENDING' and (next_attempt_at is null or next_attempt_at <= $2)) or (status = 'SENDING' and locked_until < $2)
             order by created_at limit $3 for update skip locked)
           returning *`,
          [addMinutes(t, LEASE_MINUTES), t, Math.min(BATCH, limit - handled)],
        )
      ).rows,
    );
    if (!claimed.length) break;
    handled += claimed.length;
    // PGlite is a single connection; parallel sends only help against a real Postgres pool.
    const results = db.kind === "pglite" ? await claimed.reduce<Promise<string[]>>(async (acc, row) => [...(await acc), await sendOne(db, row)], Promise.resolve([])) : await Promise.all(claimed.map((row) => sendOne(db, row)));
    for (const r of results) stats[r as keyof typeof stats] += 1;
  }
  return stats;
}

async function eligibility(q: Queryable, row: Row): Promise<string | null> {
  const recipient = row.recipient as string;
  if (row.audience === "CREATOR") {
    if (await isSuppressed(q, recipient)) return "Creator opted out (suppressed)";
    if (row.invitation_id) {
      const inv = await getInvitation(q, row.invitation_id as string);
      if (!inv) return "Invitation deleted";
      if (row.expected_version !== null && row.expected_version !== undefined && Number(row.expected_version) !== inv.version && !["CONFIRMATION", "DELIVERABLE_ACK"].includes(row.message_type as string)) {
        return `Stale: invitation changed since this email was queued (v${row.expected_version} -> v${inv.version})`;
      }
      if (row.message_type === "INITIAL_OUTREACH" && inv.status !== "OUTREACH_QUEUED") return `Invitation is ${inv.status}`;
      if (row.message_type === "REMINDER" && (inv.status !== "AWAITING_REPLY" || inv.substantiveReplyCount > 0)) return `Reminder no longer needed (${inv.status})`;
    }
  }
  if (!isTestMode()) {
    const allow = emailAllowlist();
    if (!allow.includes("*") && !allow.includes(recipient.toLowerCase())) return "BLOCKED: recipient not in EMAIL_ALLOWLIST (live safety)";
  }
  return null;
}

async function sendOne(db: Db, row: Row): Promise<"sent" | "failed" | "cancelled"> {
  const id = row.id as string;
  const why = await eligibility(db, row);
  if (why) {
    const status = why.startsWith("BLOCKED") ? "BLOCKED" : "CANCELLED";
    await db.tx(async (q) => {
      await q.query("update email_outbox set status = $2, last_error = $3, locked_until = null where id = $1", [id, status, why]);
      await audit(q, { invitationId: (row.invitation_id as string) ?? null, uploadId: (row.upload_id as string) ?? null, actorType: "SYSTEM", action: status === "BLOCKED" ? "EMAIL_BLOCKED" : "EMAIL_CANCELLED", newValue: { type: row.message_type, to: row.recipient }, reason: why });
      if (status === "BLOCKED" && row.invitation_id && row.audience === "CREATOR") {
        const inv = await getInvitation(q, row.invitation_id as string, true);
        if (inv) await updateInvitation(q, inv, { deliveryState: "BLOCKED", technicalError: why }, { actorType: "SYSTEM" });
      }
    });
    return "cancelled";
  }

  let subject = row.subject as string;
  let text = row.body_text as string;
  let html = (row.body_html as string) ?? null;
  let generatedBy = row.generated_by as string;
  if (row.ai_compose && row.audience === "CREATOR") {
    const w = await writeCreatorEmail(row.message_type as CreatorEmailKind, row.facts as unknown as CreatorFacts);
    subject = w.subject;
    text = w.text;
    html = w.html;
    generatedBy = w.generatedBy;
    if (w.guardProblems.length) logEvent("warn", "email_guard_blocked", { outbox: id, problems: w.guardProblems });
  }

  const messageId = `<${id}@${inboundDomain()}>`;
  const headers: Record<string, string> = { ...((row.headers as Record<string, string>) ?? {}), "Message-ID": messageId, "X-Glowleaf-Outbox": id };
  try {
    const res = await emailProvider().send({ from: fromAddress(), to: row.recipient as string, subject, text, html, replyTo: (row.reply_to as string) ?? null, headers, idempotencyKey: row.idempotency_key as string });
    await db.tx(async (q) => {
      const t = await clockNow(q);
      const sentMessageId = res.messageId ?? messageId;
      await q.query(
        "update email_outbox set status = 'ACCEPTED', resend_email_id = $2, internet_message_id = $3, subject = $4, body_text = $5, body_html = $6, generated_by = $7, sent_at = $8, delivery_status = 'accepted', locked_until = null, last_error = null where id = $1",
        [id, res.id, sentMessageId, subject, text, html, generatedBy, t],
      );
      await q.query(
        `insert into email_messages (invitation_id, campaign_id, upload_id, outbox_id, direction, message_type, sender, recipient, subject, body_text, body_html_sanitized,
           resend_email_id, internet_message_id, in_reply_to, references_header, delivery_status, sent_at)
         values ($1,$2,$3,$4,'OUTBOUND',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'accepted',$15)`,
        [row.invitation_id ?? null, row.campaign_id ?? null, row.upload_id ?? null, id, row.message_type, fromAddress(), row.recipient, subject, text, html, res.id, sentMessageId, headers["In-Reply-To"] ?? null, headers["References"] ?? null, t],
      );
      await audit(q, { invitationId: (row.invitation_id as string) ?? null, uploadId: (row.upload_id as string) ?? null, actorType: "SYSTEM", action: "EMAIL_SENT", newValue: { type: row.message_type, to: row.recipient, subject, generatedBy, providerId: res.id } });
      await onAccepted(q, row, t);
    });
    return "sent";
  } catch (e) {
    const err = e as Error;
    const permanent = e instanceof ProviderError && e.permanent;
    const attempts = Number(row.attempts);
    const final = permanent || attempts >= MAX_SEND_ATTEMPTS;
    await db.tx(async (q) => {
      const t = await clockNow(q);
      await q.query("update email_outbox set status = $2, last_error = $3, locked_until = null, next_attempt_at = $4 where id = $1", [id, final ? "FAILED" : "PENDING", err.message.slice(0, 500), final ? null : addMinutes(t, 2 ** Math.min(attempts, 5))]);
      await audit(q, { invitationId: (row.invitation_id as string) ?? null, uploadId: (row.upload_id as string) ?? null, actorType: "SYSTEM", action: final ? "EMAIL_FAILED" : "EMAIL_RETRY_SCHEDULED", newValue: { type: row.message_type, attempts }, reason: err.message.slice(0, 300) });
      if (final) await onFailed(q, row, err.message, t);
    });
    logEvent(final ? "error" : "warn", "email_send_failed", { outbox: id, attempts, permanent, error: err.message });
    return "failed";
  }
}

async function onAccepted(q: Queryable, row: Row, t: Date): Promise<void> {
  if (!row.invitation_id || row.audience !== "CREATOR") return;
  const inv = await getInvitation(q, row.invitation_id as string, true);
  if (!inv) return;
  if (row.message_type === "INITIAL_OUTREACH" && inv.status === "OUTREACH_QUEUED") {
    const sent = await updateInvitation(q, inv, { status: "OUTREACH_SENT", deliveryState: "ACCEPTED", lastOutboundAt: t }, { actorType: "SYSTEM", action: "OUTREACH_SENT" });
    await updateInvitation(q, sent, { status: "AWAITING_REPLY" }, { actorType: "SYSTEM" });
    return;
  }
  if (row.message_type === "REMINDER" && inv.status === "AWAITING_REPLY") {
    await updateInvitation(q, inv, { status: "REMINDER_SENT", lastOutboundAt: t }, { actorType: "SCHEDULER", action: "REMINDER_SENT" });
    return;
  }
  // Non-status emails: record activity without bumping the optimistic version.
  await q.query("update invitations set last_outbound_at = $2 where id = $1", [inv.id, t]);
}

async function onFailed(q: Queryable, row: Row, error: string, t: Date): Promise<void> {
  if (!row.invitation_id || row.audience !== "CREATOR") return;
  const inv = await getInvitation(q, row.invitation_id as string, true);
  if (!inv) return;
  const updated = await updateInvitation(q, inv, { deliveryState: "FAILED", technicalError: error.slice(0, 500) }, { actorType: "SYSTEM" });
  if (row.message_type === "INITIAL_OUTREACH") {
    const c = await loadContext(q, updated.id, false);
    await escalateTechnical(q, c, `Initial outreach email could not be sent: ${error}`, `send-failed:${row.id}`);
    await maybeSendSummary(q, inv.uploadId, t);
  }
}

