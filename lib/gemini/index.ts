import "server-only";
import { ApiError, GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { aiProvider, env, geminiFallbackModel, geminiModel } from "@/lib/env";
import type { Paise } from "@/lib/money";
import { renderCreatorEmail, type CreatorEmailKind, type CreatorFacts, type RenderedEmail } from "@/lib/email/templates";
import { guardProse } from "@/lib/email/guard";
import { parseDeliverables, canonicalType, type DeliverableItem } from "@/lib/rules/deliverables";
import { clampExtraction, GeneratedEmailSchema, InboundExtractionSchema, jsonSchemaFor, type InboundExtraction } from "./schemas";
import { DELIVERABLES_SYSTEM, INTERPRET_SYSTEM, WRITE_SYSTEM, interpretPrompt, writePrompt } from "./prompts";
import { mockInterpret } from "./mock";

export interface InterpretInput {
  inviteId: string;
  campaign: string;
  deliverables: string;
  outstandingOffer: Paise | null;
  lastOutbound: string | null;
  email: string;
}

export class AiFailure extends Error {
  /** transient = rate limit / overload / timeout: worth retrying later rather than escalating now. */
  constructor(message: string, public attempts: number, public transient = false) {
    super(message);
  }
}

const MAX_ATTEMPTS = 3;
const extractionJsonSchema = jsonSchemaFor(InboundExtractionSchema);
const generatedJsonSchema = jsonSchemaFor(GeneratedEmailSchema);

/** Test hook: force the next N model responses to be malformed (exercises retry/escalation paths). */
export const aiTestControl = { malformedResponses: 0, transientFailures: 0, writerInjectAmount: null as number | null };

/** After the primary model reports overload, skip it for 5 minutes (saves a failed round-trip per call). */
let primaryCooldownUntil = 0;

/** Model actually used by the last successful call (primary, or the fallback when overloaded). */
export const lastModelUsed = { name: "" };

/**
 * One JSON call. SDK-level retries are disabled (they can wait minutes); a 25 s timeout applies and
 * an overloaded/rate-limited primary model falls back to GEMINI_FALLBACK_MODEL.
 */
async function callJson(system: string, prompt: string, schema: Record<string, unknown>, temperature: number): Promise<unknown> {
  const ai = new GoogleGenAI({ apiKey: env().GEMINI_API_KEY!, httpOptions: { timeout: 25_000, retryOptions: { attempts: 1 } } });
  const primary = geminiModel();
  const skipPrimary = primaryCooldownUntil > Date.now();
  const models = [...new Set([skipPrimary ? "" : primary, geminiFallbackModel()].filter(Boolean))];
  let last: unknown;
  for (const model of models) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: schema, temperature },
      });
      lastModelUsed.name = model;
      return JSON.parse(res.text ?? "");
    } catch (e) {
      last = e;
      const status = e instanceof ApiError ? e.status : 0;
      // Only capacity/availability problems move on to the fallback model.
      if (!(status === 429 || status === 503 || status === 500 || status === 404 || status === 0)) throw e;
      if (model === primary && (status === 503 || status === 404)) primaryCooldownUntil = Date.now() + 5 * 60_000;
    }
  }
  throw last;
}

async function withRetries<T>(label: string, fn: () => Promise<unknown>, parse: (raw: unknown) => T): Promise<{ value: T; attempts: number }> {
  let last: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      if (aiTestControl.transientFailures > 0) {
        aiTestControl.transientFailures -= 1;
        throw new Error("Simulated Gemini overload: request timeout (503)");
      }
      if (aiTestControl.malformedResponses > 0) {
        aiTestControl.malformedResponses -= 1;
        throw new SyntaxError("Malformed model JSON (simulated)");
      }
      const raw = await fn();
      return { value: parse(raw), attempts: attempt };
    } catch (e) {
      last = e;
      const status = e instanceof ApiError ? e.status : 0;
      const retryable = e instanceof SyntaxError || e instanceof z.ZodError || status === 429 || status >= 500 || status === 0;
      if (!retryable || attempt === MAX_ATTEMPTS) break;
      if (aiProvider() === "gemini") await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  const status = last instanceof ApiError ? last.status : 0;
  const transient = status === 429 || status >= 500 || /timeout|timed out|deadline|fetch failed|ECONN/i.test((last as Error)?.message ?? "");
  throw new AiFailure(`${label} failed: ${(last as Error)?.message ?? String(last)}`.slice(0, 500), MAX_ATTEMPTS, transient);
}

