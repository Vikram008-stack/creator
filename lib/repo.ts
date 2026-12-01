import type { Queryable, Row } from "./db/types";
import { toDecimalOrNull, toPaise, toPaiseOrNull, type Paise } from "./money";
import { assertTransition, OUTREACH_ACCOUNTED } from "./rules/state-machine";
import { audit } from "./audit";
import type { ActorType, Creator, Invitation, InvitationStatus } from "@/types/domain";

/** Row mappers and the single write path for invitations. */

export function mapInvitation(r: Row): Invitation {
  return {
    id: r.id as string,
    externalInviteId: r.external_invite_id as string,
    uploadId: r.upload_id as string,
    campaignId: r.campaign_id as string,
    creatorId: r.creator_id as string,
    managerEmail: r.manager_email as string,
    deliverables: r.deliverables as string,
    postDeadline: dateOnly(r.post_deadline),
    standardFee: toPaise(r.standard_fee_snapshot as string),
    maxFee: toPaise(r.max_fee_snapshot as string),
    currentOffer: toPaiseOrNull(r.current_offer as string | null),
    requestedFee: toPaiseOrNull(r.requested_fee as string | null),
    proposedFee: toPaiseOrNull(r.proposed_fee as string | null),
    confirmedFee: toPaiseOrNull(r.confirmed_fee as string | null),
    status: r.status as InvitationStatus,
    statusReason: (r.status_reason as string) ?? null,
    deliveryState: r.delivery_state as string,
    technicalError: (r.technical_error as string) ?? null,
    replyToken: r.reply_token as string,
    reminderCount: Number(r.reminder_count),
    clarificationCount: Number(r.clarification_count),
    counterofferCount: Number(r.counteroffer_count),
    escalationCount: Number(r.escalation_count),
    substantiveReplyCount: Number(r.substantive_reply_count),
    approvedTerms: (r.approved_terms as string) ?? null,
    lastOutboundAt: (r.last_outbound_at as Date) ?? null,
    lastInboundAt: (r.last_inbound_at as Date) ?? null,
    reminderDueAt: (r.reminder_due_at as Date) ?? null,
    resolutionDueAt: (r.resolution_due_at as Date) ?? null,
    confirmedAt: (r.confirmed_at as Date) ?? null,
    createdAt: r.created_at as Date,
    updatedAt: r.updated_at as Date,
    version: Number(r.version),
  };
}

export function mapCreator(r: Row): Creator {
  return {
    id: r.id as string,
    externalCreatorId: r.external_creator_id as string,
    name: r.name as string,
    email: r.email as string,
    niche: r.niche as string,
    standardFee: toPaise(r.standard_fee as string),
    maxFee: toPaise(r.max_fee as string),
    doNotContact: !!r.do_not_contact,
  };
}

export function dateOnly(v: unknown): string {
  if (v instanceof Date) {
    // DATE columns arrive as local-midnight Dates from node-pg and UTC-midnight from PGlite.
    const y = v.getFullYear(), m = v.getMonth(), d = v.getDate();
    const local = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const utc = v.toISOString().slice(0, 10);
    return v.getUTCHours() === 0 ? utc : local;
  }
  return String(v).slice(0, 10);
}

export async function getInvitation(q: Queryable, id: string, forUpdate = false): Promise<Invitation | null> {
  const r = await q.query(`select * from invitations where id = $1 ${forUpdate ? "for update" : ""}`, [id]);
  return r.rows[0] ? mapInvitation(r.rows[0]) : null;
}

export async function getCreatorById(q: Queryable, id: string): Promise<Creator | null> {
  const r = await q.query("select * from creators where id = $1", [id]);
  return r.rows[0] ? mapCreator(r.rows[0]) : null;
}

export async function getCampaignRow(q: Queryable, id: string): Promise<Row | null> {
  const r = await q.query("select * from campaigns where id = $1", [id]);
  return r.rows[0] ?? null;
}

