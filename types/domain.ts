import type { Paise } from "@/lib/money";

export const INVITATION_STATUSES = [
  "PENDING",
  "OUTREACH_QUEUED",
  "OUTREACH_SENT",
  "AWAITING_REPLY",
  "NEGOTIATING",
  "AWAITING_CLARIFICATION",
  "REMINDER_SENT",
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "ESCALATED",
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** Initial-outreach terminal business outcomes (the four summary statuses). */
export const OUTREACH_OUTCOMES = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] as const;
export type OutreachOutcome = (typeof OUTREACH_OUTCOMES)[number];

export const DELIVERABLE_STATUSES = ["PENDING", "PARTIALLY_SUBMITTED", "SUBMITTED", "VERIFIED", "OVERDUE"] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];

export type ActorType = "SYSTEM" | "MANAGER" | "CREATOR" | "AI" | "SCHEDULER" | "WEBHOOK";

export interface Invitation {
  id: string;
  externalInviteId: string;
  uploadId: string;
  campaignId: string;
  creatorId: string;
  managerEmail: string;
  deliverables: string;
  postDeadline: string; // YYYY-MM-DD
  standardFee: Paise;
  maxFee: Paise;
  currentOffer: Paise | null;
  requestedFee: Paise | null;
  proposedFee: Paise | null;
  confirmedFee: Paise | null;
  status: InvitationStatus;
  statusReason: string | null;
  deliveryState: string;
  technicalError: string | null;
  replyToken: string;
  reminderCount: number;
  clarificationCount: number;
  counterofferCount: number;
  escalationCount: number;
  substantiveReplyCount: number;
  approvedTerms: string | null;
  lastOutboundAt: Date | null;
  lastInboundAt: Date | null;
  reminderDueAt: Date | null;
  resolutionDueAt: Date | null;
  confirmedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  version: number;
}

export interface Creator {
  id: string;
  externalCreatorId: string;
  name: string;
  email: string;
  niche: string;
  standardFee: Paise;
  maxFee: Paise;
  doNotContact: boolean;
}
