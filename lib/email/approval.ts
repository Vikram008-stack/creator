import { formatINR, type Paise } from "@/lib/money";
import { textToHtml, type RenderedEmail } from "./templates";

/** One email the system will send once the manager approves (shown as a preview). */
export interface EmailPreview {
  audience: "CREATOR" | "MANAGER";
  kind: string;
  to: string;
  subject: string;
  text: string;
}

export interface ApprovalItem {
  inviteId: string;
  creatorName: string;
  creatorEmail: string;
  replyText: string;
  decision: string;
  rule: string;
  reason: string;
  previousStatus: string;
  proposedStatus: string;
  proposedFee: Paise | null;
  previews: EmailPreview[];
}

/** Plain-language label for a rule-engine decision. */
export function classificationLabel(decision: string, proposedStatus: string): string {
  if (proposedStatus === "CONFIRMED") return "CONFIRM DEAL";
  if (proposedStatus === "ESCALATED" || decision.startsWith("ESCALATE")) return "ESCALATE TO MANAGER";
  if (decision === "OPT_OUT") return "OPT-OUT (stop emailing)";
  if (decision.startsWith("DECLINE")) return "DECLINE";
  if (decision.includes("COUNTER")) return "COUNTEROFFER";
  if (decision.includes("CLARIF")) return "ASK FOR CLARIFICATION";
  return decision.replace(/_/g, " ");
}

const quote = (s: string, max = 600) => (s.length > max ? `${s.slice(0, max)}…` : s).split("\n").map((l) => `   > ${l}`);
const indent = (s: string) => s.split("\n").map((l) => `   | ${l}`);

export function renderApprovalRequest(items: ApprovalItem[], dashboardUrl: string): RenderedEmail {
  const first = items[0]?.inviteId ?? "No invite ID";
  const more = items.length > 1 ? ` +${items.length - 1} more` : "";
  const subject = `[${first}]${more} · Approval needed: ${items.length} creator ${items.length === 1 ? "reply" : "replies"} classified`;
  const counts = new Map<string, number>();
  for (const it of items) counts.set(classificationLabel(it.decision, it.proposedStatus), (counts.get(classificationLabel(it.decision, it.proposedStatus)) ?? 0) + 1);
  const lines: string[] = [
    "Creator replies were read and classified by the rules. NOTHING has been sent to any creator yet.",
    "Each item shows the decision, the reason, and a preview of every email that will go out once you approve.",
    "",
    "Summary: " + [...counts].map(([k, n]) => `${n} × ${k}`).join(" · "),
    "",
    "HOW TO RESPOND — reply to this email (first lines only):",
    "  YES (or APPROVE ALL) = approve everything below",
    `  YES ${items.slice(0, 2).map((i) => i.inviteId).join(", ") || "INV-001"}  = approve only these`,
    `  NO ${items[0]?.inviteId ?? "INV-001"}  = reject this one (nothing is sent)`,
    "Lines can be combined (e.g. APPROVE ALL on one line and REJECT <invite ID> on the next: rejected items are not sent).",
    "Rejected items are not sent; you handle them yourself. Anything you do not mention stays pending.",
    "",
  ];
  items.forEach((it, n) => {
    lines.push(`${"=".repeat(64)}`);
    lines.push(`${n + 1}. ${it.inviteId} · ${it.creatorName} <${it.creatorEmail}>`);
    lines.push(`   Classification: ${classificationLabel(it.decision, it.proposedStatus)}  (${it.decision} · ${it.rule})`);
    lines.push(`   Status: ${it.previousStatus} -> ${it.proposedStatus}${it.proposedFee !== null ? ` · fee ${formatINR(it.proposedFee)}` : ""}`);
    lines.push(`   Reason: ${it.reason}`);
    lines.push("   Creator said:");
    lines.push(...quote(it.replyText));
    if (!it.previews.length) lines.push("   Emails: none (no email is sent for this decision).");
    for (const p of it.previews) {
      lines.push("");
      lines.push(`   EMAIL PREVIEW → ${p.audience === "MANAGER" ? "manager" : "creator"} ${p.to}`);
      lines.push(`   Subject: ${p.subject}`);
      lines.push(...indent(p.text));
    }
    lines.push("");
  });
  lines.push(`You can also approve or reject each item on the dashboard: ${dashboardUrl}`);
  const text = lines.join("\n");
  return { subject, text, html: textToHtml(text) };
}

export function renderApprovalReceipt(results: Array<{ inviteId: string; action: "APPROVED" | "REJECTED" | "FAILED" | "STALE"; detail: string }>, note: string | null): RenderedEmail {
  const first = results[0]?.inviteId ?? "No invite ID";
  const more = results.length > 1 ? ` +${results.length - 1} more` : "";
  const by = (a: string) => results.filter((r) => r.action === a).length;
  const subject = `[${first}]${more} · Approval received: ${by("APPROVED")} approved, ${by("REJECTED")} rejected`;
  const lines = [
    note ?? "Your reply was applied. Approved decisions are now being sent; rejected ones were not sent.",
    "",
    ...results.map((r) => `${r.inviteId}: ${r.action} — ${r.detail}`),
  ];
  const text = lines.join("\n");
  return { subject, text, html: textToHtml(text) };
}

export interface ApprovalCommands {
  approve: Set<string>;
  reject: Set<string>;
  understood: boolean;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Deterministic reader for the manager's reply. Only the lines the manager wrote (quoted text is
 * removed upstream) and only invite IDs that are in this approval request are considered.
 * REJECT always wins over APPROVE for the same invite.
 */
export function parseApprovalReply(text: string, inviteIds: string[]): ApprovalCommands {
  const approve = new Set<string>();
  const reject = new Set<string>();
  let understood = false;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith(">"));
  for (const raw of lines) {
    const line = raw.toUpperCase();
    const verb = line.match(/^(YES|APPROVE|APPROVED|CONFIRM|CONFIRMED|NO|REJECT|REJECTED|DECLINE)\b/)?.[1];
    if (!verb) continue;
    const isReject = /^(NO|REJECT|REJECTED|DECLINE)$/.test(verb);
    const [mainPart, exceptPart] = line.split(/\bEXCEPT\b/);
    const ids = inviteIds.filter((id) => new RegExp(`(^|[^A-Z0-9])${esc(id.toUpperCase())}([^A-Z0-9]|$)`).test(mainPart));
    const except = exceptPart ? inviteIds.filter((id) => new RegExp(`(^|[^A-Z0-9])${esc(id.toUpperCase())}([^A-Z0-9]|$)`).test(exceptPart)) : [];
    const all = /\bALL\b/.test(mainPart) || (!ids.length && /^(YES|APPROVE|APPROVED|CONFIRM|CONFIRMED)\s*[.!]*$/.test(mainPart.trim()));
    const targets = all ? inviteIds.filter((id) => !except.includes(id)) : ids;
    if (!targets.length) continue;
    understood = true;
    for (const id of targets) (isReject ? reject : approve).add(id);
  }
  for (const id of reject) approve.delete(id);
  return { approve, reject, understood };
}
