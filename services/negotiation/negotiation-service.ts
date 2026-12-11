import type { Db } from "@/lib/db/types";
import { audit, logEvent } from "@/lib/audit";
import { addMinutes, now as clockNow } from "@/lib/clock";
import { AiFailure, interpretEmail } from "@/lib/gemini";
import type { InboundExtraction } from "@/lib/gemini/schemas";
import { toDecimalOrNull, toPaiseOrNull, type Paise } from "@/lib/money";
import { decide, type Decision } from "@/lib/rules/negotiation";
import { OUTREACH_ACCOUNTED } from "@/lib/rules/state-machine";
import { detectInjection } from "@/lib/security/injection";
import { explicitCommitmentAmount, isNonCommittal } from "@/lib/rules/noncommittal";
import { extractAmounts } from "@/lib/email/guard";
import { cancelInvitationJobs, cancelPendingCreatorEmails, scheduleJob } from "@/lib/jobs/schedule";
import { approvalRequired } from "@/lib/settings";
import { renderCreatorEmail, renderEscalationEmail } from "@/lib/email/templates";
import type { EmailPreview } from "@/lib/email/approval";
import type { Queryable } from "@/lib/db/types";
import { updateInvitation, type InvitationChanges } from "@/lib/repo";
import { creatorFacts, dashboardUrl, loadContext, queueCreatorEmail, type InvitationContext } from "../common";
import { createEscalation, notifyEscalationUpdate, openEscalation } from "../escalation/escalation-service";
import { createDeliverables, recordSubmission } from "../deliverables/deliverable-service";
import { suppressCreator } from "../outreach/suppression";
import { escalateTechnical } from "../outreach/outreach-service";
import { maybeSendSummary } from "../summary/summary-service";

/** Set when a held decision is being executed after the manager approved it. */
export interface ApprovalGrant {
  pendingId: string;
  decision: string;
  rule: string;
  by: string;
  via: "EMAIL" | "DASHBOARD";
}

export interface CreatorMessage {
  invitationId: string;
  messageId: string; // email_messages.id
  text: string; // latest reply only (quoted history removed)
  receivedAt: Date;
}

/**
 * Interpret a creator reply (Gemini or mock), then apply the deterministic rule engine inside a
 * transaction that locks the invitation. One decision per message (unique index), stale /
 * out-of-order messages cannot roll state back, and emails go to the transactional outbox.
 */
export async function processCreatorMessage(db: Db, m: CreatorMessage): Promise<string> {
  const pre = await loadContext(db, m.invitationId);
  const lastOutbound = (await db.query<{ body_text: string }>("select body_text from email_messages where invitation_id = $1 and direction = 'OUTBOUND' and message_type not in ('ESCALATION','SUMMARY','MANAGER_DECISION_RECEIPT') order by sent_at desc nulls last limit 1", [m.invitationId])).rows[0]?.body_text ?? null;

  let extraction: InboundExtraction;
  let provider = "mock";
  try {
    const r = await interpretEmail({ inviteId: pre.inv.externalInviteId, campaign: pre.campaign.campaign_name as string, deliverables: pre.inv.deliverables, outstandingOffer: pre.inv.currentOffer, lastOutbound, email: m.text });
    extraction = r.extraction;
    provider = r.provider;
  } catch (e) {
    const msg = e instanceof AiFailure ? e.message : `Interpretation error: ${(e as Error).message}`;
    if (e instanceof AiFailure && e.transient) {
      // Rate limit / overload: let the PROCESS_INBOUND job retry with backoff (2, 4, 8 min) before escalating,
      // as long as the outreach window is still open.
      const r = (await db.query<{ n: number }>("update email_messages set processing_attempts = processing_attempts + 1 where id = $1 returning processing_attempts as n", [m.messageId])).rows[0];
      const deadline = pre.inv.resolutionDueAt?.getTime() ?? 0;
      const nowMs = (await clockNow(db)).getTime();
      if (Number(r?.n ?? 99) < 4 && (pre.inv.status === "CONFIRMED" || nowMs + 10 * 60_000 < deadline || pre.inv.escalationCount > 0)) {
        logEvent("warn", "ai_transient_retry_scheduled", { invitation: pre.inv.externalInviteId, attempt: r?.n });
        throw new Error(`Transient AI failure, will retry: ${msg.slice(0, 200)}`);
      }
    }
    logEvent("error", "ai_interpretation_failed", { invitation: pre.inv.externalInviteId, error: msg });
    return db.tx(async (q) => {
      const now = await clockNow(q);
      const c = await loadContext(q, m.invitationId, true);
      await q.query("update email_messages set processing_status = 'FAILED', quarantine_reason = $2 where id = $1", [m.messageId, msg.slice(0, 500)]);
      await q.query(
        "insert into negotiations (invitation_id, incoming_message_id, extracted_intent, decision, rule_triggered, reason, previous_status, new_status) values ($1,$2,'UNKNOWN','AI_FAILURE','TECHNICAL',$3,$4,$4) on conflict do nothing",
        [c.inv.id, m.messageId, msg.slice(0, 500), c.inv.status],
      );
      await audit(q, { invitationId: c.inv.id, actorType: "AI", action: "AI_INTERPRETATION_FAILED", reason: msg.slice(0, 500) });
      // No guessed fees, no reply to the creator: the manager decides.
      await escalateTechnical(q, c, `Could not interpret the creator's reply after retries (${msg.slice(0, 200)}).`, `ai-failed:${m.messageId}`);
      await maybeSendSummary(q, c.inv.uploadId, now);
      return "escalated: AI interpretation failed";
    });
  }

  return decideAndApply(db, m, extraction, provider, detectInjection(m.text));
}

