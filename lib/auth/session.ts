import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env, openAccess, openAccessIdentity } from "@/lib/env";

/**
 * Manager sessions: a signed (HMAC-SHA256), HTTP-only cookie. Identity comes from Supabase Auth
 * in live mode, or from the built-in demo manager in TEST MODE only.
 */
export interface Session {
  email: string;
  name: string;
  role: "manager" | "admin";
  via: "supabase" | "demo" | "google";
  exp: number;
}

const COOKIE = "gl_session";
const TTL_SECONDS = 8 * 3600;

function secret(): string {
  const s = env().SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (env().APP_MODE === "test") return "glowleaf-local-test-mode-session-secret-not-for-live";
  throw new Error("SESSION_SECRET (32+ characters) is required in live mode");
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function encodeSession(s: Omit<Session, "exp">): string {
  const body = Buffer.from(JSON.stringify({ ...s, exp: Math.floor(Date.now() / 1000) + TTL_SECONDS })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function decodeSession(token: string | undefined): Session | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
    if (!s.email || s.exp < Math.floor(Date.now() / 1000)) return null;
    if (s.via === "demo" && env().APP_MODE !== "test") return null; // demo sessions never work in live mode
    return s;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  if (openAccess()) {
    const who = openAccessIdentity();
    return { email: who.email, name: who.name, role: "admin", via: "demo", exp: Math.floor(Date.now() / 1000) + 3600 };
  }
  const jar = await cookies();
  return decodeSession(jar.get(COOKIE)?.value);
}

export async function requirePageSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export async function setSessionCookie(s: Omit<Session, "exp">): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, encodeSession(s), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && !process.env.ALLOW_INSECURE_COOKIE, path: "/", maxAge: TTL_SECONDS });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE);
}

/** Who may sign in as a manager in live mode. */
export function isAllowedManager(email: string): boolean {
  const list = (env().MANAGER_ALLOWLIST || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length === 0 ? false : list.includes(email.toLowerCase());
}

export interface Scope {
  email: string;
  admin: boolean;
}
export const scopeOf = (s: Session): Scope => ({ email: s.email.toLowerCase(), admin: s.role === "admin" });
