import type { InboundExtraction } from "@/lib/gemini/schemas";
import { toPaise, type Paise } from "@/lib/money";
import type { InvitationStatus } from "@/types/domain";
import { ACTIVE_OUTREACH } from "./state-machine";

/**
 * Deterministic negotiation engine (Rules A–J).
 * Pure function: takes the invitation snapshot + the validated AI extraction and returns a decision.
 * Gemini never decides; it only supplies the extraction. All fee ceilings are enforced here AND
 * by database CHECK constraints.
 */

export type EmailActionKind =
  | "FEE_ACCEPTANCE"
  | "COUNTEROFFER"
  | "CLARIFICATION"
  | "CONFIRMATION"
  | "DECLINE"
  | "DECLINE_ACK"
  | "ESCALATION_ACK"
  | "DELIVERABLE_ACK";

export interface EmailAction {
  kind: EmailActionKind;
  fee?: Paise;
}

export type DecisionCode =
  | "CONFIRM"
  | "ACCEPT_PROPOSED_FEE"
  | "COUNTER_AT_MAX"
  | "DECLINE_ABOVE_MAX"
  | "CLARIFY"
  | "DECLINE_UNCLEAR"
  | "DECLINE_BY_CREATOR"
  | "OPT_OUT"
  | "ESCALATE_TERMS"
  | "ESCALATE_POST_CONFIRMATION"
  | "ESCALATE_SUSPICIOUS"
  | "RECORD_ON_ESCALATION"
  | "IGNORE_AUTO_REPLY"
  | "LATE_REPLY"
  | "DELIVERABLE_SUBMISSION"
  | "NO_ACTION";

export type RuleCode =
  | "RULE_B_CLEAR_ACCEPTANCE"
  | "RULE_C_WITHIN_LIMIT"
  | "RULE_D_ABOVE_MAXIMUM"
  | "RULE_E_UNCLEAR"
  | "RULE_F_DECLINE"
  | "RULE_G_OPT_OUT"
  | "RULE_H_ADDITIONAL_TERMS"
  | "RULE_I_MULTIPLE_REQUESTS"
  | "RULE_J_CONFIRMED_DEAL"
  | "TERMINAL_PROTECTION"
  | "LATE_REPLY_PROTECTION"
  | "AUTO_REPLY_FILTER"
  | "PROMPT_INJECTION_GUARD"
  | "ESCALATION_PENDING";

export type EscalationType =
  | "EXCLUSIVITY"
  | "CONTENT_REUSE"
  | "ADDITIONAL_TERMS"
  | "MULTIPLE_REQUESTS"
  | "POST_CONFIRMATION_CHANGE"
  | "OPT_OUT_AFTER_CONFIRMATION"
  | "SUSPICIOUS_CONTENT"
  | "TECHNICAL_FAILURE";

export interface EscalationRequest {
  type: EscalationType;
  requestedTerms: string[];
  requestedFee: Paise | null;
  feeExceedsMax: boolean;
  reason: string;
  decisionRequired: string;
}

export interface NegotiationContext {
  status: InvitationStatus;
  standardFee: Paise;
  maxFee: Paise;
  currentOffer: Paise | null;
  counterofferCount: number;
  clarificationCount: number;
  /** The two-hour outreach window has passed. */
  outreachClosed: boolean;
  /** Open escalation on this invitation, if any. */
  escalation: null | { status: "PENDING" | "APPROVED" | "CLARIFICATION_REQUESTED"; approvedFee: Paise | null };
  /** Deterministic prompt-injection scanner hit on the creator's text. */
  injectionSuspected: boolean;
  /** Reply is a bare "okay / interested / noted" — never acceptance. */
  nonCommittal?: boolean;
  /** Amounts written in the reply (paise, deterministic parse). A confirmed fee must be one of them if any exist. */
  textAmounts?: Paise[];
  /** Single total the creator explicitly committed to in their own words (deterministic), or null. */
  committedAmount?: Paise | null;
}