/** A. Interpret an inbound creator email into validated structured facts. Never decides. */
export async function interpretEmail(input: InterpretInput): Promise<{ extraction: InboundExtraction; provider: string; attempts: number }> {
  const provider = aiProvider();
  const { value, attempts } = await withRetries(
    "Email interpretation",
    () => (provider === "gemini" ? callJson(INTERPRET_SYSTEM, interpretPrompt(input), extractionJsonSchema, 0) : Promise.resolve(mockInterpret(input.email, input.outstandingOffer))),
    (raw) => InboundExtractionSchema.parse(clampExtraction(raw)),
  );
  return { extraction: value, provider: provider === "gemini" ? `gemini:${lastModelUsed.name || geminiModel()}` : "mock", attempts };
}

/**
 * B. Write a creator email for an already-approved action. Gemini writes prose only; the guard
 * blocks unauthorised amounts/promises; one retry, then the deterministic template is used.
 */
export async function writeCreatorEmail(kind: CreatorEmailKind, facts: CreatorFacts): Promise<RenderedEmail & { generatedBy: string; guardProblems: string[] }> {
  // AI_WRITE_EMAILS=false keeps Gemini for reading replies only (saves quota; templates are always safe).
  const provider = process.env.AI_WRITE_EMAILS === "false" ? "mock" : aiProvider();
  const problems: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let prose: string | null = null;
    try {
      if (provider === "gemini") {
        const { value } = await withRetries("Email writing", () => callJson(WRITE_SYSTEM, writePrompt(kind, facts), generatedJsonSchema, 0.4), (raw) => GeneratedEmailSchema.parse(raw));
        prose = value.body_text;
      } else if (aiTestControl.writerInjectAmount !== null) {
        // Test hook (T39): simulate a model that slips in an unauthorised amount.
        prose = `Hi ${facts.creatorName}, we can pay you ₹${aiTestControl.writerInjectAmount.toLocaleString("en-IN")} plus a bonus for this campaign.`;
      } else {
        prose = null; // mock writer = deterministic template
      }
    } catch (e) {
      problems.push((e as Error).message);
      break;
    }
    if (prose === null) break;
    const g = guardProse(kind, facts, prose);
    if (g.ok) return { ...renderCreatorEmail(kind, facts, prose), generatedBy: provider === "gemini" ? `gemini:${lastModelUsed.name || geminiModel()}` : "mock", guardProblems: [] };
    problems.push(...g.problems.map((p) => `attempt ${attempt}: ${p}`));
  }
  return { ...renderCreatorEmail(kind, facts), generatedBy: problems.length ? "TEMPLATE_FALLBACK" : "TEMPLATE", guardProblems: problems };
}

/** Deliverables: deterministic parser first; Gemini only for briefs written in natural language. */
export async function planDeliverables(brief: string): Promise<{ items: DeliverableItem[]; exact: boolean; source: string }> {
  const det = parseDeliverables(brief);
  if (det.exact || aiProvider() !== "gemini") return { ...det, source: "parser" };
  try {
    const schema = z.object({ items: z.array(z.object({ type: z.string(), quantity: z.number().int().positive().max(50) })).max(10), exact: z.boolean() });
    const { value } = await withRetries("Deliverable extraction", () => callJson(DELIVERABLES_SYSTEM, brief, jsonSchemaFor(schema), 0), (raw) => schema.parse(raw));
    const items: DeliverableItem[] = [];
    for (const it of value.items) {
      const c = canonicalType(it.type);
      if (!c) return { ...det, source: "parser" };
      items.push({ ...c, quantity: it.quantity });
    }
    if (!value.exact || !items.length) return { ...det, source: "parser" };
    return { items, exact: true, source: `gemini:${lastModelUsed.name || geminiModel()}` };
  } catch {
    return { ...det, source: "parser" };
  }
}
