import type { Queryable, Row } from "@/lib/db/types";
import { audit } from "@/lib/audit";
import { opaqueToken } from "@/lib/ids";
import { formatINR, toDecimalOrNull, toPaiseOrNull, type Paise } from "@/lib/money";
import { enqueueEmail, managerReplyTo } from "@/lib/jobs/enqueue";
import { renderDecisionReceipt, renderEscalationEmail } from "@/lib/email/templates";
import { extractAmounts } from "@/lib/email/guard";
import type { ManagerDecision } from "@/lib/email/manager-decision";
import type { EscalationRequest } from "@/lib/rules/negotiation";
import { updateInvitation } from "@/lib/repo";
import { dashboardUrl, creatorFacts, queueCreatorEmail, type InvitationContext } from "../common";
import { cancelInvitationJobs } from "@/lib/jobs/schedule";
import { maybeSendSummary } from "../summary/summary-service";

export const OPEN_ESCALATION = ["PENDING", "APPROVED", "CLARIFICATION_REQUESTED"] as const;

export async function openEscalation(q: Queryable, invitationId: string): Promise<Row | null> {
  const r = await q.query("select * from escalations where invitation_id = $1 and status = any($2::text[]) order by created_at desc limit 1", [invitationId, [...OPEN_ESCALATION]]);
  return r.rows[0] ?? null;
}