export interface Decision {
  decision: DecisionCode;
  rule: RuleCode;
  newStatus: InvitationStatus | null;
  statusReason?: string;
  updates: {
    currentOffer?: Paise;
    requestedFee?: Paise | null;
    proposedFee?: Paise | null;
    confirmedFee?: Paise;
    incrementCounteroffer?: boolean;
    incrementClarification?: boolean;
  };
  /** Counts as a substantive creator reply (cancels the pending reminder). */
  substantive: boolean;
  email: EmailAction | null;
  escalation?: EscalationRequest;
  suppressCreator?: boolean;
  cancelOutreachJobs?: boolean;
  createDeliverables?: boolean;
  supersedeEscalation?: boolean;
  reason: string;
}

export const MIN_CONFIDENCE = 0.5;

const rupees = (n: number | null | undefined): Paise | null => (n === null || n === undefined ? null : toPaise(n));

/** Resolve a creator's requested total fee. Never guesses: ranges/per-item/unknown → ambiguous. */
export function resolveRequestedFee(x: InboundExtraction, currentOffer: Paise | null): { fee: Paise | null; ambiguous: boolean } {
  if (x.fee_kind === "RANGE" || x.fee_kind === "PER_DELIVERABLE" || x.fee_kind === "UNKNOWN") return { fee: null, ambiguous: true };
  if (x.fee_kind === "ADDITIONAL") {
    const add = rupees(x.additional_amount);
    if (add === null || currentOffer === null) return { fee: null, ambiguous: true };
    return { fee: currentOffer + add, ambiguous: false };
  }
  const fee = rupees(x.requested_fee);
  // Zero or negative fees are invalid: never agreed, always clarified.
  if (fee !== null && fee <= 0) return { fee: null, ambiguous: true };
  return { fee, ambiguous: false };
}

/** Resolve the specific fee a creator is accepting ("Yes, that works" → the outstanding offer). */
export function resolveAcceptedFee(x: InboundExtraction, currentOffer: Paise | null): Paise | null {
  const accepted = rupees(x.accepted_fee);
  if (accepted !== null) return accepted > 0 ? accepted : null;
  if (x.fee_kind === "TOTAL" && x.requested_fee !== null) return rupees(x.requested_fee);
  if (x.fee_kind === "ADDITIONAL" || x.fee_kind === "RANGE" || x.fee_kind === "PER_DELIVERABLE" || x.fee_kind === "UNKNOWN") return null;
  return currentOffer;
}

export function collectRequestedTerms(x: InboundExtraction): string[] {
  const terms = new Set<string>(x.requested_terms.map((t) => t.trim()).filter(Boolean));
  if (x.contains_exclusivity_request && ![...terms].some((t) => /exclusiv/i.test(t))) terms.add("Exclusivity");
  if (x.contains_content_reuse_request && ![...terms].some((t) => /reuse|usage|ads?\b|advert/i.test(t))) terms.add("Content reuse / paid ad usage rights");
  if (x.accepts_deliverables === false && ![...terms].some((t) => /deliverable/i.test(t))) terms.add("Different deliverables than the brief");
  if (x.accepts_post_deadline === false && ![...terms].some((t) => /deadline|date/i.test(t))) terms.add("Different posting deadline");
  if ((x.intent === "TERMS_REQUEST" || x.secondary_intents.includes("TERMS_REQUEST")) && terms.size === 0) terms.add("Additional terms not covered by the brief");
  return [...terms];
}

