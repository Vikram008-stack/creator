import type { Queryable } from "@/lib/db/types";
import { fromAddress, inboundDomain, replyLocalPart } from "@/lib/env";
import type { EmailKind } from "@/lib/email/templates";

export interface OutboxRequest {
  idempotencyKey: string;
  messageType: EmailKind;
  audience: "CREATOR" | "MANAGER";
  recipient: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string | null;
  replyTo?: string | null;
  headers?: Record<string, string>;
  invitationId?: string | null;
  campaignId?: string | null;
  uploadId?: string | null;
  escalationId?: string | null;
  facts?: Record<string, unknown>;
  aiCompose?: boolean;
  expectedVersion?: number | null;
}

/**
 * Transactional outbox: persist the intent to send inside the same transaction as the business
 * decision. The idempotency key makes duplicate decisions (e.g. retried webhooks) a no-op.
 */
export async function enqueueEmail(q: Queryable, r: OutboxRequest): Promise<string | null> {
  const res = await q.query<{ id: string }>(
    `insert into email_outbox (idempotency_key, message_type, audience, recipient, subject, body_text, body_html, reply_to, headers,
       invitation_id, campaign_id, upload_id, escalation_id, facts, ai_compose, expected_version)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     on conflict (idempotency_key) do nothing returning id`,
    [
      r.idempotencyKey, r.messageType, r.audience, r.recipient.toLowerCase(), r.subject, r.bodyText, r.bodyHtml ?? null, r.replyTo ?? null,
      JSON.stringify(r.headers ?? {}), r.invitationId ?? null, r.campaignId ?? null, r.uploadId ?? null, r.escalationId ?? null,
      JSON.stringify(r.facts ?? {}), !!r.aiCompose, r.expectedVersion ?? null,
    ],
  );
  return res.rows[0]?.id ?? null;
}

export const creatorReplyTo = (token: string) => `${replyLocalPart()}+${token}@${inboundDomain()}`;
export const managerReplyTo = (token: string) => `${replyLocalPart()}+m_${token}@${inboundDomain()}`;
/** Reply address of an approval-request email (manager approves the listed decisions). */
export const approvalReplyTo = (token: string) => `${replyLocalPart()}+a_${token}@${inboundDomain()}`;
export const senderAddress = () => fromAddress();