/**
 * Run the deterministic rules on an interpreted reply and apply the result (or, when manager
 * approval is on, hold it). Also used to execute a held decision once the manager approves it.
 */
export async function decideAndApply(
  db: Db,
  m: CreatorMessage,
  extraction: InboundExtraction,
  provider: string,
  injection: { suspected: boolean; matches: string[] },
  approval?: ApprovalGrant,
): Promise<string> {
  try {
    return await applyDecision(db, m, extraction, provider, injection, approval);
  } catch (e) {
    const msg = (e as Error).message ?? "";
    if (!msg.includes("CAMPAIGN_BUDGET_EXCEEDED")) throw e;
    // The explicit campaign budget would be exceeded by this confirmation (e.g. two creators
    // accepting at the same moment). The database refused it atomically; hand it to the manager.
    return db.tx(async (q) => {
      const now = await clockNow(q);
      const c = await loadContext(q, m.invitationId, true);
      await q.query("update email_messages set processing_status = 'PROCESSED' where id = $1", [m.messageId]);
      await q.query(
        "insert into negotiations (invitation_id, incoming_message_id, extracted_intent, extraction, decision, rule_triggered, reason, previous_status, new_status) values ($1,$2,$3,$4,'BUDGET_CONFLICT','CAMPAIGN_BUDGET_CAP',$5,$6,'ESCALATED') on conflict do nothing",
        [c.inv.id, m.messageId, extraction.intent, JSON.stringify(extraction), "Confirmation would exceed the explicit campaign budget; escalated instead of confirming.", c.inv.status],
      );
      if (c.inv.status !== "ESCALATED" && c.inv.status !== "CONFIRMED") {
        const next = await updateInvitation(q, c.inv, { status: "ESCALATED", statusReason: "CAMPAIGN_BUDGET_EXCEEDED", lastInboundAt: m.receivedAt, incSubstantive: true }, { actorType: "SYSTEM", reason: "Campaign budget cap reached" });
        await cancelInvitationJobs(q, c.inv.id, ["SEND_OUTREACH", "OUTREACH_REMINDER"], "Budget conflict");
        await createEscalation(q, { ...c, inv: next }, {
          type: "ADDITIONAL_TERMS", requestedTerms: ["Campaign budget cap reached"], requestedFee: toPaiseOrNull(extraction.accepted_fee ?? extraction.requested_fee ?? null), feeExceedsMax: false,
          reason: "The creator accepted, but confirming would exceed the campaign's explicit budget. Nothing was confirmed.",
          decisionRequired: "Decide whether to release budget elsewhere. The deal is not confirmed.",
        }, m.text, `budget:${m.messageId}`);
        await maybeSendSummary(q, c.inv.uploadId, now);
      }
      if (approval) {
        await q.query("update pending_decisions set status = 'APPROVED', decided_at = $2, decided_by = $3, decided_via = $4, result = $5 where id = $1", [approval.pendingId, now, approval.by, approval.via, "Escalated instead: confirming would exceed the campaign budget"]);
      }
      return "escalated: campaign budget cap";
    });
  }
}

