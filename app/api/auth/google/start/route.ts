import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { authUrl, makeState, type Purpose } from "@/lib/google/oauth";

export const dynamic = "force-dynamic";

/** Starts Google OAuth: ?purpose=login (sign in) or ?purpose=connect (authorise Gmail sending + replies). */
export async function GET(req: Request) {
  if (!env().GOOGLE_CLIENT_ID || !env().GOOGLE_CLIENT_SECRET) return NextResponse.json({ error: "Google OAuth is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)" }, { status: 503 });
  const purpose: Purpose = new URL(req.url).searchParams.get("purpose") === "connect" ? "connect" : "login";
  const state = makeState(purpose);
  const res = NextResponse.redirect(authUrl(purpose, state));
  res.cookies.set("gl_oauth_state", state, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && !process.env.ALLOW_INSECURE_COOKIE, path: "/", maxAge: 900 });
  return res;
}
