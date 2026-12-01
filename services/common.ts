import type { Queryable, Row } from "@/lib/db/types";
import { env } from "@/lib/env";
import { getCampaignRow, getCreatorById, getInvitation } from "@/lib/repo";
import { renderCreatorEmail, type CreatorEmailKind, type CreatorFacts } from "@/lib/email/templates";
import { creatorReplyTo, enqueueEmail } from "@/lib/jobs/enqueue";
import type { Paise } from "@/lib/money";
import type { Creator, Invitation } from "@/types/domain";

export interface InvitationContext {
  inv: Invitation;
  creator: Creator;
  campaign: Row;
}

export async function loadContext(q: Queryable, invitationId: string, forUpdate = false): Promise<InvitationContext> {
  const inv = await getInvitation(q, invitationId, forUpdate);
  if (!inv) throw new Error(`Invitation ${invitationId} not found`);
  const creator = await getCreatorById(q, inv.creatorId);
  const campaign = await getCampaignRow(q, inv.campaignId);
  if (!creator || !campaign) throw new Error(`Invitation ${inv.externalInviteId} has broken references`);
  return { inv, creator, campaign };
}

export function creatorFacts(c: InvitationContext, fee: Paise | null, extra: Partial<CreatorFacts> = {}): CreatorFacts {
  return {
    inviteId: c.inv.externalInviteId,
    creatorName: c.creator.name,
    campaign: c.campaign.campaign_name as string,
    product: (c.campaign.product_name_optional as string) ?? null,
    deliverables: c.inv.deliverables,
    postDeadline: c.inv.postDeadline,
    fee,
    ...extra,
  };
}

export function dashboardUrl(path: string): string {
  return `${env().APP_BASE_URL.replace(/\/$/, "")}${path}`;
}

async function latestInboundMessageId(q: Queryable, invitationId: string): Promise<string | null> {
  const r = await q.query<{ internet_message_id: string | null }>(
    "select internet_message_id from email_messages where invitation_id = $1 and direction = 'INBOUND' and internet_message_id is not null order by received_at desc nulls last limit 1",
    [invitationId],
  );
  return r.rows[0]?.internet_message_id ?? null;
}

/** Queue a creator email for an approved action. AI may polish the prose at send time. */
export async function queueCreatorEmail(
  q: Queryable,
  c: InvitationContext,
  kind: CreatorEmailKind,
  facts: CreatorFacts,
  idempotencyKey: string,
  expectedVersion: number | null,
  opts: { aiCompose?: boolean } = {},
): Promise<string | null> {
  const rendered = renderCreatorEmail(kind, facts);
  const inReplyTo = await latestInboundMessageId(q, c.inv.id);
  const headers: Record<string, string> = {};
  if (inReplyTo) {
    headers["In-Reply-To"] = inReplyTo;
    headers["References"] = inReplyTo;
  }
  return enqueueEmail(q, {
    idempotencyKey,
    messageType: kind,
    audience: "CREATOR",
    recipient: c.creator.email,
    subject: rendered.subject,
    bodyText: rendered.text,
    bodyHtml: rendered.html,
    replyTo: creatorReplyTo(c.inv.replyToken),
    headers,
    invitationId: c.inv.id,
    campaignId: c.inv.campaignId,
    uploadId: c.inv.uploadId,
    facts: facts as unknown as Record<string, unknown>,
    aiCompose: opts.aiCompose ?? true, // approved decisions send exactly the previewed text
    expectedVersion,
  });
}
