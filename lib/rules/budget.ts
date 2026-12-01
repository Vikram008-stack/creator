import type { Paise } from "@/lib/money";
import type { InvitationStatus } from "@/types/domain";

export interface BudgetRow {
  status: InvitationStatus;
  standardFee: Paise;
  maxFee: Paise;
  currentOffer: Paise | null;
  confirmedFee: Paise | null;
}

export interface BudgetSummary {
  invitations: number;
  standardBudget: Paise;
  maxApprovedBudget: Paise;
  confirmedSpend: Paise;
  confirmedCount: number;
  outstandingOffers: Paise;
  remainingAllocation: Paise;
  confirmedSavings: Paise;
  varianceVsStandard: Paise;
  averageConfirmedFee: Paise | null;
  violations: number;
  compliant: boolean;
}

const OPEN_OFFER: ReadonlySet<InvitationStatus> = new Set(["OUTREACH_QUEUED", "OUTREACH_SENT", "AWAITING_REPLY", "REMINDER_SENT", "NEGOTIATING", "AWAITING_CLARIFICATION", "ESCALATED"]);

/** Budget compliance maths in integer paise. A violation is any offer or deal above the snapshot maximum. */
export function summariseBudget(rows: BudgetRow[], campaignCap: Paise | null = null): BudgetSummary {
  let standardBudget = 0, maxApprovedBudget = 0, confirmedSpend = 0, confirmedCount = 0, outstandingOffers = 0, confirmedSavings = 0, varianceVsStandard = 0, violations = 0;
  for (const r of rows) {
    standardBudget += r.standardFee;
    maxApprovedBudget += r.maxFee;
    if (r.status === "CONFIRMED" && r.confirmedFee !== null) {
      confirmedSpend += r.confirmedFee;
      confirmedCount += 1;
      confirmedSavings += r.maxFee - r.confirmedFee;
      varianceVsStandard += r.confirmedFee - r.standardFee;
      if (r.confirmedFee > r.maxFee) violations += 1;
    } else if (OPEN_OFFER.has(r.status) && r.currentOffer !== null) {
      outstandingOffers += r.currentOffer;
    }
    if (r.currentOffer !== null && r.currentOffer > r.maxFee) violations += 1;
  }
  const allocation = campaignCap ?? maxApprovedBudget;
  if (campaignCap !== null && confirmedSpend > campaignCap) violations += 1;
  return {
    invitations: rows.length,
    standardBudget,
    maxApprovedBudget,
    confirmedSpend,
    confirmedCount,
    outstandingOffers,
    remainingAllocation: allocation - confirmedSpend,
    confirmedSavings,
    varianceVsStandard,
    averageConfirmedFee: confirmedCount ? Math.round(confirmedSpend / confirmedCount) : null,
    violations,
    compliant: violations === 0,
  };
}

/** Guard used right before any offer or confirmation is written. */
export function assertWithinMax(fee: Paise, max: Paise, what: string): void {
  if (!Number.isSafeInteger(fee) || fee < 0) throw new Error(`${what}: invalid amount`);
  if (fee > max) throw new Error(`BUDGET_VIOLATION: ${what} ${fee} exceeds approved maximum ${max}`);
}
