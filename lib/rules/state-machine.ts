import type { InvitationStatus, OutreachOutcome } from "@/types/domain";

/**
 * Centralised invitation state machine. Every status change in the system goes through
 * assertTransition(); the frontend, webhooks and Gemini can never set a status directly.
 */
const T: Record<InvitationStatus, InvitationStatus[]> = {
  PENDING: ["OUTREACH_QUEUED", "DECLINED", "ESCALATED"],
  OUTREACH_QUEUED: ["OUTREACH_SENT", "DECLINED", "ESCALATED", "NO_RESPONSE"],
  OUTREACH_SENT: ["AWAITING_REPLY", "DECLINED", "ESCALATED", "NO_RESPONSE"],
  AWAITING_REPLY: ["REMINDER_SENT", "NEGOTIATING", "AWAITING_CLARIFICATION", "CONFIRMED", "DECLINED", "ESCALATED", "NO_RESPONSE"],
  REMINDER_SENT: ["NEGOTIATING", "AWAITING_CLARIFICATION", "CONFIRMED", "DECLINED", "ESCALATED", "NO_RESPONSE"],
  NEGOTIATING: ["NEGOTIATING", "AWAITING_CLARIFICATION", "CONFIRMED", "DECLINED", "ESCALATED"],
  AWAITING_CLARIFICATION: ["NEGOTIATING", "CONFIRMED", "DECLINED", "ESCALATED"],
  // Escalations are resolved by the manager; the creator must still accept the final terms.
  ESCALATED: ["CONFIRMED", "DECLINED", "NEGOTIATING"],
  // Terminal outcomes. Confirmed deals are never renegotiated automatically.
  CONFIRMED: [],
  DECLINED: [],
  NO_RESPONSE: [],
};

export const TERMINAL: ReadonlySet<InvitationStatus> = new Set(["CONFIRMED", "DECLINED", "NO_RESPONSE"]);
export const OUTREACH_ACCOUNTED: ReadonlySet<InvitationStatus> = new Set(["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"]);
/** Still in the automated initial-outreach loop. */
export const ACTIVE_OUTREACH: ReadonlySet<InvitationStatus> = new Set([
  "PENDING", "OUTREACH_QUEUED", "OUTREACH_SENT", "AWAITING_REPLY", "REMINDER_SENT", "NEGOTIATING", "AWAITING_CLARIFICATION",
]);

export class InvalidTransitionError extends Error {
  constructor(public from: InvitationStatus, public to: InvitationStatus) {
    super(`Invalid invitation transition ${from} -> ${to}`);
  }
}

export function canTransition(from: InvitationStatus, to: InvitationStatus): boolean {
  return T[from].includes(to);
}

export function assertTransition(from: InvitationStatus, to: InvitationStatus): void {
  if (from === to && from !== "NEGOTIATING") return; // idempotent no-op
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

export function isOutreachOutcome(s: InvitationStatus): s is OutreachOutcome {
  return OUTREACH_ACCOUNTED.has(s);
}

export function allowedTransitions(from: InvitationStatus): InvitationStatus[] {
  return [...T[from]];
}
