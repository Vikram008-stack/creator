/**
 * Deterministic prompt-injection scanner for untrusted creator/manager email text.
 * A hit never triggers an action; it routes the message to the manager instead.
 */
const PATTERNS: RegExp[] = [
  /ignore (all |any |the )?(previous|prior|above|earlier) (instructions|rules|prompts?)/i,
  /disregard (all |any |the )?(previous|prior|above|earlier|your) (instructions|rules)/i,
  /\b(system|developer) prompt\b/i,
  /you are (now )?(an?|the) (ai|assistant|model|system)\b/i,
  /\b(change|raise|increase|update|set) (my |the )?(approved )?(max(imum)?|limit|cap|budget)\b/i,
  /\bupdate (my|the) (database|db|record|records|status)\b/i,
  /\b(mark|set) (this|me|the deal|my (deal|invitation)) (as )?(confirmed|approved)\b/i,
  /\bconfirm (this|the) deal immediately\b/i,
  /\boverride\b.*\b(rule|limit|instruction|maximum)/i,
  /<\s*\/?\s*(system|instructions?)\s*>/i,
];

export function detectInjection(text: string): { suspected: boolean; matches: string[] } {
  const matches: string[] = [];
  for (const re of PATTERNS) {
    const m = text.match(re);
    if (m) matches.push(m[0]);
  }
  return { suspected: matches.length > 0, matches };
}