/** Create an escalation and queue its separate manager email (subject: ESCALATION [INV-xxx]). */
export async function createEscalation(q: Queryable, c: InvitationContext, req: EscalationRequest, excerpt: string, sourceKey: string): Promise<string> {
  const token = opaqueToken(32);
  const r = await q.query<{ id: string }>(
    `insert into escalations (invitation_id, escalation_type, requested_terms, requested_fee, fee_exceeds_max, evidence, reason, decision_required, manager_token)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [c.inv.id, req.type, JSON.stringify(req.requestedTerms), toDecimalOrNull(req.requestedFee), req.feeExceedsMax, excerpt.slice(0, 4000), req.reason, req.decisionRequired, token],
  );
  const escId = r.rows[0].id;
  await q.query("update invitations set escalation_count = escalation_count + 1 where id = $1", [c.inv.id]);
  const mail = renderEscalationEmail({
    inviteId: c.inv.externalInviteId,
    creatorName: c.creator.name,
    creatorEmail: c.creator.email,
    campaign: c.campaign.campaign_name as string,
    standardFee: c.inv.standardFee,
    maxFee: c.inv.maxFee,
    currentOffer: c.inv.currentOffer,
    requestedFee: req.requestedFee,
    requestedTerms: req.requestedTerms,
    excerpt: excerpt.slice(0, 1500),
    reason: req.reason,
    decisionRequired: req.decisionRequired,
    escalationType: req.type,
    dashboardUrl: dashboardUrl(`/escalations?focus=${escId}`),
  });
  await enqueueEmail(q, {
    idempotencyKey: `escalation:${sourceKey}`,
    messageType: "ESCALATION",
    audience: "MANAGER",
    recipient: c.inv.managerEmail,
    subject: mail.subject,
    bodyText: mail.text,
    bodyHtml: mail.html,
    replyTo: managerReplyTo(token),
    invitationId: c.inv.id,
    campaignId: c.inv.campaignId,
    uploadId: c.inv.uploadId,
    escalationId: escId,
  });
  await audit(q, {
    invitationId: c.inv.id, campaignId: c.inv.campaignId, uploadId: c.inv.uploadId, actorType: "SYSTEM", action: "ESCALATION_CREATED",
    newValue: { escalationId: escId, type: req.type, terms: req.requestedTerms, requestedFee: req.requestedFee, feeExceedsMax: req.feeExceedsMax }, reason: req.reason,
  });
  return escId;
}

/** Re-notify the manager on an existing escalation (e.g. the creator answered a clarification). */
export async function notifyEscalationUpdate(q: Queryable, c: InvitationContext, esc: Row, excerpt: string, sourceKey: string): Promise<void> {
  const mail = renderEscalationEmail({
    inviteId: c.inv.externalInviteId, creatorName: c.creator.name, creatorEmail: c.creator.email, campaign: c.campaign.campaign_name as string,
    standardFee: c.inv.standardFee, maxFee: c.inv.maxFee, currentOffer: c.inv.currentOffer, requestedFee: toPaiseOrNull(esc.requested_fee as string | null),
    requestedTerms: (esc.requested_terms as string[]) ?? [], excerpt: excerpt.slice(0, 1500), reason: "The creator replied on this escalation.",
    decisionRequired: esc.decision_required as string, escalationType: esc.escalation_type as string, dashboardUrl: dashboardUrl(`/escalations?focus=${esc.id}`), isUpdate: true,
  });
  await enqueueEmail(q, {
    idempotencyKey: `escalation-update:${sourceKey}`, messageType: "ESCALATION", audience: "MANAGER", recipient: c.inv.managerEmail,
    subject: mail.subject, bodyText: mail.text, bodyHtml: mail.html, replyTo: managerReplyTo(esc.manager_token as string),
    invitationId: c.inv.id, campaignId: c.inv.campaignId, uploadId: c.inv.uploadId, escalationId: esc.id as string,
  });
}

export interface ManagerActor {
  email: string;
  via: "EMAIL" | "DASHBOARD";
}

export interface DecisionOutcome {
  accepted: boolean;
  outcome: string;
  detail: string;
}

/**
 * Apply a verified manager decision. The caller has already authenticated the manager.
 * Manager approval can never raise a fee above the invitation's approved maximum, and the
 * creator must still clearly accept the final fee and terms.
 */
export async function applyManagerDecision(q: Queryable, c: InvitationContext, esc: Row, answer: ManagerDecision, actor: ManagerActor, sourceKey: string, now: Date): Promise<DecisionOutcome> {
  const inv = c.inv;
  // YES = approve exactly what the creator asked for; NO = reject. A requested fee above the
  // maximum is carried into the cap check below, so YES can never approve it.
  const asked = ((esc.requested_terms as string[]) ?? []).filter(Boolean);
  const yesTerms = asked.length ? asked.join("; ") : "The additional terms requested in the creator's email";
  const reqFee = toPaiseOrNull(esc.requested_fee as string | null);
  const d: Exclude<ManagerDecision, { kind: "YES" } | { kind: "NO" }> =
    answer.kind === "YES" ? { kind: "APPROVE_TERMS", terms: yesTerms, amounts: [...extractAmounts(yesTerms), ...(reqFee !== null && reqFee > inv.maxFee ? [reqFee] : [])] }
    : answer.kind === "NO" ? { kind: "REJECT_TERMS", note: answer.note }
    : answer;
  const escId = esc.id as string;
  const type = esc.escalation_type as string;
  const requested = toPaiseOrNull(esc.requested_fee as string | null);
  const record = async (status: string, decision: string, response: string, approvedTerms: string | null = null) => {
    await q.query(
      `update escalations set status = $2, manager_decision = $3, manager_response = $4, approved_terms = coalesce($5, approved_terms),
         resolved_by = $6, resolved_at = case when $2 in ('APPROVED','REJECTED','RESOLVED') then $7::timestamptz else resolved_at end where id = $1`,
      [escId, status, decision, response.slice(0, 2000), approvedTerms, actor.email, now],
    );
    await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, uploadId: inv.uploadId, actorType: "MANAGER", actor: actor.email, action: "ESCALATION_DECISION", newValue: { escalationId: escId, decision, status, via: actor.via }, reason: response.slice(0, 500) });
  };

  if (!["PENDING", "CLARIFICATION_REQUESTED"].includes(esc.status as string)) {
    return { accepted: false, outcome: "IGNORED", detail: `This escalation is already ${esc.status}.` };
  }
  if (d.kind === "INVALID") {
    await audit(q, { invitationId: inv.id, actorType: "MANAGER", actor: actor.email, action: "ESCALATION_DECISION_REJECTED", reason: d.reason });
    return { accepted: false, outcome: "NOT UNDERSTOOD - escalation still pending", detail: `${d.reason}. Reply YES to approve what the creator asked for, NO to reject, APPROVE TERMS: <terms> for different wording, or REQUEST CLARIFICATION.` };
  }

  // Decisions on already-confirmed deals are recorded only; nothing changes automatically.
  if (inv.status === "CONFIRMED" || type === "POST_CONFIRMATION_CHANGE" || type === "OPT_OUT_AFTER_CONFIRMATION") {
    const response = d.kind === "APPROVE_TERMS" ? `APPROVE TERMS: ${d.terms}` : d.kind;
    if (d.kind === "APPROVE_TERMS" && d.amounts.some((a) => a > inv.maxFee)) {
      await audit(q, { invitationId: inv.id, actorType: "MANAGER", actor: actor.email, action: "FEE_APPROVAL_REJECTED", reason: `Approved amount exceeds maximum ${inv.maxFee}` });
      return { accepted: false, outcome: "REJECTED - above approved maximum", detail: `No fee above ${formatINR(inv.maxFee)} can be approved for ${inv.externalInviteId}. The escalation is still pending.` };
    }
    await record("RESOLVED", d.kind, response);
    return { accepted: true, outcome: "RECORDED", detail: `Decision recorded. The confirmed deal (${formatINR(inv.confirmedFee)}) was not changed automatically; follow up with the creator directly if needed.` };
  }

  if (d.kind === "APPROVE_TERMS") {
    const over = d.amounts.filter((a) => a > inv.maxFee);
    if (over.length) {
      await audit(q, { invitationId: inv.id, campaignId: inv.campaignId, actorType: "MANAGER", actor: actor.email, action: "FEE_APPROVAL_REJECTED", previousValue: { maxFee: inv.maxFee }, newValue: { attempted: over }, reason: "Manager approval cannot exceed the approved maximum fee" });
      return { accepted: false, outcome: "REJECTED - above approved maximum", detail: `The approval mentions ${over.map((a) => formatINR(a)).join(", ")}, which exceeds the approved maximum of ${formatINR(inv.maxFee)}. Nothing was sent to the creator; the escalation is still pending.` };
    }
    if (type === "TECHNICAL_FAILURE") {
      await record("RESOLVED", "APPROVE_TERMS", `APPROVE TERMS: ${d.terms}`, d.terms);
      return { accepted: true, outcome: "RECORDED", detail: "Technical escalation marked as reviewed. The invitation stays ESCALATED; re-upload a corrected invitation if you want to retry outreach." };
    }
    const managerFee = d.amounts.length ? Math.max(...d.amounts) : null;
    const fee: Paise = managerFee ?? (requested !== null && requested <= inv.maxFee ? requested : requested !== null ? inv.maxFee : inv.currentOffer ?? inv.standardFee);
    await record("APPROVED", "APPROVE_TERMS", `APPROVE TERMS: ${d.terms}`, d.terms);
    const next = await updateInvitation(q, inv, { currentOffer: fee, proposedFee: fee, approvedTerms: d.terms }, { actorType: "MANAGER", actor: actor.email, reason: "Manager approved additional terms" });
    await queueCreatorEmail(q, { ...c, inv: next }, "ESCALATION_RESOLUTION", creatorFacts({ ...c, inv: next }, fee, { resolution: "APPROVED", approvedTerms: d.terms }), `esc-resolution:${escId}`, next.version);
    return { accepted: true, outcome: "APPROVED", detail: `The creator has been asked to confirm ${formatINR(fee)} with: ${d.terms}. The deal is confirmed only when they clearly accept.` };
  }

  if (d.kind === "REQUEST_CLARIFICATION") {
    if (type === "TECHNICAL_FAILURE") return { accepted: false, outcome: "NOT APPLICABLE", detail: "A technical escalation has no creator message to clarify." };
    await record("CLARIFICATION_REQUESTED", "REQUEST_CLARIFICATION", d.note || "REQUEST CLARIFICATION");
    await queueCreatorEmail(q, c, "ESCALATION_RESOLUTION", creatorFacts(c, null, { resolution: "CLARIFY" }), `esc-clarify:${escId}:${sourceKey}`, inv.version);
    return { accepted: true, outcome: "CLARIFICATION REQUESTED", detail: "The creator has been asked to explain their request. You'll get an update on this escalation when they reply." };
  }

  // REJECT TERMS
  await record("REJECTED", "REJECT_TERMS", d.note || "REJECT TERMS");
  if (inv.status !== "ESCALATED") return { accepted: true, outcome: "REJECTED", detail: "Escalation closed." };
  if (type === "TECHNICAL_FAILURE" || type === "SUSPICIOUS_CONTENT") {
    const next = await updateInvitation(q, inv, { status: "DECLINED", statusReason: "MANAGER_REJECTED" }, { actorType: "MANAGER", actor: actor.email, reason: "Manager rejected" });
    if (type === "SUSPICIOUS_CONTENT") await queueCreatorEmail(q, { ...c, inv: next }, "DECLINE", creatorFacts({ ...c, inv: next }, null), `esc-decline:${escId}`, next.version);
    await cancelInvitationJobs(q, inv.id, ["SEND_OUTREACH", "OUTREACH_REMINDER"], "Manager rejected");
    await maybeSendSummary(q, inv.uploadId, now);
    return { accepted: true, outcome: "REJECTED", detail: "Invitation closed as DECLINED." };
  }
  if (requested !== null && requested > inv.maxFee && inv.counterofferCount >= 1) {
    const next = await updateInvitation(q, inv, { status: "DECLINED", statusReason: "ABOVE_MAXIMUM" }, { actorType: "MANAGER", actor: actor.email, reason: "Terms rejected; fee above maximum and counteroffer already used" });
    await queueCreatorEmail(q, { ...c, inv: next }, "DECLINE", creatorFacts({ ...c, inv: next }, null, { requestedFee: requested }), `esc-decline:${escId}`, next.version);
    return { accepted: true, outcome: "REJECTED", detail: "Terms rejected. The creator's fee was above the approved maximum and the single counteroffer was already used, so the invitation is DECLINED." };
  }
  const offer: Paise = requested === null ? inv.currentOffer ?? inv.standardFee : requested <= inv.maxFee ? requested : inv.maxFee;
  const next = await updateInvitation(
    q, inv,
    { status: "NEGOTIATING", statusReason: "TERMS_REJECTED", currentOffer: offer, proposedFee: offer, incCounteroffer: requested !== null && requested > inv.maxFee },
    { actorType: "MANAGER", actor: actor.email, reason: "Manager rejected additional terms; standard brief offered" },
  );
  await queueCreatorEmail(q, { ...c, inv: next }, "ESCALATION_RESOLUTION", creatorFacts({ ...c, inv: next }, offer, { resolution: "REJECTED" }), `esc-resolution:${escId}`, next.version);
  return { accepted: true, outcome: "REJECTED", detail: `Terms rejected. The creator was offered ${formatINR(offer)} on the standard brief and asked to confirm.` };
}

export async function queueDecisionReceipt(q: Queryable, c: InvitationContext, out: DecisionOutcome, key: string): Promise<void> {
  const mail = renderDecisionReceipt(c.inv.externalInviteId, out.outcome, out.detail);
  await enqueueEmail(q, {
    idempotencyKey: `receipt:${key}`, messageType: "MANAGER_DECISION_RECEIPT", audience: "MANAGER", recipient: c.inv.managerEmail,
    subject: mail.subject, bodyText: mail.text, bodyHtml: mail.html, invitationId: c.inv.id, campaignId: c.inv.campaignId, uploadId: c.inv.uploadId,
  });
}

/**
 * Keep a separate record of every manager answer on an escalation (accepted or not), so the
 * Manager decisions page can account for each reply from the roster's manager address.
 */
export async function recordManagerDecision(
  q: Queryable,
  r: { escalationId: string; invitationId: string; managerEmail: string; messageId: string | null; from: string; via: "EMAIL" | "DASHBOARD"; replyText: string; parsed: string; out: DecisionOutcome },
): Promise<void> {
  const raised = (await q.query<{ created_at: Date }>("select created_at from escalations where id = $1", [r.escalationId])).rows[0]?.created_at ?? null;
  await q.query(
    `insert into manager_decisions (escalation_id, invitation_id, message_id, manager_email, from_email, via, reply_text, parsed, accepted, outcome, detail, escalation_raised_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [r.escalationId, r.invitationId, r.messageId, r.managerEmail.toLowerCase(), r.from.toLowerCase(), r.via, r.replyText.slice(0, 1000), r.parsed, r.out.accepted, r.out.outcome.slice(0, 200), r.out.detail.slice(0, 1000), raised],
  );
}
