import { z } from "zod";

/**
 * Environment configuration. Validated once per process. Secrets stay server-side:
 * only NEXT_PUBLIC_* values are ever sent to the browser.
 */
const EnvSchema = z.object({
  APP_MODE: z.enum(["test", "live"]).default("test"),
  APP_BASE_URL: z.string().url().default("http://localhost:3400"),
  DATABASE_URL: z.string().optional(),
  PGLITE_DIR: z.string().default(".data/pglite"),
  PGLITE_MEMORY: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_URL: z.string().optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().optional(),
  GEMINI_FALLBACK_MODEL: z.string().optional(),
  AI_PROVIDER: z.enum(["gemini", "mock", "auto"]).default("auto"),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().optional(),
  RESEND_INBOUND_DOMAIN: z.string().optional(),
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  EMAIL_ALLOWLIST: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  SESSION_SECRET: z.string().optional(),
  DEFAULT_MANAGER_EMAIL: z.string().default("manager@glowleaf.test"),
  MANAGER_ALLOWLIST: z.string().optional(),
  REMINDER_INTERVAL_MINUTES: z.coerce.number().int().positive().default(60),
  RESOLUTION_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(120),
  ENABLE_TEST_TOOLS: z.string().optional(),
  // Live mode: allow the manager to upload a creator-replies workbook (replies run through the real pipeline).
  ENABLE_REPLY_UPLOAD: z.string().optional(),
  OPEN_ACCESS: z.string().optional(),
  EMAIL_PROVIDER: z.enum(["auto", "gmail", "resend"]).default("auto"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GMAIL_ADDRESS: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

function blankToUndefined(src: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(src)) out[k] = v === "" ? undefined : v;
  return out;
}

export function env(): Env {
  if (cached && process.env.NODE_ENV !== "test" && !process.env.VITEST) return cached;
  const parsed = EnvSchema.safeParse(blankToUndefined(process.env));
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  cached = parsed.data;
  return cached;
}

export const isTestMode = () => env().APP_MODE === "test";

export function geminiModel(): string {
  return env().GEMINI_MODEL || "gemini-3.6-flash";
}

/** Used automatically when the primary model is overloaded (503/429) or unavailable. */
export function geminiFallbackModel(): string {
  return env().GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";
}

export function aiProvider(): "gemini" | "mock" {
  const e = env();
  if (e.AI_PROVIDER === "mock") return "mock";
  if (e.AI_PROVIDER === "gemini") return "gemini";
  return e.GEMINI_API_KEY ? "gemini" : "mock";
}

/** Which real email channel is configured: Gmail (OAuth, sends as the connected Google account) or Resend. */
export function emailChannel(): "gmail" | "resend" {
  const e = env();
  if (e.EMAIL_PROVIDER === "gmail" || e.EMAIL_PROVIDER === "resend") return e.EMAIL_PROVIDER;
  return e.GOOGLE_CLIENT_ID && e.GMAIL_ADDRESS ? "gmail" : "resend";
}

export function gmailConfigured(): boolean {
  const e = env();
  return !!(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET && e.GMAIL_ADDRESS);
}

/** Live email requires live mode AND a fully configured channel. Test mode never sends real email. */
export function liveEmailEnabled(): boolean {
  const e = env();
  if (e.APP_MODE !== "live") return false;
  if (emailChannel() === "gmail") return gmailConfigured();
  return !!e.RESEND_API_KEY && !!e.RESEND_FROM_EMAIL && !!e.RESEND_INBOUND_DOMAIN;
}

export function testToolsEnabled(): boolean {
  const e = env();
  if (e.APP_MODE === "test") return true;
  return e.ENABLE_TEST_TOOLS === "true";
}

/** Creator-replies upload (Escalations / Overview). Always on in test mode; opt-in for live. */
export function replyUploadEnabled(): boolean {
  return testToolsEnabled() || env().ENABLE_REPLY_UPLOAD === "true";
}

/**
 * No sign-in (OPEN_ACCESS=true): every visitor acts as the workspace manager. The owner asked for
 * this in live mode too; anyone with the link can then upload rosters and send email.
 */
export function openAccess(): boolean {
  return env().OPEN_ACCESS === "true";
}

/** Who an open-access visitor acts as: the connected Gmail sender in live mode, else the demo manager. */
export function openAccessIdentity(): { email: string; name: string } {
  const e = env();
  if (e.APP_MODE === "live" && e.GMAIL_ADDRESS) return { email: e.GMAIL_ADDRESS.toLowerCase(), name: "Manager" };
  return { email: e.DEFAULT_MANAGER_EMAIL.toLowerCase(), name: "Demo Manager" };
}

const gmailParts = () => {
  const a = (env().GMAIL_ADDRESS || "").trim().toLowerCase();
  const [local, domain] = a.split("@");
  return local && domain ? { local, domain, address: a } : null;
};

/** Domain that receives replies. Gmail mode: the Gmail address's domain (plus-addressing). */
export function inboundDomain(): string {
  const g = emailChannel() === "gmail" ? gmailParts() : null;
  if (g) return g.domain;
  return env().RESEND_INBOUND_DOMAIN || "inbound.glowleaf.test";
}

/** Local part used before "+token" in reply addresses: "reply" (Resend) or the Gmail user name. */
export function replyLocalPart(): string {
  const g = emailChannel() === "gmail" ? gmailParts() : null;
  return g ? g.local : "reply";
}

export function fromAddress(): string {
  const g = emailChannel() === "gmail" ? gmailParts() : null;
  if (g) return `Glowleaf Creator Partnerships <${g.address}>`;
  return env().RESEND_FROM_EMAIL || "Glowleaf Creator Team <creators@glowleaf.test>";
}

export function emailAllowlist(): string[] {
  return (env().EMAIL_ALLOWLIST || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

/** Which integrations are configured. Never returns secret values. */
export function integrationHealth() {
  const e = env();
  return {
    mode: e.APP_MODE,
    database: e.DATABASE_URL ? "supabase-postgres" : "local-pglite",
    supabaseAuth: !!(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    supabaseServiceRole: !!e.SUPABASE_SERVICE_ROLE_KEY,
    gemini: !!e.GEMINI_API_KEY,
    geminiModel: geminiModel(),
    geminiFallbackModel: geminiFallbackModel(),
    aiProvider: aiProvider(),
    resendApiKey: !!e.RESEND_API_KEY,
    resendFrom: !!e.RESEND_FROM_EMAIL,
    resendInboundDomain: e.RESEND_INBOUND_DOMAIN || null,
    resendWebhookSecret: !!e.RESEND_WEBHOOK_SECRET,
    liveEmail: liveEmailEnabled(),
    emailChannel: emailChannel(),
    gmailConfigured: gmailConfigured(),
    gmailAddress: e.GMAIL_ADDRESS || null,
    emailAllowlistCount: emailAllowlist().length,
    cronSecret: !!e.CRON_SECRET,
    sessionSecret: !!e.SESSION_SECRET,
    openAccess: openAccess(),
    appBaseUrl: e.APP_BASE_URL,
  };
}
