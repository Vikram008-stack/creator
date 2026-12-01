import type { Paise } from "@/lib/money";
import type { CreatorEmailKind, CreatorFacts } from "./templates";

/**
 * Validates AI-written prose before it can be sent. Any amount, promise or commitment that the
 * permitted action did not authorise blocks the text (the caller retries once, then falls back
 * to the deterministic template).
 */

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50 };

/** Extract every money-like amount (in paise) mentioned in free text. */
export function extractAmounts(text: string): Paise[] {
  const out: Paise[] = [];
  const t = text.toLowerCase();
  // ₹12,000 / Rs. 12000 / INR 12000 / 12000 rupees / 12k / 12.5k / 1.2 lakh
  const re = /(?:₹|rs\.?|inr)\s*(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lakhs|thousand)?|(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lakhs|thousand|rupees|inr|\/-)\b|\b(\d{1,3}(?:,\d{2,3})+|\d{4,})(?:\.\d+)?\b/g;
  for (const m of t.matchAll(re)) {
    const num = m[1] ?? m[3] ?? m[5];
    const unit = m[2] ?? m[4] ?? "";
    if (!num) continue;
    let v = Number(num.replace(/,/g, ""));
    if (!Number.isFinite(v)) continue;
    if (unit === "k" || unit === "thousand") v *= 1000;
    if (unit.startsWith("lakh")) v *= 100000;
    if (v >= 1900 && v <= 2100 && !m[1] && !unit) continue; // a year, not an amount
    out.push(Math.round(v * 100));
  }
  for (const m of t.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)\s+(thousand|lakh)/g)) {
    out.push(WORD_NUM[m[1]] * (m[2] === "lakh" ? 100000 : 1000) * 100);
  }
  return out;
}

const ALWAYS_BANNED: Array<[RegExp, string]> = [
  [/exclusiv/i, "mentions exclusivity"],
  [/\b(usage|reuse|re-use|whitelist\w*|paid (ads?|media|promotion)|boost(ed|ing)? post)\b/i, "mentions content usage/ad rights"],
  [/\b(bonus|incentive|commission|affiliate)\b/i, "promises extra payment"],
  [/\b(free (products?|samples?|kit)|pr (box|package)|gift(ed)? (box|hamper|products?))\b/i, "promises free products"],
  [/\b(within \d+ (days?|weeks?)|net ?\d+|upfront|advance payment|paid on|payment (date|schedule|terms))\b/i, "states payment terms/dates"],
  [/\b(contract|agreement) (is )?attached\b/i, "references an attachment/contract"],
  [/\bguarantee/i, "makes a guarantee"],
  [/\b(maximum|max) (fee|budget|rate)\b/i, "discloses an internal limit"],
  [/\b(budget (is|of|limit))\b/i, "discloses budget"],
];

export interface GuardResult {
  ok: boolean;
  problems: string[];
}

export function guardProse(kind: CreatorEmailKind, f: CreatorFacts, prose: string): GuardResult {
  const problems: string[] = [];
  if (!prose || prose.trim().length < 20) problems.push("empty or too short");
  if (prose.length > 3000) problems.push("too long");

  const allowed = new Set<Paise>();
  if (f.fee !== null) allowed.add(f.fee);
  if ((kind === "COUNTEROFFER" || kind === "DECLINE") && f.requestedFee) allowed.add(f.requestedFee);
  for (const a of extractAmounts(prose)) {
    if (!allowed.has(a)) problems.push(`unauthorised amount ${a / 100}`);
  }
  for (const [re, why] of ALWAYS_BANNED) {
    if (!re.test(prose)) continue;
    // Only manager-approved terms may be named, and only in the approval email.
    const approvedMention = kind === "ESCALATION_RESOLUTION" && f.resolution === "APPROVED" && !!f.approvedTerms && re.test(f.approvedTerms);
    if (!approvedMention) problems.push(why);
  }
  if (kind !== "CONFIRMATION" && /\b(is|are) (now )?confirmed\b|\bconfirmed at\b|we have a deal/i.test(prose)) problems.push("claims a confirmation that does not exist");
  if ((kind === "ESCALATION_ACK" || kind === "CLARIFICATION") && /\b(we (accept|agree|approve)|approved|agreed to)\b/i.test(prose)) problems.push("implies acceptance of terms");
  if (/\b(INV-[A-Za-z0-9-]+)\b/.test(prose) && !prose.includes(f.inviteId)) problems.push("mentions a different invitation");
  if (/<script|javascript:|on\w+=/i.test(prose)) problems.push("contains script content");
  if (/https?:\/\//i.test(prose)) problems.push("contains a link");
  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}
