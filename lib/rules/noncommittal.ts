/**
 * Deterministic guard: very short, non-committal replies ("Okay", "Interested!", "Noted, thanks")
 * are never treated as acceptance, whatever the AI extraction says. They get the one clarification.
 */
const FILLER = new Set([
  "ok", "okay", "k", "kk", "interested", "im", "i", "am", "very", "noted", "cool", "fine", "alright", "hmm", "hmmm", "maybe",
  "thanks", "thank", "you", "hi", "hello", "hey", "sounds", "interesting", "great", "nice", "got", "it", "seen", "received",
  "will", "check", "let", "me", "know", "see",
]);
const COMMIT = /\b(yes|yeah|yep|accept|accepted|confirm|confirmed|deal|works|agree|agreed|go ahead|i'?m in|count me in|happy to|lock)\b/i;

export function isNonCommittal(text: string): boolean {
  const body = text.toLowerCase().trim();
  if (!body || COMMIT.test(body) || /\d/.test(body)) return false;
  const words = body.replace(/'/g, "").replace(/[^a-z ]+/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 6 && words.every((w) => FILLER.has(w));
}

const COMMIT_WORD = /\b(confirmed|i confirm|i accept|accepted|agreed|deal)\b/i;
const NEGATION = /\b(not|no|can'?t|cannot|won'?t|don'?t|never|unless)\b/i;
const CONDITION = /\b(if|provided|only if|as long as|but)\b/i;

/**
 * Deterministic: the creator clearly commits to ONE stated total ("Ok, ₹14,000 total, confirmed.").
 * Returns that amount (paise) or null. No question mark, negation or condition allowed.
 */
export function explicitCommitmentAmount(text: string, amounts: number[]): number | null {
  const distinct = [...new Set(amounts)];
  if (distinct.length !== 1 || distinct[0] <= 0) return null;
  if (!COMMIT_WORD.test(text) || NEGATION.test(text) || CONDITION.test(text) || text.includes("?")) return null;
  return distinct[0];
}