function escalationTypeFor(terms: string[], x: InboundExtraction, feeExceedsMax: boolean): EscalationType {
  const kinds = new Set<string>();
  if (x.contains_exclusivity_request || terms.some((t) => /exclusiv/i.test(t))) kinds.add("EX");
  if (x.contains_content_reuse_request || terms.some((t) => /reuse|usage|advert/i.test(t))) kinds.add("RE");
  const other = terms.filter((t) => !/exclusiv|reuse|usage|advert/i.test(t));
  if (other.length) kinds.add("OT");
  if (kinds.size > 1 || feeExceedsMax) return "MULTIPLE_REQUESTS";
  if (kinds.has("EX")) return "EXCLUSIVITY";
  if (kinds.has("RE")) return "CONTENT_REUSE";
  return "ADDITIONAL_TERMS";
}

const noUpdates = {};

export function decide(ctx: NegotiationContext, x: InboundExtraction): Decision {
  const intents = new Set([x.intent, ...x.secondary_intents]);

  // Auto-replies are never a substantive response.
  if (x.intent === "AUTO_REPLY") {
    return { decision: "IGNORE_AUTO_REPLY", rule: "AUTO_REPLY_FILTER", newStatus: null, updates: noUpdates, substantive: false, email: null, reason: "Automatic reply (out-of-office/bounce) ignored; not treated as a response." };
  }

  // 1. Opt-out always wins.
  if (x.intent === "OPT_OUT" || x.contains_opt_out || intents.has("OPT_OUT")) {
    if (ctx.status === "CONFIRMED") {
      return {
        decision: "OPT_OUT", rule: "RULE_G_OPT_OUT", newStatus: null, updates: noUpdates, substantive: true, email: null,
        suppressCreator: true, cancelOutreachJobs: true,
        escalation: { type: "OPT_OUT_AFTER_CONFIRMATION", requestedTerms: [], requestedFee: null, feeExceedsMax: false, reason: "Creator with a confirmed deal asked not to be emailed again.", decisionRequired: "Decide how to handle the confirmed collaboration. No further emails will be sent to this creator." },
        reason: "Opt-out after confirmation: creator suppressed; manager review required for the confirmed deal.",
      };
    }
    if (ctx.status === "DECLINED" || ctx.status === "NO_RESPONSE") {
      return { decision: "OPT_OUT", rule: "RULE_G_OPT_OUT", newStatus: null, updates: noUpdates, substantive: true, email: null, suppressCreator: true, cancelOutreachJobs: true, reason: "Opt-out recorded; invitation already closed." };
    }
    return {
      decision: "OPT_OUT", rule: "RULE_G_OPT_OUT", newStatus: "DECLINED", statusReason: "OPT_OUT", updates: noUpdates, substantive: true, email: null,
      suppressCreator: true, cancelOutreachJobs: true, supersedeEscalation: ctx.status === "ESCALATED",
      reason: "Creator asked not to be emailed again. Marked DECLINED (OPT_OUT); no acknowledgement sent.",
    };
  }

  const terms = collectRequestedTerms(x);
  const req = resolveRequestedFee(x, ctx.currentOffer);

  // 2. Terminal-state protections.
  if (ctx.status === "CONFIRMED") {
    if (intents.has("DELIVERABLE_SUBMISSION") || x.deliverable_evidence_urls.length > 0 || x.submitted_items.length > 0) {
      return { decision: "DELIVERABLE_SUBMISSION", rule: "RULE_J_CONFIRMED_DEAL", newStatus: null, updates: noUpdates, substantive: true, email: { kind: "DELIVERABLE_ACK" }, reason: "Deliverable evidence received for a confirmed deal." };
    }
    if (terms.length || intents.has("COUNTEROFFER") || req.fee !== null || intents.has("DECLINE")) {
      return {
        decision: "ESCALATE_POST_CONFIRMATION", rule: "RULE_J_CONFIRMED_DEAL", newStatus: null, updates: noUpdates, substantive: true, email: { kind: "ESCALATION_ACK" },
        escalation: {
          type: "POST_CONFIRMATION_CHANGE", requestedTerms: terms, requestedFee: req.fee, feeExceedsMax: req.fee !== null && req.fee > ctx.maxFee,
          reason: "Creator asked to change a confirmed deal.", decisionRequired: "Review the requested change. The confirmed fee is unchanged unless you decide otherwise; it can never exceed the approved maximum.",
        },
        reason: "Confirmed deals are never renegotiated automatically; sent to the manager.",
      };
    }
    return { decision: "NO_ACTION", rule: "RULE_J_CONFIRMED_DEAL", newStatus: null, updates: noUpdates, substantive: true, email: null, reason: "Message on a confirmed deal saved; no action required." };
  }
  if (ctx.status === "DECLINED" || ctx.status === "NO_RESPONSE") {
    return { decision: "LATE_REPLY", rule: "TERMINAL_PROTECTION", newStatus: null, updates: noUpdates, substantive: false, email: null, reason: `Reply after the invitation was closed as ${ctx.status}; saved and surfaced to the manager without reopening.` };
  }
  if (ctx.outreachClosed && ACTIVE_OUTREACH.has(ctx.status)) {
    return { decision: "LATE_REPLY", rule: "LATE_REPLY_PROTECTION", newStatus: null, updates: noUpdates, substantive: false, email: null, reason: "Reply arrived after the outreach deadline; saved and surfaced for manager review." };
  }

  // Security: instructions aimed at the system are never acted on.
  if (ctx.injectionSuspected && ctx.status !== "ESCALATED") {
    return {
      decision: "ESCALATE_SUSPICIOUS", rule: "PROMPT_INJECTION_GUARD", newStatus: "ESCALATED", statusReason: "SUSPICIOUS_CONTENT", updates: { requestedFee: req.fee }, substantive: true, email: null, cancelOutreachJobs: true,
      escalation: {
        type: "SUSPICIOUS_CONTENT", requestedTerms: terms, requestedFee: req.fee, feeExceedsMax: req.fee !== null && req.fee > ctx.maxFee,
        reason: "The reply contains instructions aimed at the automation (e.g. to ignore rules, change approved fees or update records). No automated action was taken.",
        decisionRequired: "Review the creator's message and decide how to proceed.",
      },
      reason: "Possible prompt injection; escalated without acting on it.",
    };
  }

  // Invitation already escalated: the manager owns the next step.
  if (ctx.status === "ESCALATED") {
    if (x.intent === "DECLINE") {
      return { decision: "DECLINE_BY_CREATOR", rule: "RULE_F_DECLINE", newStatus: "DECLINED", statusReason: "CREATOR_DECLINED", updates: noUpdates, substantive: true, email: { kind: "DECLINE_ACK" }, supersedeEscalation: true, cancelOutreachJobs: true, reason: "Creator withdrew while the escalation was open." };
    }
    if (ctx.escalation?.status === "APPROVED") {
      if (terms.length) {
        return {
          decision: "ESCALATE_TERMS", rule: "RULE_H_ADDITIONAL_TERMS", newStatus: null, updates: noUpdates, substantive: true, email: { kind: "ESCALATION_ACK" },
          escalation: { type: escalationTypeFor(terms, x, req.fee !== null && req.fee > ctx.maxFee), requestedTerms: terms, requestedFee: req.fee, feeExceedsMax: req.fee !== null && req.fee > ctx.maxFee, reason: "Creator raised further terms after the manager's approval.", decisionRequired: "Approve or reject the additional terms." },
          reason: "New terms after approval; escalated again.",
        };
      }
      if ((x.intent === "ACCEPT" || x.explicit_acceptance) && !x.conditional_acceptance && x.confidence >= MIN_CONFIDENCE) {
        const fee = resolveAcceptedFee(x, ctx.escalation.approvedFee ?? ctx.currentOffer);
        if (fee !== null && fee <= ctx.maxFee) {
          return { decision: "CONFIRM", rule: "RULE_B_CLEAR_ACCEPTANCE", newStatus: "CONFIRMED", updates: { confirmedFee: fee, currentOffer: fee }, substantive: true, email: { kind: "CONFIRMATION", fee }, createDeliverables: true, cancelOutreachJobs: true, reason: "Creator clearly accepted the manager-approved terms at a specific fee within the approved maximum." };
        }
      }
    }
    return { decision: "RECORD_ON_ESCALATION", rule: "ESCALATION_PENDING", newStatus: null, updates: noUpdates, substantive: true, email: null, reason: "Escalation is awaiting the manager; message attached as evidence." };
  }

  // 3. Unauthorized / additional terms → manager (Rules H and I). Never accepted or rejected automatically.
  if (terms.length > 0) {
    const feeExceedsMax = req.fee !== null && req.fee > ctx.maxFee;
    return {
      decision: "ESCALATE_TERMS", rule: feeExceedsMax || terms.length > 1 ? "RULE_I_MULTIPLE_REQUESTS" : "RULE_H_ADDITIONAL_TERMS",
      newStatus: "ESCALATED", statusReason: "ADDITIONAL_TERMS", updates: { requestedFee: req.fee }, substantive: true, email: { kind: "ESCALATION_ACK" }, cancelOutreachJobs: true,
      escalation: {
        type: escalationTypeFor(terms, x, feeExceedsMax), requestedTerms: terms, requestedFee: req.fee, feeExceedsMax,
        reason: feeExceedsMax ? "Creator requested terms outside the brief AND a fee above the approved maximum." : "Creator requested terms outside the brief.",
        decisionRequired: "Reply APPROVE TERMS: <terms you approve>, REJECT TERMS, or REQUEST CLARIFICATION. The fee can never exceed the approved maximum.",
      },
      reason: `Additional terms requested (${terms.join("; ")}); neither accepted nor rejected automatically.`,
    };
  }

  // 4. Explicit decline.
  if (x.intent === "DECLINE" && x.confidence >= MIN_CONFIDENCE) {
    return { decision: "DECLINE_BY_CREATOR", rule: "RULE_F_DECLINE", newStatus: "DECLINED", statusReason: "CREATOR_DECLINED", updates: noUpdates, substantive: true, email: { kind: "DECLINE_ACK" }, cancelOutreachJobs: true, reason: "Creator clearly declined." };
  }

  // 5. Clear acceptance of a specific fee. A bare "okay"/"interested" is never acceptance.
  if (ctx.nonCommittal && (x.intent === "ACCEPT" || x.explicit_acceptance || x.intent === "UNCLEAR" || x.intent === "OTHER")) {
    return clarifyOrDecline(ctx, "Non-committal reply (e.g. \"okay\" / \"interested\") is not a clear yes to a specific fee.");
  }
  let aboveMaxFromAcceptance: Paise | null = null;
  if ((x.intent === "ACCEPT" || x.explicit_acceptance) && x.confidence >= MIN_CONFIDENCE) {
    if (!x.conditional_acceptance) {
      const fee = resolveAcceptedFee(x, ctx.currentOffer);
      // Never confirm a fee the creator did not write when they wrote a different amount (e.g. "₹0").
      if (fee !== null && ctx.textAmounts && ctx.textAmounts.length > 0 && !ctx.textAmounts.includes(fee)) {
        return clarifyOrDecline(ctx, "The amount in the reply does not match the fee being accepted; asking which total they mean.");
      }
      if (fee !== null && fee <= ctx.maxFee) {
        return {
          decision: "CONFIRM", rule: fee === ctx.currentOffer ? "RULE_B_CLEAR_ACCEPTANCE" : "RULE_C_WITHIN_LIMIT", newStatus: "CONFIRMED",
          updates: { confirmedFee: fee, currentOffer: fee, requestedFee: fee === ctx.currentOffer ? undefined : fee }, substantive: true,
          email: { kind: "CONFIRMATION", fee }, createDeliverables: true, cancelOutreachJobs: true,
          reason: `Creator clearly accepted a specific fee within the approved maximum.`,
        };
      }
      if (fee !== null && fee > ctx.maxFee) aboveMaxFromAcceptance = fee;
    }
    if (aboveMaxFromAcceptance === null && req.fee === null) {
      return clarifyOrDecline(ctx, "Acceptance without an identifiable fee (or conditional acceptance); asking for explicit confirmation.");
    }
  }

  // 6. Counteroffer.
  const requested = aboveMaxFromAcceptance ?? req.fee;
  if (requested !== null || x.intent === "COUNTEROFFER") {
    if (requested === null || req.ambiguous || x.confidence < MIN_CONFIDENCE) {
      return clarifyOrDecline(ctx, "Fee was expressed as a range, per-item rate, unclear extra charge or could not be identified.");
    }
    if (requested <= ctx.maxFee && ctx.committedAmount === requested && !x.conditional_acceptance) {
      return {
        decision: "CONFIRM", rule: "RULE_C_WITHIN_LIMIT", newStatus: "CONFIRMED",
        updates: { confirmedFee: requested, currentOffer: requested, requestedFee: requested }, substantive: true,
        email: { kind: "CONFIRMATION", fee: requested }, createDeliverables: true, cancelOutreachJobs: true,
        reason: "Creator explicitly and unconditionally committed to a single total within the approved maximum.",
      };
    }
    if (requested <= ctx.maxFee) {
      return {
        decision: "ACCEPT_PROPOSED_FEE", rule: "RULE_C_WITHIN_LIMIT", newStatus: "NEGOTIATING",
        updates: { currentOffer: requested, requestedFee: requested, proposedFee: requested }, substantive: true,
        email: { kind: "FEE_ACCEPTANCE", fee: requested }, cancelOutreachJobs: false,
        reason: "Requested fee is within the approved maximum; agreed and asked the creator to confirm explicitly (not yet a deal).",
      };
    }
    if (ctx.counterofferCount === 0) {
      return {
        decision: "COUNTER_AT_MAX", rule: "RULE_D_ABOVE_MAXIMUM", newStatus: "NEGOTIATING",
        updates: { currentOffer: ctx.maxFee, requestedFee: requested, proposedFee: ctx.maxFee, incrementCounteroffer: true }, substantive: true,
        email: { kind: "COUNTEROFFER", fee: ctx.maxFee },
        reason: "Requested fee exceeds the approved maximum; one counteroffer at the maximum.",
      };
    }
    return {
      decision: "DECLINE_ABOVE_MAX", rule: "RULE_D_ABOVE_MAXIMUM", newStatus: "DECLINED", statusReason: "ABOVE_MAXIMUM",
      updates: { requestedFee: requested }, substantive: true, email: { kind: "DECLINE" }, cancelOutreachJobs: true,
      reason: "Creator still wants more than the approved maximum after the single counteroffer; politely declined.",
    };
  }

  // 7. Ambiguous.
  return clarifyOrDecline(ctx, "Reply could not be interpreted as a clear acceptance, counteroffer or decline.");
}

function clarifyOrDecline(ctx: NegotiationContext, why: string): Decision {
  if (ctx.clarificationCount === 0) {
    return {
      decision: "CLARIFY", rule: "RULE_E_UNCLEAR", newStatus: "AWAITING_CLARIFICATION", updates: { incrementClarification: true }, substantive: true,
      email: { kind: "CLARIFICATION" }, reason: `${why} One clarification request sent.`,
    };
  }
  return {
    decision: "DECLINE_UNCLEAR", rule: "RULE_E_UNCLEAR", newStatus: "DECLINED", statusReason: "UNCLEAR_AFTER_CLARIFICATION", updates: noUpdates, substantive: true,
    email: { kind: "DECLINE" }, cancelOutreachJobs: true, reason: `${why} Still unclear after the single clarification; treated as a no.`,
  };
}
