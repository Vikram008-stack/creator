import { z } from "zod";

export const INTENTS = [
  "ACCEPT",
  "COUNTEROFFER",
  "DECLINE",
  "UNCLEAR",
  "TERMS_REQUEST",
  "OPT_OUT",
  "DELIVERABLE_SUBMISSION",
  "AUTO_REPLY",
  "OTHER",
] as const;
export type Intent = (typeof INTENTS)[number];

const money = z.number().nonnegative().max(100_000_000).nullable();

/**
 * Structured interpretation of ONE inbound creator email. Gemini fills this; Zod validates it.
 * It carries facts only. It never carries a decision: the rule engine decides.
 */
export const InboundExtractionSchema = z.object({
  intent: z.enum(INTENTS),
  secondary_intents: z.array(z.enum(INTENTS)).default([]),
  requested_fee: money.default(null),
  accepted_fee: money.default(null),
  currency: z.string().default("INR"),
  /** TOTAL = a full fee; ADDITIONAL = "two thousand more"; PER_DELIVERABLE; RANGE; UNKNOWN */
  fee_kind: z.enum(["TOTAL", "ADDITIONAL", "PER_DELIVERABLE", "RANGE", "UNKNOWN", "NONE"]).default("NONE"),
  additional_amount: money.default(null),
  explicit_acceptance: z.boolean().default(false),
  conditional_acceptance: z.boolean().default(false),
  accepts_deliverables: z.boolean().nullable().default(null),
  accepts_post_deadline: z.boolean().nullable().default(null),
  requested_terms: z.array(z.string().max(300)).max(20).default([]),
  contains_exclusivity_request: z.boolean().default(false),
  contains_content_reuse_request: z.boolean().default(false),
  contains_opt_out: z.boolean().default(false),
  deliverable_evidence_urls: z.array(z.string().max(2000)).max(30).default([]),
  submitted_items: z
    .array(z.object({ type: z.string().max(60), quantity: z.number().int().min(0).max(50), urls: z.array(z.string().max(2000)).max(30).default([]) }))
    .max(20)
    .default([]),
  evidence_quotes: z.array(z.string().max(500)).max(10).default([]),
  confidence: z.number().min(0).max(1).default(0),
  reasoning_summary: z.string().max(1000).default(""),
});
export type InboundExtraction = z.infer<typeof InboundExtractionSchema>;

export const GeneratedEmailSchema = z.object({
  subject: z.string().min(1).max(200),
  body_text: z.string().min(1).max(8000),
  body_html: z.string().max(20000).optional().default(""),
});
export type GeneratedEmail = z.infer<typeof GeneratedEmailSchema>;

const DROP = new Set(["$schema", "maxLength", "minLength", "maxItems", "minItems", "maximum", "minimum", "exclusiveMaximum", "exclusiveMinimum", "default", "additionalProperties", "pattern"]);

/** Lean JSON Schema for Gemini constrained decoding (length/range limits are enforced by Zod afterwards). */
function lean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(lean);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (!DROP.has(k)) out[k] = lean(v);
  return out;
}

export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  return lean(z.toJSONSchema(schema, { io: "input" })) as Record<string, unknown>;
}

/** Trim over-long model output to the schema's limits before strict validation. */
export function clampExtraction(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const r = { ...(raw as Record<string, unknown>) };
  const strs = (v: unknown, n: number, len: number) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, n).map((x: string) => x.slice(0, len)) : v);
  r.requested_terms = strs(r.requested_terms, 20, 300);
  r.evidence_quotes = strs(r.evidence_quotes, 10, 500);
  r.deliverable_evidence_urls = strs(r.deliverable_evidence_urls, 30, 2000);
  if (typeof r.reasoning_summary === "string") r.reasoning_summary = r.reasoning_summary.slice(0, 1000);
  if (Array.isArray(r.secondary_intents)) r.secondary_intents = r.secondary_intents.filter((i) => (INTENTS as readonly string[]).includes(i as string));
  if (Array.isArray(r.submitted_items)) r.submitted_items = r.submitted_items.slice(0, 20);
  if (typeof r.confidence === "number") r.confidence = Math.min(1, Math.max(0, r.confidence));
  return r;
}

export function emptyExtraction(partial: Partial<InboundExtraction> = {}): InboundExtraction {
  return InboundExtractionSchema.parse({ intent: "UNCLEAR", ...partial });
}
