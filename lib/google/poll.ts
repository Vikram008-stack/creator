import "server-only";
import type { Db } from "@/lib/db/types";
import { emailChannel, inboundDomain, liveEmailEnabled } from "@/lib/env";
import { logEvent } from "@/lib/audit";
import { extractRoutingTokens, inviteIdFromSubject, messageIdsFromHeaders, parseAddress, type InboundEmail } from "@/lib/email/inbound";
import { ingestInbound, recordWebhookEvent } from "@/services/inbound/inbound-service";
import { connectedAccount, getMessage, listInbox, toInboundEmail } from "./gmail";

const MIN_INTERVAL_MS = 40_000;

/**
 * Is this inbox message part of the creator workflow? Only these are stored and processed;
 * the user's other mail is skipped and never saved.
 */
async function isRelevant(db: Db, e: InboundEmail): Promise<boolean> {
  if (extractRoutingTokens([...e.to, ...e.cc, ...e.receivedFor], inboundDomain()).length) return true;
  const refs = messageIdsFromHeaders(e.headers);
  if (refs.length && (await db.query("select 1 from email_messages where direction = 'OUTBOUND' and internet_message_id = any($1::text[]) limit 1", [refs])).rows.length) return true;
  if (inviteIdFromSubject(e.subject)) {
    const from = parseAddress(e.from);
    const known = await db.query("select 1 from creators where lower(email) = $1 union all select 1 from invitations where lower(manager_email) = $1 limit 1", [from]);
    return known.rows.length > 0;
  }
  return false;
}

/** A delivery failure notice ("Address not found") from Gmail or another mail server. */
export function isBounce(e: InboundEmail): boolean {
  const local = parseAddress(e.from).split("@")[0];
  if (/^(mailer-daemon|postmaster)$/.test(local)) return true;
  const h = Object.fromEntries(Object.entries(e.headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return !!h["x-failed-recipients"] || /multipart\/report/i.test(h["content-type"] ?? "") && /delivery-status/i.test(h["content-type"] ?? "");
}

/**
 * Turn a bounce into a delivery-failure event on the email it bounces (same path as Resend's
 * email.bounced webhook): the invitation shows BOUNCED, nothing is stored as a creator reply.
 */
async function recordBounce(db: Db, gmailId: string, e: InboundEmail): Promise<boolean> {
  const refs = messageIdsFromHeaders(e.headers);
  let ob = refs.length
    ? (await db.query<{ resend_email_id: string }>("select o.resend_email_id from email_messages m join email_outbox o on o.id = m.outbox_id where m.direction = 'OUTBOUND' and m.internet_message_id = any($1::text[]) and o.resend_email_id is not null limit 1", [refs])).rows[0]
    : undefined;
  if (!ob) {
    const failed = Object.entries(e.headers).find(([k]) => k.toLowerCase() === "x-failed-recipients")?.[1];
    const to = failed ? parseAddress(String(failed).split(",")[0]) : null;
    if (to) ob = (await db.query<{ resend_email_id: string }>("select resend_email_id from email_outbox where lower(recipient) = $1 and resend_email_id is not null order by created_at desc limit 1", [to])).rows[0];
  }
  if (!ob) return false;
  await recordWebhookEvent(db, { eventId: `gmail-bounce:${gmailId}`, type: "email.bounced", payload: { type: "email.bounced", data: { email_id: ob.resend_email_id } } });
  return true;
}

/** Poll the connected Gmail inbox for creator/manager replies (live Gmail mode only). */
export async function pollGmailInbox(db: Db, opts: { force?: boolean } = {}): Promise<{ checked: number; processed: number; skipped: number } | null> {
  if (!liveEmailEnabled() || emailChannel() !== "gmail") return null;
  const acct = await connectedAccount(db);
  if (!acct) return null;
  if (!opts.force && acct.lastPolledAt && Date.now() - acct.lastPolledAt.getTime() < MIN_INTERVAL_MS) return null;
  await db.query("update google_accounts set last_polled_at = now() where email = $1", [acct.email]);
  let checked = 0, processed = 0, skipped = 0;
  try {
    // Mail from the connected address itself is included: the manager is often the same person
    // (e.g. replying "APPROVE ALL" to an approval email). Copies of emails this app sent are skipped.
    const ids = await listInbox(db, "in:inbox newer_than:3d", 50);
    const seen = new Set((await db.query<{ gmail_id: string }>("select gmail_id from gmail_seen where gmail_id = any($1::text[])", [ids.map((m) => m.id)])).rows.map((r) => r.gmail_id));
    const ours = new Set((await db.query<{ resend_email_id: string }>("select resend_email_id from email_outbox where resend_email_id = any($1::text[])", [ids.map((m) => `gmail:${m.id}`)])).rows.map((r) => r.resend_email_id.slice(6)));
    for (const { id } of ids.reverse()) { // oldest first, like arrival order
      if (seen.has(id)) continue;
      if (ours.has(id)) {
        await db.query("insert into gmail_seen (gmail_id, relevant) values ($1, false) on conflict do nothing", [id]);
        continue;
      }
      checked += 1;
      const email = toInboundEmail(await getMessage(db, id));
      if (isBounce(email)) {
        const matched = await recordBounce(db, id, email);
        await db.query("insert into gmail_seen (gmail_id, relevant) values ($1, $2) on conflict do nothing", [id, matched]);
        if (matched) processed += 1;
        else skipped += 1;
        continue;
      }
      if (!(await isRelevant(db, email))) {
        await db.query("insert into gmail_seen (gmail_id, relevant) values ($1, false) on conflict do nothing", [id]);
        skipped += 1;
        continue;
      }
      try {
        await ingestInbound(db, email); // saved first; dedupe by gmail id; transient AI errors resume next poll
        await db.query("insert into gmail_seen (gmail_id, relevant) values ($1, true) on conflict do nothing", [id]);
        processed += 1;
      } catch (e) {
        logEvent("warn", "gmail_reply_retry", { gmail: id, error: (e as Error).message });
      }
    }
    await db.query("update google_accounts set last_poll_error = null where email = $1", [acct.email]);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await db.query("update google_accounts set last_poll_error = $2 where email = $1", [acct.email, msg]);
    logEvent("error", "gmail_poll_failed", { error: msg });
  }
  return { checked, processed, skipped };
}
