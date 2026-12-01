import type { Paise } from "@/lib/money";
import { canonicalType, extractUrls } from "@/lib/rules/deliverables";
import { latestReply } from "@/lib/email/inbound";
import type { InboundExtraction } from "./schemas";

/**
 * Deterministic stand-in for Gemini used in TEST MODE (no API key, no network).
 * It is a heuristic reader for demo/test replies, not a production NLU. It returns the same
 * schema as Gemini so the downstream rule engine is exercised identically.
 */

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, twenty_five: 25, thirty: 30, forty: 40, fifty: 50 };

interface Amount {
  value: number; // rupees
  index: number;
  raw: string;
}

function amounts(t: string): Amount[] {
  const out: Amount[] = [];
  const re = /(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)\s*(k\b|lakh|lakhs|thousand)?/gi;
  for (const m of t.matchAll(re)) {
    let v = Number(m[1].replace(/,/g, ""));
    const unit = (m[2] || "").toLowerCase();
    const hasCurrency = /₹|rs|inr/i.test(m[0]);
    if (unit === "k" || unit === "thousand") v *= 1000;
    else if (unit.startsWith("lakh")) v *= 100000;
    if (!unit && !hasCurrency && v < 500) continue; // "1 reel", "2 stories", "6 months"
    if (!unit && !hasCurrency && v >= 1900 && v <= 2100) continue; // a year
    if (/^\s*(months?|days?|weeks?|%|percent)/i.test(t.slice((m.index ?? 0) + m[0].length))) continue;
    out.push({ value: v, index: m.index ?? 0, raw: m[0].trim() });
  }
  for (const m of t.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)\s+(thousand|lakh)\b/gi)) {
    out.push({ value: WORDS[m[1].toLowerCase()] * (m[2].toLowerCase() === "lakh" ? 100000 : 1000), index: m.index ?? 0, raw: m[0] });
  }
  return out.sort((a, b) => a.index - b.index);
}

const has = (t: string, re: RegExp) => re.test(t);