export class ConcurrencyError extends Error {
  constructor(id: string) {
    super(`Invitation ${id} was changed by another process; retry with fresh data`);
  }
}

export interface InvitationChanges {
  status?: InvitationStatus;
  statusReason?: string | null;
  currentOffer?: Paise | null;
  requestedFee?: Paise | null;
  proposedFee?: Paise | null;
  confirmedFee?: Paise | null;
  deliveryState?: string;
  technicalError?: string | null;
  incReminder?: boolean;
  incClarification?: boolean;
  incCounteroffer?: boolean;
  incEscalation?: boolean;
  incSubstantive?: boolean;
  approvedTerms?: string | null;
  lastOutboundAt?: Date;
  lastInboundAt?: Date;
  confirmedAt?: Date;
}

/**
 * The ONLY function that updates an invitation row. Applies the state machine, optimistic
 * version check, money ceilings (also enforced by DB CHECKs) and writes the audit trail.
 */
export async function updateInvitation(
  q: Queryable,
  inv: Invitation,
  ch: InvitationChanges,
  who: { actorType: ActorType; actor?: string | null; reason?: string | null; action?: string },
): Promise<Invitation> {
  const sets: string[] = [];
  const params: unknown[] = [inv.id, inv.version];
  const add = (col: string, v: unknown) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };
  if (ch.status !== undefined && ch.status !== inv.status) {
    assertTransition(inv.status, ch.status);
    add("status", ch.status);
    if (OUTREACH_ACCOUNTED.has(ch.status)) add("resolved_at", new Date());
  } else if (ch.status === "NEGOTIATING" && inv.status === "NEGOTIATING") {
    assertTransition(inv.status, ch.status);
  }
  if (ch.statusReason !== undefined) add("status_reason", ch.statusReason);
  for (const [k, col] of [["currentOffer", "current_offer"], ["requestedFee", "requested_fee"], ["proposedFee", "proposed_fee"], ["confirmedFee", "confirmed_fee"]] as const) {
    const v = ch[k];
    if (v === undefined) continue;
    if (v !== null && k !== "requestedFee" && v > inv.maxFee) throw new Error(`BUDGET_VIOLATION: ${col} ${v} exceeds approved maximum ${inv.maxFee} for ${inv.externalInviteId}`);
    add(col, toDecimalOrNull(v));
  }
  if (ch.deliveryState !== undefined) add("delivery_state", ch.deliveryState);
  if (ch.technicalError !== undefined) add("technical_error", ch.technicalError);
  if (ch.approvedTerms !== undefined) add("approved_terms", ch.approvedTerms);
  if (ch.lastOutboundAt) add("last_outbound_at", ch.lastOutboundAt);
  if (ch.lastInboundAt) add("last_inbound_at", ch.lastInboundAt);
  if (ch.confirmedAt) add("confirmed_at", ch.confirmedAt);
  if (ch.incReminder) sets.push("reminder_count = reminder_count + 1");
  if (ch.incClarification) sets.push("clarification_count = clarification_count + 1");
  if (ch.incCounteroffer) sets.push("counteroffer_count = counteroffer_count + 1");
  if (ch.incEscalation) sets.push("escalation_count = escalation_count + 1");
  if (ch.incSubstantive) sets.push("substantive_reply_count = substantive_reply_count + 1");
  if (!sets.length) return inv;
  sets.push("updated_at = now()", "version = version + 1");
  const r = await q.query(`update invitations set ${sets.join(", ")} where id = $1 and version = $2 returning *`, params);
  if (!r.rows[0]) throw new ConcurrencyError(inv.externalInviteId);
  const next = mapInvitation(r.rows[0]);
  if (next.status !== inv.status) {
    await audit(q, {
      invitationId: inv.id, campaignId: inv.campaignId, uploadId: inv.uploadId, actorType: who.actorType, actor: who.actor,
      action: who.action ?? "STATUS_CHANGED", previousValue: { status: inv.status }, newValue: { status: next.status, reason: next.statusReason }, reason: who.reason ?? null,
    });
  }
  return next;
}
