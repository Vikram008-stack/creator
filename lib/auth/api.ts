import "server-only";
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { getSession, type Session } from "./session";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function requireApiSession(): Promise<Session> {
  const s = await getSession();
  if (!s) throw new HttpError(401, "Sign in required");
  return s;
}

/** Cron / scheduler endpoints: Authorization: Bearer <CRON_SECRET>. */
export function requireCron(req: Request): void {
  const secret = env().CRON_SECRET;
  if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
  const got = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(got), b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(401, "Invalid cron secret");
}

/** Same-origin check for state-changing browser requests (CSRF defence in depth). */
export function requireSameOrigin(req: Request): void {
  const origin = req.headers.get("origin");
  if (!origin) return;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    if (new URL(origin).host !== host) throw new HttpError(403, "Cross-origin request blocked");
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(403, "Bad origin");
  }
}

export function jsonError(e: unknown): NextResponse {
  if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
  const msg = (e as Error)?.message ?? "Internal error";
  console.error(JSON.stringify({ level: "error", event: "api_error", error: msg }));
  return NextResponse.json({ error: msg.startsWith("BUDGET_VIOLATION") || msg.includes("Invalid invitation transition") ? msg : "Something went wrong. Check the activity log." }, { status: 500 });
}

/** Tiny in-memory token bucket per key (per server instance). */
const buckets = new Map<string, { tokens: number; at: number }>();
export function rateLimit(key: string, perMinute: number): void {
  const now = Date.now();
  const b = buckets.get(key) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60000) * perMinute);
  b.at = now;
  if (b.tokens < 1) throw new HttpError(429, "Too many requests, slow down");
  b.tokens -= 1;
  buckets.set(key, b);
}

export function clientKey(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
}
