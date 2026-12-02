import type { Db, Queryable, Row } from "@/lib/db/types";
import { audit, logEvent } from "@/lib/audit";
import { now as clockNow } from "@/lib/clock";
import { inboundDomain, replyUploadEnabled } from "@/lib/env";
import { emailProvider } from "@/lib/resend/provider";
import { bodyText, extractRoutingTokens, header, inviteIdFromSubject, isAutoReply, latestReply, messageIdsFromHeaders, parseAddress, sanitizeEmailHtml, type InboundEmail } from "@/lib/email/inbound";
import { parseManagerDecision } from "@/lib/email/manager-decision";
import { scheduleJob } from "@/lib/jobs/schedule";
import { getInvitation } from "@/lib/repo";
import { processCreatorMessage } from "../negotiation/negotiation-service";
import { applyManagerDecision, queueDecisionReceipt, recordManagerDecision } from "../escalation/escalation-service";
import { loadContext } from "../common";
import { processApprovalReply } from "../approvals/approval-service";

const DELIVERY_RANK: Record<string, number> = { accepted: 1, sent: 2, delivery_delayed: 3, delivered: 4, opened: 5, clicked: 6, bounced: 9, complained: 9, failed: 9, suppressed: 9 };

/**
 * Step 1 of the webhook: persist durably and deduplicate by provider event id.
 * Returns duplicate=true for provider retries (no second business decision is possible).
 */
export async function recordWebhookEvent(db: Db, e: { eventId: string; type: string; payload: unknown }): Promise<{ duplicate: boolean; id: string | null }> {
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const r = await q.query<{ id: string }>(
      "insert into webhook_events (provider_event_id, event_type, payload) values ($1,$2,$3) on conflict (provider_event_id) do nothing returning id",
      [e.eventId, e.type, JSON.stringify(e.payload)],
    );
    if (!r.rows.length) return { duplicate: true, id: null };
    const id = r.rows[0].id;
    if (e.type === "email.received") {
      const emailId = ((e.payload as { data?: { email_id?: string } }).data?.email_id ?? id) as string;
      await scheduleJob(q, { type: "PROCESS_INBOUND", scheduledAt: now, idempotencyKey: `inbound:${emailId}`, payload: { webhookEventId: id } });
    } else {
      await applyDeliveryEvent(q, e.type, e.payload, id);
    }
    return { duplicate: false, id };
  });
}

async function applyDeliveryEvent(q: Queryable, type: string, payload: unknown, eventRowId: string): Promise<void> {
  const data = (payload as { data?: { email_id?: string } }).data;
  const status = type.replace(/^email\./, "");
  if (!data?.email_id || !(status in DELIVERY_RANK)) {
    await q.query("update webhook_events set processing_status = 'IGNORED', processed_at = now() where id = $1", [eventRowId]);
    return;
  }
  const ob = (await q.query("select * from email_outbox where resend_email_id = $1", [data.email_id])).rows[0];
  if (ob) {
    // Out-of-order safe: never downgrade (e.g. a late "sent" after "delivered").
    const cur = DELIVERY_RANK[(ob.delivery_status as string) ?? "accepted"] ?? 0;
    if (DELIVERY_RANK[status] >= cur) {
      await q.query("update email_outbox set delivery_status = $2 where id = $1", [ob.id, status]);
      await q.query("update email_messages set delivery_status = $2 where outbox_id = $1", [ob.id, status]);
    }
    if (ob.invitation_id && ob.audience === "CREATOR" && ["bounced", "failed", "suppressed", "complained", "delivered"].includes(status)) {
      const state = status === "delivered" ? "DELIVERED" : status === "bounced" ? "BOUNCED" : "FAILED";
      await q.query(
        "update invitations set delivery_state = $2, technical_error = case when $2 = 'DELIVERED' then technical_error else $3 end where id = $1 and (delivery_state <> 'DELIVERED' or $2 <> 'DELIVERED')",
        [ob.invitation_id, state, `Email ${status} (${ob.message_type})`],
      );
      await audit(q, { invitationId: ob.invitation_id as string, actorType: "WEBHOOK", action: `EMAIL_${status.toUpperCase()}`, newValue: { type: ob.message_type } });
    }
  }
  await q.query("update webhook_events set processing_status = 'PROCESSED', processed_at = now() where id = $1", [eventRowId]);
}

