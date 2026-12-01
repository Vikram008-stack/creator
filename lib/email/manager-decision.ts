import { extractAmounts } from "./guard";
import { latestReply } from "./inbound";
import type { Paise } from "@/lib/money";

/**
 * Deterministic parser for a manager's escalation reply. Only these explicit first-line commands
 * count; anything else (e.g. "sounds fine", "ok") is NOT treated as approval.
 */
export type ManagerDecision =
  | { kind: "APPROVE_TERMS"; terms: string; amounts: Paise[] }
  | { kind: "REJECT_TERMS"; note: string }
  | { kind: "REQUEST_CLARIFICATION"; note: string }
  /** Plain YES: approve exactly the terms the creator asked for (fee cap still applies). */
  | { kind: "YES" }
  /** Plain NO: reject the extra terms (same as REJECT TERMS). */
  | { kind: "NO"; note: string }
  | { kind: "INVALID"; reason: string };

export function parseManagerDecision(body: string): ManagerDecision {
  const reply = latestReply(body);
  const lines = reply.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { kind: "INVALID", reason: "Empty reply" };
  const first = lines[0];
  const rest = lines.slice(1).join("\n");
  const approve = first.match(/^APPROVE TERMS\s*:\s*(.+)$/i);
  const commands = lines.filter((l) => /^(APPROVE TERMS|REJECT TERMS|REQUEST CLARIFICATION)\b/i.test(l));
  if (commands.length > 1) return { kind: "INVALID", reason: "Conflicting commands in one reply" };
  if (approve) {
    const terms = approve[1].trim();
    if (terms.length < 3) return { kind: "INVALID", reason: "APPROVE TERMS must state the exact terms approved" };
    return { kind: "APPROVE_TERMS", terms: terms.slice(0, 500), amounts: extractAmounts(terms) };
  }
  if (/^APPROVE TERMS\s*$/i.test(first)) return { kind: "INVALID", reason: "APPROVE TERMS must be followed by a colon and the exact terms approved" };
  if (/^REJECT TERMS\b/i.test(first)) return { kind: "REJECT_TERMS", note: rest.slice(0, 500) };
  if (/^REQUEST CLARIFICATION\b/i.test(first)) return { kind: "REQUEST_CLARIFICATION", note: rest.slice(0, 500) };
  // A bare YES / NO on the first line. Conditional answers ("yes, but only 2 months") are not
  // guessed at: the manager must write APPROVE TERMS: <exact terms> for those.
  const word = first.replace(/[.!\s]+$/, "").toLowerCase();
  if (["yes", "y", "yes please", "approve", "approved", "yes approve", "yes approved", "yes, approved", "yes, approve"].includes(word)) return { kind: "YES" };
  if (["no", "n", "no thanks", "no thank you", "reject", "rejected", "no, reject", "no reject"].includes(word)) return { kind: "NO", note: rest.slice(0, 500) };
  return { kind: "INVALID", reason: "First line must be YES, NO, APPROVE TERMS: <terms>, REJECT TERMS or REQUEST CLARIFICATION" };
}