async function applyDecision(db: Db, m: CreatorMessage, extraction: InboundExtraction, provider: string, injection: { suspected: boolean; matches: string[] }, approval?: ApprovalGrant): Promise<string> {
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const c = await loadContext(q, m.invitationId, true);
    const inv = c.inv;

    const already = (await q.query("select decision from negotiations where incoming_message_id = $1", [m.messageId])).rows[0];
    if (already) return `duplicate: ${already.decision}`;

    // Out-of-order protection: an older message never overrides a newer decision.
    if (inv.lastInboundAt && m.receivedAt.getTime() < inv.lastInboundAt.getTime()) {
      await q.query("update email_messages set processing_status = 'LATE', quarantine_reason = 'Older than the latest processed reply (out of order); not applied' where id = $1", [m.messageId]);
      await q.query(
        "insert into negotiations (invitation_id, incoming_message_id, extracted_intent, extraction, decision, rule_triggered, reason, previous_status, new_status) values ($1,$2,$3,$4,'OUT_OF_ORDER','ORDERING_PROTECTION','Older message received after a newer one; ignored for state changes',$5,$5)",
        [inv.id, m.messageId, extraction.intent, JSON.stringify(extraction), inv.status],
      );
      await audit(q, { invitationId: inv.id, actorType: "SYSTEM", action: "OUT_OF_ORDER_MESSAGE_IGNORED", reason: "Message older than the latest processed reply" });
      return "out-of-order: ignored";
    }

    const esc = await openEscalation(q, inv.id);
    const outreachClosed = !!inv.resolutionDueAt && m.receivedAt.getTime() > inv.resolutionDueAt.getTime() && inv.escalationCount === 0;
    const d: Decision = decide(
      {
        status: inv.status, standardFee: inv.standardFee, maxFee: inv.maxFee, currentOffer: inv.currentOffer,
        counterofferCount: inv.counterofferCount, clarificationCount: inv.clarificationCount, outreachClosed,
        escalation: esc ? { status: esc.status as "PENDING" | "APPROVED" | "CLARIFICATION_REQUESTED", approvedFee: esc.status === "APPROVED" ? inv.currentOffer : null } : null,
        injectionSuspected: injection.suspected,
        nonCommittal: isNonCommittal(m.text),
        textAmounts: extractAmounts(m.text),
        committedAmount: explicitCommitmentAmount(m.text, extractAmounts(m.text)),
      },
      extraction,
    );

    // Manager approval gate: hold the decision (nothing changes, nothing is sent to the creator).
    const gateOn = await approvalRequired(q);
    // Escalations are already the manager's call: they are raised to the manager's email (from the
    // roster) straight away and recorded in the app; no creator email while approval is on. The
    // manager's YES / NO is then applied to the escalation.
    const toManager = !!d.escalation || d.decision === "RECORD_ON_ESCALATION";
    if (!approval && d.decision !== "IGNORE_AUTO_REPLY" && gateOn && !toManager) {
      return holdForApproval(q, c, m, d, extraction, provider, injection, now);
    }
    if (approval && (d.decision !== approval.decision || d.rule !== approval.rule)) {
      // The situation changed since the manager saw it (e.g. another reply was applied): never
      // execute a decision the manager did not see. Re-hold it with the current decision.
      await q.query("update pending_decisions set status = 'STALE', decided_at = $2, result = $3 where id = $1", [approval.pendingId, now, `Not applied: the decision is now ${d.decision} (${d.rule}); sent back for approval`]);
      return `stale; ${await holdForApproval(q, c, m, d, extraction, provider, injection, now)}`;
    }

    const ch: InvitationChanges = { lastInboundAt: m.receivedAt };
    if (d.newStatus && d.newStatus !== inv.status) ch.status = d.newStatus;
    else if (d.newStatus === "NEGOTIATING") ch.status = "NEGOTIATING";
    if (d.statusReason) ch.statusReason = d.statusReason;
    if (d.updates.currentOffer !== undefined) ch.currentOffer = d.updates.currentOffer;
    if (d.updates.requestedFee !== undefined) ch.requestedFee = d.updates.requestedFee;
    if (d.updates.proposedFee !== undefined) ch.proposedFee = d.updates.proposedFee;
    if (d.updates.confirmedFee !== undefined) {
      ch.confirmedFee = d.updates.confirmedFee;
      ch.confirmedAt = now;
    }
    if (d.updates.incrementCounteroffer) ch.incCounteroffer = true;
    if (d.updates.incrementClarification) ch.incClarification = true;
    if (d.substantive) ch.incSubstantive = true;
    if (d.suppressCreator) ch.deliveryState = "SUPPRESSED";

    const next = await updateInvitation(q, inv, ch, { actorType: "CREATOR", actor: c.creator.email, reason: `${d.rule}: ${d.reason}`, action: d.newStatus === "CONFIRMED" ? "DEAL_CONFIRMED" : undefined });

    if (esc && next.status === "CONFIRMED") await q.query("update escalations set status = 'RESOLVED', resolved_at = $2, resolved_by = 'creator-acceptance' where id = $1", [esc.id, now]);
    const offered: Paise | null = d.email?.fee ?? null;
    await q.query(
      `insert into negotiations (invitation_id, incoming_message_id, creator_requested_fee, system_offered_fee, extracted_intent, extraction, decision, rule_triggered, reason, previous_status, new_status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [inv.id, m.messageId, toDecimalOrNull(toPaiseOrNull(extraction.requested_fee ?? extraction.accepted_fee ?? null)), toDecimalOrNull(offered), extraction.intent, JSON.stringify({ ...extraction, provider, injection: injection.matches }), d.decision, d.rule, d.reason, inv.status, next.status],
    );
    await q.query("update email_messages set processing_status = $2 where id = $1", [m.messageId, d.decision === "LATE_REPLY" ? "LATE" : d.decision === "IGNORE_AUTO_REPLY" ? "IGNORED" : "PROCESSED"]);
    await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, actorType: "AI", actor: provider, action: "INTENT_EXTRACTED", newValue: { intent: extraction.intent, secondary: extraction.secondary_intents, requested_fee: extraction.requested_fee, accepted_fee: extraction.accepted_fee, fee_kind: extraction.fee_kind, terms: extraction.requested_terms, confidence: extraction.confidence } });
    await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, actorType: "SYSTEM", action: "RULE_APPLIED", newValue: { decision: d.decision, rule: d.rule, email: d.email?.kind ?? null, fee: offered }, reason: d.reason });

    const touched = new Set<string>([inv.uploadId]);
    if (d.cancelOutreachJobs || d.substantive) {
      // Any substantive reply cancels the pending reminder (T17).
      await cancelInvitationJobs(q, inv.id, ["SEND_OUTREACH", "OUTREACH_REMINDER"], `Creator replied (${d.decision})`);
      await cancelPendingCreatorEmails(q, inv.id, ["REMINDER"], "Creator replied");
    }
    if (d.suppressCreator) for (const u of await suppressCreator(q, c.creator, inv.id, now)) touched.add(u);
    if (d.supersedeEscalation) await q.query("update escalations set status = 'SUPERSEDED', resolved_at = $2 where invitation_id = $1 and status in ('PENDING','APPROVED','CLARIFICATION_REQUESTED')", [inv.id, now]);
    const ctx = { ...c, inv: next };
    if (d.escalation) await createEscalation(q, ctx, d.escalation, m.text, m.messageId);
    if (d.decision === "RECORD_ON_ESCALATION" && esc) {
      if (esc.status === "CLARIFICATION_REQUESTED") await q.query("update escalations set status = 'PENDING' where id = $1", [esc.id]);
      await notifyEscalationUpdate(q, ctx, esc, m.text, m.messageId);
    }
    if (d.createDeliverables) await createDeliverables(q, next);
    let deliverableSummary: string | null = null;
    if (d.decision === "DELIVERABLE_SUBMISSION") deliverableSummary = await recordSubmission(q, next, extraction, m.messageId, m.text, now);

    if (d.email && !d.suppressCreator && !(gateOn && toManager && !approval)) {
      const fee = d.email.fee ?? (d.email.kind === "ESCALATION_ACK" || d.email.kind === "DECLINE" || d.email.kind === "DECLINE_ACK" || d.email.kind === "DELIVERABLE_ACK" ? null : next.currentOffer);
      const facts = creatorFacts(ctx, fee, { requestedFee: next.requestedFee, deliverableSummary });
      await queueCreatorEmail(q, ctx, d.email.kind, facts, `reply:${m.messageId}`, next.version, approval ? { aiCompose: false } : {});
    }
    if (approval) {
      await q.query("update pending_decisions set status = 'APPROVED', decided_at = $2, decided_by = $3, decided_via = $4, result = $5 where id = $1", [approval.pendingId, now, approval.by, approval.via, `${d.decision} (${d.rule}) -> ${next.status}`]);
      await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, actorType: "MANAGER", actor: approval.by, action: "DECISION_APPROVED", newValue: { decision: d.decision, rule: d.rule, via: approval.via } });
    }
    if (OUTREACH_ACCOUNTED.has(next.status) || touched.size > 1) for (const u of touched) await maybeSendSummary(q, u, now);
    return `${d.decision} (${d.rule}) -> ${next.status}`;
  });
}

/** Emails a decision will send once approved, rendered exactly as they will go out. */
function previewEmails(c: InvitationContext, d: Decision, text: string): EmailPreview[] {
  const out: EmailPreview[] = [];
  const inv = c.inv;
  if (d.email && !d.suppressCreator) {
    const nextOffer = d.updates.currentOffer !== undefined ? d.updates.currentOffer : inv.currentOffer;
    const kind = d.email.kind;
    const fee = d.email.fee ?? (kind === "ESCALATION_ACK" || kind === "DECLINE" || kind === "DECLINE_ACK" || kind === "DELIVERABLE_ACK" ? null : nextOffer);
    const requestedFee = d.updates.requestedFee !== undefined ? d.updates.requestedFee : inv.requestedFee;
    const r = renderCreatorEmail(kind, creatorFacts(c, fee, { requestedFee }));
    out.push({ audience: "CREATOR", kind, to: c.creator.email, subject: r.subject, text: r.text });
  }
  if (d.escalation) {
    const r = renderEscalationEmail({
      inviteId: inv.externalInviteId, creatorName: c.creator.name, creatorEmail: c.creator.email, campaign: c.campaign.campaign_name as string,
      standardFee: inv.standardFee, maxFee: inv.maxFee, currentOffer: inv.currentOffer, requestedFee: d.escalation.requestedFee, requestedTerms: d.escalation.requestedTerms,
      excerpt: text.slice(0, 1500), reason: d.escalation.reason, decisionRequired: d.escalation.decisionRequired, escalationType: d.escalation.type, dashboardUrl: dashboardUrl("/escalations"),
    });
    out.push({ audience: "MANAGER", kind: "ESCALATION", to: inv.managerEmail, subject: r.subject, text: r.text });
  }
  return out;
}

/** Save the decision for the manager to approve; cancel the reminder (the creator did reply). */
async function holdForApproval(
  q: Queryable, c: InvitationContext, m: CreatorMessage, d: Decision, extraction: InboundExtraction, provider: string,
  injection: { suspected: boolean; matches: string[] }, now: Date,
): Promise<string> {
  const inv = c.inv;
  const proposedStatus = d.newStatus ?? inv.status;
  const existing = (await q.query("select id from pending_decisions where message_id = $1 and status = 'PENDING'", [m.messageId])).rows[0];
  if (!existing) {
    const proposedFee = d.updates.confirmedFee ?? d.email?.fee ?? d.updates.currentOffer ?? null;
    await q.query(
      `insert into pending_decisions (invitation_id, message_id, manager_email, received_at, reply_text, extraction, provider, injection, decision, rule, reason, previous_status, proposed_status, proposed_fee, previews)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [inv.id, m.messageId, inv.managerEmail.toLowerCase(), m.receivedAt, m.text, JSON.stringify(extraction), provider, JSON.stringify(injection), d.decision, d.rule, d.reason, inv.status, proposedStatus, toDecimalOrNull(proposedFee), JSON.stringify(previewEmails(c, d, m.text))],
    );
    await q.query("update email_messages set processing_status = 'PROCESSED' where id = $1", [m.messageId]);
    if (d.cancelOutreachJobs || d.substantive) {
      await cancelInvitationJobs(q, inv.id, ["SEND_OUTREACH", "OUTREACH_REMINDER"], "Creator replied (decision awaiting manager approval)");
      await cancelPendingCreatorEmails(q, inv.id, ["REMINDER"], "Creator replied");
    }
    await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, actorType: "SYSTEM", action: "DECISION_AWAITING_APPROVAL", newValue: { decision: d.decision, rule: d.rule, proposedStatus }, reason: d.reason });
    // One approval email per manager for replies that arrive close together. Replies uploaded
    // from a workbook are reviewed and approved on the dashboard instead (no approval email).
    const uploaded = (await q.query<{ id: string }>("select resend_email_id as id from email_messages where id = $1", [m.messageId])).rows[0]?.id?.startsWith("sim_") ?? false;
    const bucket = Math.floor(now.getTime() / (5 * 60_000));
    if (!uploaded) await scheduleJob(q, { type: "APPROVAL_DIGEST", scheduledAt: addMinutes(now, 2), idempotencyKey: `approval-digest:${inv.managerEmail.toLowerCase()}:${bucket}`, payload: { manager: inv.managerEmail.toLowerCase() } });
  }
  return `AWAITING_APPROVAL: ${d.decision} (${d.rule}) -> ${proposedStatus}`;
}