/** PROCESS_INBOUND job: fetch the full email via the Resend receiving API and ingest it. */
export async function processWebhookEvent(db: Db, webhookEventId: string): Promise<string> {
  const ev = (await db.query("select * from webhook_events where id = $1", [webhookEventId])).rows[0];
  if (!ev) return "missing event";
  if (ev.processing_status !== "PENDING") return `already ${ev.processing_status}`;
  const payload = ev.payload as { data?: { email_id?: string }; _simulated?: SimulatedEmail };
  let email: InboundEmail;
  // Uploaded/simulated replies carry their own content (created only by our server code).
  if (payload._simulated && replyUploadEnabled()) email = fromSimulated(payload._simulated);
  else {
    if (!payload.data?.email_id) throw new Error("email.received event without email_id");
    email = await emailProvider().getInbound(payload.data.email_id);
  }
  const res = await ingestInbound(db, email);
  await db.query("update webhook_events set processing_status = 'PROCESSED', processed_at = now() where id = $1", [webhookEventId]);
  return res;
}

export interface SimulatedEmail {
  id: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  headers?: Record<string, string>;
  messageId?: string;
  receivedAt: string;
}

function fromSimulated(s: SimulatedEmail): InboundEmail {
  return { providerEmailId: s.id, from: s.from, to: s.to, cc: [], receivedFor: s.to, subject: s.subject, text: s.text, html: null, headers: s.headers ?? {}, messageId: s.messageId ?? `<${s.id}@sim.test>`, receivedAt: new Date(s.receivedAt) };
}

interface Route {
  kind: "creator" | "manager" | "approval";
  invitationId: string; // empty for approval replies (they cover many invitations)
  escalationId?: string;
  batchId?: string;
  via: string;
}

async function route(q: Queryable, e: InboundEmail): Promise<Route | { error: string }> {
  const tokens = extractRoutingTokens([...e.to, ...e.cc, ...e.receivedFor], inboundDomain());
  for (const t of tokens) {
    if (t.kind === "approval") {
      const b = (await q.query("select id from approval_batches where token = $1", [t.token])).rows[0];
      if (b) return { kind: "approval", invitationId: "", batchId: b.id as string, via: "approval reply token" };
    } else if (t.kind === "manager") {
      const esc = (await q.query("select id, invitation_id from escalations where manager_token = $1", [t.token])).rows[0];
      if (esc) return { kind: "manager", invitationId: esc.invitation_id as string, escalationId: esc.id as string, via: "manager reply token" };
    } else {
      const inv = (await q.query("select id from invitations where reply_token = $1", [t.token])).rows[0];
      if (inv) return { kind: "creator", invitationId: inv.id as string, via: "reply token" };
    }
  }
  if (tokens.length) return { error: "Reply address token does not match any invitation" };
  const ids = messageIdsFromHeaders(e.headers);
  if (ids.length) {
    const m = (await q.query("select invitation_id from email_messages where direction = 'OUTBOUND' and internet_message_id = any($1::text[]) and invitation_id is not null limit 1", [ids])).rows[0];
    if (m) return { kind: "creator", invitationId: m.invitation_id as string, via: "In-Reply-To/References" };
  }
  const inviteId = inviteIdFromSubject(e.subject);
  if (inviteId) {
    const inv = (await q.query("select id from invitations where external_invite_id = $1", [inviteId])).rows[0];
    if (inv) return { kind: "creator", invitationId: inv.id as string, via: "invite ID in subject" };
  }
  return { error: "No reply token, thread header or invite ID matched" };
}

/**
 * Ingest one inbound email: dedupe, route, verify the sender, save, then hand to the
 * negotiation engine (creators) or the manager decision parser (managers).
 * Unknown or mismatched senders are quarantined, never processed automatically.
 */
