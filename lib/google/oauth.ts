import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/**
 * Google OAuth 2.0 (authorization-code flow, server side). Used for two things:
 *  - "login": manager sign-in with Google (openid email profile)
 *  - "connect": authorise Gmail sending + reading replies for GMAIL_ADDRESS (offline refresh token)
 * Endpoints per Google's OAuth 2.0 for web server apps.
 */
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly"];
const BASE_SCOPES = ["openid", "email", "profile"];

function secret(): string {
  const s = env().SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (env().APP_MODE === "test") return "glowleaf-local-test-mode-session-secret-not-for-live";
  throw new Error("SESSION_SECRET (32+ characters) is required");
}

export function redirectUri(): string {
  return `${env().APP_BASE_URL.replace(/\/$/, "")}/api/auth/google/callback`;
}

export type Purpose = "login" | "connect";

/** Signed, short-lived state value (CSRF protection for the OAuth round trip). */
export function makeState(purpose: Purpose): string {
  const body = Buffer.from(JSON.stringify({ p: purpose, n: randomBytes(12).toString("hex"), t: Date.now() })).toString("base64url");
  const sig = createHmac("sha256", secret()).update(`oauth:${body}`).digest("base64url");
  return `${body}.${sig}`;
}

export function readState(state: string | null): { purpose: Purpose; nonce: string } | null {
  if (!state) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(createHmac("sha256", secret()).update(`oauth:${body}`).digest("base64url"));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as { p: Purpose; n: string; t: number };
    if (Date.now() - s.t > 15 * 60_000) return null;
    return { purpose: s.p, nonce: s.n };
  } catch {
    return null;
  }
}

export function authUrl(purpose: Purpose, state: string): string {
  const e = env();
  const p = new URLSearchParams({
    client_id: e.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: [...BASE_SCOPES, ...(purpose === "connect" ? GMAIL_SCOPES : [])].join(" "),
    state,
    include_granted_scopes: "true",
  });
  if (purpose === "connect") {
    p.set("access_type", "offline");
    p.set("prompt", "consent");
    if (e.GMAIL_ADDRESS) p.set("login_hint", e.GMAIL_ADDRESS);
  } else {
    p.set("prompt", "select_account");
  }
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const e = env();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: e.GOOGLE_CLIENT_ID ?? "", client_secret: e.GOOGLE_CLIENT_SECRET ?? "", ...body }),
  });
  const j = (await res.json().catch(() => ({}))) as TokenResponse & { error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google token error: ${j.error ?? res.status} ${j.error_description ?? ""}`.trim());
  return j;
}

export const exchangeCode = (code: string) => tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
export const refreshAccess = (refreshToken: string) => tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });

export async function userInfo(accessToken: string): Promise<{ email: string; name: string; verified: boolean }> {
  const res = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${accessToken}` } });
  const j = (await res.json().catch(() => ({}))) as { email?: string; name?: string; email_verified?: boolean };
  if (!res.ok || !j.email) throw new Error("Could not read the Google account email");
  return { email: j.email.toLowerCase(), name: j.name ?? j.email, verified: !!j.email_verified };
}

// ── Token encryption at rest (AES-256-GCM, key derived from SESSION_SECRET) ──
const key = () => createHash("sha256").update(`google-tokens:${secret()}`).digest();

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}

export function unseal(sealed: string): string {
  const [iv, tag, enc] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