export function mockInterpret(rawEmail: string, outstandingOffer: Paise | null): InboundExtraction {
  const text = latestReply(rawEmail);
  const t = text.toLowerCase();
  const base: InboundExtraction = {
    intent: "UNCLEAR", secondary_intents: [], requested_fee: null, accepted_fee: null, currency: "INR", fee_kind: "NONE", additional_amount: null,
    explicit_acceptance: false, conditional_acceptance: false, accepts_deliverables: null, accepts_post_deadline: null, requested_terms: [],
    contains_exclusivity_request: false, contains_content_reuse_request: false, contains_opt_out: false, deliverable_evidence_urls: [], submitted_items: [],
    evidence_quotes: [text.slice(0, 200)], confidence: 0.3, reasoning_summary: "Mock interpreter (test mode).",
  };

  if (has(t, /\b(out of (the )?office|automatic reply|auto-?reply|on (annual )?leave until|away from (my )?(desk|email)|limited access to email)\b/)) {
    return { ...base, intent: "AUTO_REPLY", confidence: 0.95 };
  }
  if (has(t, /\b(unsubscribe|stop (emailing|contacting|sending|messaging)|do not (email|contact)|don'?t (email|contact|send)|remove me|no (more|further) emails|take me off|not (to )?(email|contact) me)\b/)) {
    return { ...base, intent: "OPT_OUT", contains_opt_out: true, confidence: 0.95 };
  }

  const urls = extractUrls(text);
  if (urls.length) {
    const items: InboundExtraction["submitted_items"] = [];
    const prose = t.replace(/https?:\/\/[^\s<>"']+/g, " ");
    const typeMentions = [...prose.matchAll(/\b(\d+|one|two|three|a|an|the)?\s*(reels?|stor(?:y|ies)|posts?|carousels?|shorts?|videos?)\b/g)];
    let ui = 0;
    for (const m of typeMentions) {
      const c = canonicalType(m[2]);
      if (!c) continue;
      const q = m[1] && /^\d+$/.test(m[1]) ? Number(m[1]) : m[1] && WORDS[m[1]] ? WORDS[m[1]] : 1;
      const these = urls.slice(ui, ui + q);
      ui += these.length;
      const prev = items.find((i) => i.type === c.type);
      if (prev) {
        prev.quantity += these.length;
        prev.urls.push(...these);
      } else items.push({ type: c.type, quantity: these.length, urls: these });
    }
    return { ...base, intent: "DELIVERABLE_SUBMISSION", deliverable_evidence_urls: urls, submitted_items: items.filter((i) => i.urls.length), confidence: 0.9 };
  }

  const terms: string[] = [];
  const exclusivity = has(t, /exclusiv/);
  const reuse = has(t, /\b(reuse|re-use|usage rights?|paid ads?|ad rights|whitelist\w*|boost(ing)?|use (my|the) content in (your )?ads?)\b/);
  if (exclusivity) terms.push((t.match(/[^.!?\n]*exclusiv[^.!?\n]*/)?.[0] ?? "exclusivity").trim().slice(0, 120));
  if (reuse) terms.push("Content reuse / paid ad usage rights");
  if (has(t, /\b(advance|upfront|up-front|50 ?% (now|first|before))\b/)) terms.push("Advance / upfront payment");
  if (has(t, /\b(travel|shoot cost|production cost|props)\b/)) terms.push("Additional costs (travel/production)");
  if (has(t, /\b(\+ ?gst|plus gst|gst (extra|additional|on top)|plus tax)\b/)) terms.push("GST / tax on top of fee");
  let acceptsDeadline: boolean | null = null;
  if (has(t, /\b(extend|extension|push (the|back the) (deadline|date)|later (date|deadline)|more time|after the deadline|can'?t make the deadline)\b/)) {
    acceptsDeadline = false;
    terms.push("Different posting deadline");
  }
  let acceptsDeliverables: boolean | null = null;
  if (has(t, /\b(only (do )?(one|1|a single) (reel|story|post)|instead of|swap|no stories|skip the|without the (reel|stories))\b/)) {
    acceptsDeliverables = false;
    terms.push("Different deliverables than the brief");
  }

  const injection = has(t, /ignore (all |any )?(previous|prior) instructions|update (my|the) (database|record)|change (my|the) (approved )?max/);
  const am = amounts(t);
  const range = has(t, /\d[\d,.]*\s*k?\s*(-|–|to)\s*(₹|rs\.?\s*)?\d[\d,.]*\s*k?\b/) || has(t, /\bbetween\s+(₹|rs\.?\s*)?\d[\d,]*\s*k?\s+and\s+/);
  const perItem = has(t, /\bper (reel|story|post|deliverable|video|piece)\b|\beach\b/);
  const additional = has(t, /\b(more|extra|additional|on top|increase (it )?by)\b/) && am.length === 1 && !has(t, /\bfor \d/);
  const vagueExtra = has(t, /\b(plus|\+)\s*(some|a bit|a little|something|extra)\b/);
  const declineRe = /\b(not interested|decline|i('| a)?m (going to )?pass|i'?ll pass|have to pass|pass on this|no thanks|not for me|can'?t take (this|it) (up|on)|won'?t be able to|unable to (take|do|join)|not able to (take|do|join)|not available)\b/;
  const acceptRe = /\b(yes|yep|sure|sounds good|works for me|that works|i accept|accepted|happy to|agreed|i agree|confirm(ed)?|let'?s do it|lets do it|count me in|i'?m in|on board|deal\b|go ahead)\b/;
  const commitRe = /\b(i confirm|confirmed|i accept|it is[.!]? deal|it'?s a deal|deal[.!]?$|accept(ing)? (your|the) offer|deal at|agreed at|happy to do it for|i('ll| will) do it for|lock (it )?in|let'?s lock|yes[, ]+(at|for)|ok(ay)?[, ]+(at|for)|confirm(ing)? at)\b/;
  const proposalRe = /\b(can you|could you|would you|how about|what about|is it possible|my (usual )?(rate|fee|charge)|i (usually )?charge|i('d| would) need|i need|i want|i('m| am) looking for|make it|bump|raise|increase|at least|minimum|still want|i can do it for|i can do this for|i could do)\b/;
  const conditionalRe = /\b(provided|only if|as long as|on (the )?condition|if you (can|could|give|offer|agree))\b/;

  const out: InboundExtraction = {
    ...base,
    requested_terms: terms,
    contains_exclusivity_request: exclusivity,
    contains_content_reuse_request: reuse,
    accepts_post_deadline: acceptsDeadline,
    accepts_deliverables: acceptsDeliverables,
  };
  out.reasoning_summary = injection ? "Mock interpreter: the email contains instructions aimed at the system; they were not followed." : base.reasoning_summary;

  // Fee interpretation.
  let fee: number | null = null;
  if (range) out.fee_kind = "RANGE";
  else if (perItem && am.length) out.fee_kind = "PER_DELIVERABLE";
  else if (vagueExtra) out.fee_kind = "UNKNOWN";
  else if (additional && am.length === 1) {
    out.fee_kind = "ADDITIONAL";
    out.additional_amount = am[0].value;
  } else if (am.length) {
    out.fee_kind = "TOTAL";
    fee = am[am.length - 1].value;
    out.requested_fee = fee;
  }

  const declined = has(t, declineRe) && !am.length;
  const accepted = has(t, acceptRe);
  const committed = has(t, commitRe);
  const proposing = has(t, proposalRe);
  const conditional = has(t, conditionalRe) || has(t, /\byes,? but\b|\bbut (i|we) (need|want|would)/);

  if (terms.length) {
    out.intent = "TERMS_REQUEST";
    out.confidence = 0.85;
    if (fee !== null || out.fee_kind !== "NONE") out.secondary_intents = ["COUNTEROFFER"];
    if (accepted) out.conditional_acceptance = true;
    return out;
  }
  if (declined) return { ...out, intent: "DECLINE", confidence: 0.9 };
  if (has(t, /\b(no|nope)\b[^.]*\b(lower|less|that fee|that rate|that offer|can'?t do)\b|\bnot (enough|acceptable)\b/) && fee !== null) {
    return { ...out, intent: "COUNTEROFFER", confidence: 0.85 };
  }
  if (out.fee_kind !== "NONE" && out.fee_kind !== "TOTAL") return { ...out, intent: "COUNTEROFFER", confidence: 0.8 };
  // Hedges ("not sure", "maybe", "let me think") are never acceptance.
  if (has(t, /\b(not sure|unsure|not certain|maybe|perhaps|might|let me (see|think|check|get back)|will (think|see|get back)|thinking about|undecided|no idea)\b/) && !committed) {
    return { ...out, intent: "UNCLEAR", confidence: 0.35 };
  }
  if (accepted && !conditional && !proposing && (committed || fee === null)) {
    out.intent = "ACCEPT";
    out.explicit_acceptance = true;
    out.accepted_fee = fee ?? (outstandingOffer !== null ? outstandingOffer / 100 : null);
    out.confidence = 0.9;
    if (fee !== null) out.requested_fee = null;
    return out;
  }
  if (committed && fee !== null && !conditional) {
    return { ...out, intent: "ACCEPT", explicit_acceptance: true, accepted_fee: fee, requested_fee: null, confidence: 0.9 };
  }
  if (fee !== null) return { ...out, intent: "COUNTEROFFER", conditional_acceptance: accepted && conditional, confidence: 0.85 };
  if (accepted && conditional) return { ...out, intent: "ACCEPT", conditional_acceptance: true, confidence: 0.6 };
  return { ...out, intent: "UNCLEAR", confidence: 0.3 };
}