export async function ingestInbound(db: Db, e: InboundEmail): Promise<string> {
  const from = parseAddress(e.from);
  const text = bodyText(e);
  const latest = latestReply(text);
  const html = e.html ? sanitizeEmailHtml(e.html) : null;

  const saved = await db.tx(async (q) => {
    const existing = (await q.query("select id, invitation_id, processing_status, latest_reply_text, received_at from email_messages where direction = 'INBOUND' and resend_email_id = $1", [e.providerEmailId])).rows[0];
    if (existing) {
      // A job retry after a transient AI outage resumes the saved message; anything else is a duplicate.
      const resumable = existing.processing_status === "PENDING" && existing.invitation_id && !(await q.query("select 1 from negotiations where incoming_message_id = $1", [existing.id])).rows.length;
      return resumable ? { duplicate: false as const, resume: { messageId: existing.id as string, invitationId: existing.invitation_id as string, text: (existing.latest_reply_text as string) ?? "", receivedAt: existing.received_at as Date } } : { duplicate: true as const };
    }
    const r = await route(q, e);
    let invitationId: string | null = null;
    let quarantine: string | null = null;
    let routeInfo: Route | null = null;
    if ("error" in r) quarantine = r.error;
    else if (r.kind === "approval") {
      routeInfo = r;
      const b = (await q.query("select manager_email from approval_batches where id = $1", [r.batchId])).rows[0];
      if (!b || (b.manager_email as string).toLowerCase() !== from) quarantine = `Sender ${from} is not the manager this approval request was sent to`;
    } else {
      routeInfo = r;
      const inv = await getInvitation(q, r.invitationId);
      if (!inv) quarantine = "Invitation not found";
      else {
        invitationId = inv.id;
        if (r.kind === "creator") {
          const creator = (await q.query("select email from creators where id = $1", [inv.creatorId])).rows[0];
          if (!creator || (creator.email as string).toLowerCase() !== from) quarantine = `Sender ${from} is not the invited creator`;
        } else if (inv.managerEmail.toLowerCase() !== from) {
          quarantine = `Sender ${from} is not the authorised manager for ${inv.externalInviteId}`;
        }
      }
    }
    const auto = isAutoReply(e);
    const inv = invitationId ? await getInvitation(q, invitationId) : null;
    const msg = await q.query<{ id: string }>(
      `insert into email_messages (invitation_id, campaign_id, upload_id, direction, message_type, sender, recipient, subject, body_text, body_html_sanitized, latest_reply_text,
         resend_email_id, internet_message_id, in_reply_to, references_header, processing_status, quarantine_reason, is_auto_reply, received_at)
       values ($1,$2,$3,'INBOUND',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
      [
        quarantine ? null : invitationId, quarantine ? null : inv?.campaignId ?? null, quarantine ? null : inv?.uploadId ?? null,
        routeInfo?.kind === "manager" ? "MANAGER_REPLY" : routeInfo?.kind === "approval" ? "APPROVAL_REPLY" : "CREATOR_REPLY", from, e.to.join(", "), e.subject.slice(0, 500), text, html, latest,
        e.providerEmailId, e.messageId, header(e.headers, "in-reply-to"), header(e.headers, "references"),
        quarantine ? "QUARANTINED" : auto ? "IGNORED" : "PENDING", quarantine ? `${quarantine}${invitationId ? ` (claimed invitation ${inv?.externalInviteId})` : ""}` : null, auto, e.receivedAt,
      ],
    );
    // A reply to an escalation from the wrong address is accounted for on the Manager decisions page.
    if (quarantine && routeInfo?.kind === "manager" && routeInfo.escalationId && inv) {
      await recordManagerDecision(q, {
        escalationId: routeInfo.escalationId, invitationId: inv.id, managerEmail: inv.managerEmail, messageId: msg.rows[0].id, from, via: "EMAIL", replyText: latest, parsed: "UNAUTHORISED_SENDER",
        out: { accepted: false, outcome: "NOT AUTHORISED", detail: `Reply came from ${from}, not the manager address in the roster (${inv.managerEmail}). Nothing was changed.` },
      });
    }
    await audit(q, {
      invitationId: quarantine ? null : invitationId, actorType: "WEBHOOK", action: quarantine ? "EMAIL_QUARANTINED" : auto ? "AUTO_REPLY_IGNORED" : routeInfo?.kind === "creator" ? "CREATOR_REPLIED" : "MANAGER_REPLIED",
      newValue: { from, subject: e.subject, via: routeInfo?.via ?? null }, reason: quarantine,
    });
    return { duplicate: false as const, messageId: msg.rows[0].id, quarantine, auto, route: routeInfo };
  });

  if (saved.duplicate) return "duplicate (already processed)";
  if ("resume" in saved && saved.resume) return processCreatorMessage(db, saved.resume);
  if (saved.quarantine) {
    logEvent("warn", "inbound_quarantined", { reason: saved.quarantine });
    return `quarantined: ${saved.quarantine}`;
  }
  if (saved.auto) return "auto-reply ignored";
  const r = saved.route!;
  if (r.kind === "approval") return processApprovalReply(db, r.batchId!, saved.messageId, from, text);
  if (r.kind === "manager") return processManagerMessage(db, r.escalationId!, saved.messageId, from, text);
  return processCreatorMessage(db, { invitationId: r.invitationId, messageId: saved.messageId, text: latest, receivedAt: e.receivedAt });
}

async function processManagerMessage(db: Db, escalationId: string, messageId: string, from: string, text: string): Promise<string> {
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const esc: Row | undefined = (await q.query("select * from escalations where id = $1 for update", [escalationId])).rows[0];
    if (!esc) return "escalation missing";
    const c = await loadContext(q, esc.invitation_id as string, true);
    const decision = parseManagerDecision(text);
    const out = await applyManagerDecision(q, c, esc, decision, { email: from, via: "EMAIL" }, messageId, now);
    await recordManagerDecision(q, { escalationId, invitationId: c.inv.id, managerEmail: c.inv.managerEmail, messageId, from, via: "EMAIL", replyText: latestReply(text), parsed: decision.kind, out });
    await q.query("update email_messages set processing_status = 'PROCESSED' where id = $1", [messageId]);
    await queueDecisionReceipt(q, c, out, messageId);
    return `manager decision: ${out.outcome}`;
  });
}
