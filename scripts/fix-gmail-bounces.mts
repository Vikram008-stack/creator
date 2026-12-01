/**
 * One-off: bounce notices that arrived before bounce handling existed were stored as quarantined
 * inbound mail. Turn each into an email.bounced event on the outreach it bounced, so the
 * invitation shows BOUNCED. Non-destructive (quarantined rows stay for the audit trail).
 * Usage: DATABASE_URL=... npx tsx --conditions=react-server scripts/fix-gmail-bounces.mts
 */
import { getDb } from "../lib/db";
import { recordWebhookEvent } from "../services/inbound/inbound-service";

const db = await getDb();
const rows = (
  await db.query<{ id: string; resend_email_id: string }>(
    `select m.id, o.resend_email_id
       from email_messages m
       join email_messages out on out.direction = 'OUTBOUND' and out.internet_message_id = m.in_reply_to
       join email_outbox o on o.id = out.outbox_id
      where m.direction = 'INBOUND' and m.processing_status = 'QUARANTINED'
        and lower(m.sender) ~ '^(mailer-daemon|postmaster)@' and o.resend_email_id is not null`,
  )
).rows;
let applied = 0;
for (const r of rows) {
  const res = await recordWebhookEvent(db, { eventId: `gmail-bounce-fix:${r.id}`, type: "email.bounced", payload: { type: "email.bounced", data: { email_id: r.resend_email_id } } });
  if (!res.duplicate) applied += 1;
}
const states = (await db.query("select delivery_state, count(*)::int as n from invitations group by 1")).rows;
console.log(`bounces matched: ${rows.length}, applied: ${applied}`, states);
await db.close();
