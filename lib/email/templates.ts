import { formatINR, plainRupees, type Paise } from "@/lib/money";

/**
 * Email templates. Subjects, invite IDs, amounts and the "collaboration details" block are always
 * rendered deterministically here. Gemini may only rewrite the prose paragraph of creator emails,
 * and that prose is checked by guard.ts before it is used.
 */

export type CreatorEmailKind =
  | "INITIAL_OUTREACH"
  | "FEE_ACCEPTANCE"
  | "COUNTEROFFER"
  | "CLARIFICATION"
  | "REMINDER"
  | "CONFIRMATION"
  | "DECLINE"
  | "DECLINE_ACK"
  | "ESCALATION_ACK"
  | "ESCALATION_RESOLUTION"
  | "DELIVERABLE_ACK";

export type ManagerEmailKind = "ESCALATION" | "VALIDATION_FAILURE" | "SUMMARY" | "MANAGER_DECISION_RECEIPT" | "APPROVAL_REQUEST" | "APPROVAL_RECEIPT";
export type EmailKind = CreatorEmailKind | ManagerEmailKind;

export interface CreatorFacts {
  inviteId: string;
  creatorName: string;
  campaign: string;
  product: string | null;
  deliverables: string;
  postDeadline: string; // YYYY-MM-DD
  fee: Paise | null; // the one amount this email is allowed to state
  requestedFee?: Paise | null; // creator's own ask (may be referenced in counteroffer/decline)
  resolution?: "APPROVED" | "REJECTED" | "CLARIFY";
  approvedTerms?: string | null;
  deliverableSummary?: string | null; // for DELIVERABLE_ACK
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

const firstName = (n: string) => n.trim().split(/\s+/)[0] || n;

export function creatorSubject(kind: CreatorEmailKind, inviteId: string): string {
  const tag = `[${inviteId}]`;
  switch (kind) {
    case "INITIAL_OUTREACH":
      return `${tag} Glowleaf Creator Collaboration`;
    case "REMINDER":
      return `${tag} Reminder: Glowleaf Creator Collaboration`;
    case "FEE_ACCEPTANCE":
    case "COUNTEROFFER":
      return `${tag} Collaboration Fee`;
    case "CLARIFICATION":
      return `${tag} Quick clarification`;
    case "CONFIRMATION":
      return `${tag} Collaboration confirmed`;
    case "DECLINE":
    case "DECLINE_ACK":
      return `${tag} Glowleaf collaboration update`;
    case "ESCALATION_ACK":
    case "ESCALATION_RESOLUTION":
      return `${tag} Your collaboration request`;
    case "DELIVERABLE_ACK":
      return `${tag} Deliverables received`;
  }
}

/** Default (fallback) prose for each creator email. Contains no amounts: the fee is in the details block. */
export function defaultProse(kind: CreatorEmailKind, f: CreatorFacts): string {
  const hi = `Hi ${firstName(f.creatorName)},`;
  const product = f.product ? ` featuring ${f.product}` : "";
  switch (kind) {
    case "INITIAL_OUTREACH":
      return `${hi}\n\nI'm reaching out from Glowleaf, the Mumbai skincare brand. We'd love to have you create content for our "${f.campaign}" campaign${product}. The deliverables, posting deadline and our fee are listed below.\n\nIf you'd like to go ahead, simply reply to this email to confirm.`;
    case "REMINDER":
      return `${hi}\n\nJust a gentle follow-up on our invitation to the "${f.campaign}" campaign. The details are below. If you're interested, please reply to this email to confirm.`;
    case "FEE_ACCEPTANCE":
      return `${hi}\n\nThank you for coming back to us. We can agree to the fee shown below for the "${f.campaign}" campaign. To lock the collaboration, please reply confirming that you accept this fee for the deliverables listed.`;
    case "COUNTEROFFER":
      return `${hi}\n\nThank you for your reply. We aren't able to meet the fee you asked for, but the fee below is the best we can offer for this campaign. If it works for you, please reply confirming that you accept it.`;
    case "CLARIFICATION":
      return `${hi}\n\nThanks for your reply. We want to make sure we understood you correctly: could you please confirm whether you'd like to take part in the "${f.campaign}" campaign at the fee below, and if not, what fee you are asking for (as a single total amount)?`;
    case "CONFIRMATION":
      return `${hi}\n\nWonderful, your collaboration on the "${f.campaign}" campaign is confirmed at the fee below. When your content is live, please reply to this email with the links so we can track your deliverables.`;
    case "DECLINE":
      return `${hi}\n\nThank you for your time and interest. Unfortunately we aren't able to move forward with this collaboration on these terms, so we'll close this invitation for now. We hope to work with you on a future campaign.`;
    case "DECLINE_ACK":
      return `${hi}\n\nThanks for letting us know. We've closed this invitation and hope to collaborate with you another time.`;
    case "ESCALATION_ACK":
      return `${hi}\n\nThank you for your reply. Some of what you asked for is outside the campaign brief, so we've passed it to our brand manager for review. No decision has been made on those points yet, and we'll get back to you by email.`;
    case "ESCALATION_RESOLUTION":
      if (f.resolution === "APPROVED")
        return `${hi}\n\nOur brand manager has reviewed your request. We can proceed on the terms below. To lock the collaboration, please reply confirming that you accept this fee and these terms.`;
      if (f.resolution === "REJECTED")
        return `${hi}\n\nOur brand manager has reviewed your request. We're not able to include the additional terms you asked for. We can proceed on the standard brief and the fee below. Please reply confirming whether you'd like to go ahead on that basis.`;
      return `${hi}\n\nOur brand manager has reviewed your request and would like a little more detail on the additional terms you mentioned. Could you reply explaining exactly what you are asking for?`;
    case "DELIVERABLE_ACK":
      return `${hi}\n\nThanks for sending your content links. We've recorded them against your deliverables; our team will review them. Please keep replying on this thread with any remaining links.`;
  }
}

/** Which fee label (if any) appears in the details block. */
function feeLabel(kind: CreatorEmailKind): string | null {
  switch (kind) {
    case "INITIAL_OUTREACH":
    case "REMINDER":
    case "CLARIFICATION":
      return "Fee offered";
    case "FEE_ACCEPTANCE":
      return "Agreed fee (awaiting your confirmation)";
    case "COUNTEROFFER":
      return "Our best offer";
    case "CONFIRMATION":
      return "Confirmed fee";
    case "ESCALATION_RESOLUTION":
      return "Fee";
    default:
      return null;
  }
}

export function detailsBlock(kind: CreatorEmailKind, f: CreatorFacts): string {
  const lines = ["-- Collaboration details --", `Invite ID: ${f.inviteId}`, `Campaign: ${f.campaign}`];
  if (f.product) lines.push(`Product: ${f.product}`);
  lines.push(`Deliverables: ${f.deliverables}`, `Posting deadline: ${formatDate(f.postDeadline)}`);
  const label = feeLabel(kind);
  if (label && f.fee !== null) lines.push(`${label}: ${formatINR(f.fee)} (INR, total for the deliverables above)`);
  if (kind === "ESCALATION_RESOLUTION" && f.resolution === "APPROVED" && f.approvedTerms) lines.push(`Approved additional terms: ${f.approvedTerms}`);
  if (kind === "DELIVERABLE_ACK" && f.deliverableSummary) lines.push(`Deliverable status: ${f.deliverableSummary}`);
  return lines.join("\n");
}

export function renderCreatorEmail(kind: CreatorEmailKind, f: CreatorFacts, prose?: string): RenderedEmail {
  const body = (prose ?? defaultProse(kind, f)).trim();
  const text = `${body}\n\n${detailsBlock(kind, f)}\n\nWarm regards,\nGlowleaf Creator Partnerships\n\nReply to this email to respond. To stop receiving these emails, reply "unsubscribe".`;
  return { subject: creatorSubject(kind, f.inviteId), text, html: textToHtml(text) };
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function textToHtml(text: string): string {
  const paras = text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`);
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2a24">${paras.join("")}</div>`;
}

// ---------------- Manager emails (fully deterministic) ----------------

export interface EscalationFacts {
  inviteId: string;
  creatorName: string;
  creatorEmail: string;
  campaign: string;
  standardFee: Paise;
  maxFee: Paise;
  currentOffer: Paise | null;
  requestedFee: Paise | null;
  requestedTerms: string[];
  excerpt: string;
  reason: string;
  decisionRequired: string;
  escalationType: string;
  dashboardUrl: string;
  isUpdate?: boolean;
}

export function renderEscalationEmail(f: EscalationFacts): RenderedEmail {
  const subject = `ESCALATION [${f.inviteId}]`;
  const lines = [
    f.isUpdate ? `The creator has replied on an open escalation for ${f.inviteId}.` : `A creator reply needs your decision before Glowleaf can respond.`,
    "",
    `Invite ID: ${f.inviteId}`,
    `Creator: ${f.creatorName} <${f.creatorEmail}>`,
    `Campaign: ${f.campaign}`,
    `Escalation type: ${f.escalationType}`,
    `Standard fee: ${formatINR(f.standardFee)}`,
    `Maximum approved fee: ${formatINR(f.maxFee)}`,
    `Current offered fee: ${formatINR(f.currentOffer)}`,
    `Requested fee: ${formatINR(f.requestedFee)}${f.requestedFee !== null && f.requestedFee > f.maxFee ? "  (ABOVE the approved maximum)" : ""}`,
    `Requested additional terms: ${f.requestedTerms.length ? f.requestedTerms.join("; ") : "none"}`,
    `Reason for escalation: ${f.reason}`,
    "",
    "Creator's message (excerpt):",
    ...f.excerpt.split("\n").map((l) => `> ${l}`),
    "",
    `Decision required: ${f.decisionRequired}`,
    "",
    "How to respond (reply to this email from your manager address, first line only):",
    `  YES  = approve what the creator asked for${f.requestedTerms.length ? ` (${f.requestedTerms.join("; ")})` : ""}`,
    "  NO   = reject; the creator is re-offered the standard brief",
    "  APPROVE TERMS: <the exact terms you approve>   (to approve different wording)",
    "  REQUEST CLARIFICATION",
    "",
    `Nothing has been agreed with the creator. Fees can never exceed ${formatINR(f.maxFee)} for this invitation, whatever the reply says. You can also decide on the dashboard: ${f.dashboardUrl}`,
  ];
  const text = lines.join("\n");
  return { subject, text, html: textToHtml(text) };
}

export interface ValidationEmailFacts {
  fileName: string;
  uploadedAt: string;
  errors: Array<{ sheet: string | null; row: number | null; field: string | null; error_code: string; message: string }>;
  dashboardUrl: string;
  /** Invite IDs found in the file, so the subject can start with one like every other email. */
  inviteIds?: string[];
}

export function renderValidationEmail(f: ValidationEmailFacts): RenderedEmail {
  // The case asks every subject to start with the invite ID; an upload can hold many, so the first
  // one leads and the rest are counted (and listed in the body).
  const ids = f.inviteIds ?? [];
  const tag = ids.length === 0 ? "[No invite ID]" : ids.length === 1 ? `[${ids[0]}]` : `[${ids[0]}] +${ids.length - 1} more`;
  const subject = `${tag} Creator upload rejected: ${f.fileName} (${f.errors.length} ${f.errors.length === 1 ? "problem" : "problems"})`;
  const rows = f.errors.map((e, i) => `${i + 1}. [${e.sheet ?? "File"}${e.row ? ` row ${e.row}` : ""}${e.field ? ` / ${e.field}` : ""}] ${e.error_code}: ${e.message}`);
  const text = [
    `The workbook "${f.fileName}" uploaded at ${f.uploadedAt} was NOT processed.`,
    "No emails were sent to any creator.",
    ...(ids.length ? [`Invitations in this file: ${ids.join(", ")}`] : ["No invite IDs could be read from this file."]),
    "",
    "Please fix the following and upload the corrected file:",
    ...rows,
    "",
    `Details: ${f.dashboardUrl}`,
  ].join("\n");
  return { subject, text, html: textToHtml(text) };
}

export interface SummaryLine {
  inviteId: string;
  status: "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";
  confirmedFee: Paise | null;
}

/** Exact case format: INV-001 | CONFIRMED | 12000 ; non-confirmed fees are "-". */
export function summaryLine(l: SummaryLine): string {
  const fee = l.status === "CONFIRMED" && l.confirmedFee !== null ? plainRupees(l.confirmedFee) : "-";
  return `${l.inviteId} | ${l.status} | ${fee}`;
}

export interface SummaryFacts {
  lines: SummaryLine[];
  confirmedSpend: Paise;
  approvedAllocation: Paise;
  compliant: boolean;
  pendingDecisions: string[];
  dashboardUrl: string;
  campaigns: string[];
}

export function renderSummaryEmail(f: SummaryFacts): RenderedEmail {
  const count = (s: SummaryLine["status"]) => f.lines.filter((l) => l.status === s).length;
  const text = [
    ...f.lines.map(summaryLine),
    "",
    `Campaign(s): ${f.campaigns.join(", ")}`,
    `Total invitations: ${f.lines.length}`,
    `Confirmed: ${count("CONFIRMED")}`,
    `Declined: ${count("DECLINED")}`,
    `No response: ${count("NO_RESPONSE")}`,
    `Escalated: ${count("ESCALATED")}`,
    `Confirmed spend: ${formatINR(f.confirmedSpend)}`,
    `Approved allocation: ${formatINR(f.approvedAllocation)}`,
    `Budget compliance: ${f.compliant ? "PASS - no fee above an approved maximum" : "FAIL - review the budget dashboard"}`,
    `Pending manager decisions: ${f.pendingDecisions.length ? f.pendingDecisions.join(", ") : "none"}`,
    `Dashboard: ${f.dashboardUrl}`,
  ].join("\n");
  return { subject: "Creator outreach summary", text, html: `<pre style="font-family:Menlo,Consolas,monospace;font-size:13px">${escapeHtml(text)}</pre>` };
}

export function renderDecisionReceipt(inviteId: string, outcome: string, detail: string): RenderedEmail {
  const text = `Your reply on ESCALATION [${inviteId}] was processed.\n\nOutcome: ${outcome}\n${detail}`;
  return { subject: `[${inviteId}] Escalation decision recorded`, text, html: textToHtml(text) };
}
