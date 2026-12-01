import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { env } from "@/lib/env";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/audit";
import { GMAIL_SCOPES, exchangeCode, readState, userInfo } from "@/lib/google/oauth";
import { saveTokens } from "@/lib/google/gmail";
import { isAllowedManager, setSessionCookie } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

const back = (req: Request, path: string) => NextResponse.redirect(new URL(path, env().APP_BASE_URL || req.url));
const fail = (req: Request, msg: string) => back(req, `/login?error=${encodeURIComponent(msg)}`);

/**
 * Google OAuth callback. Verifies state, identifies the Google account, signs the manager in, and
 * (purpose=connect) stores Gmail tokens — only for GMAIL_ADDRESS, the account emails are sent from.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const jar = await cookies();
  const cookieState = jar.get("gl_oauth_state")?.value;
  jar.delete("gl_oauth_state");
  const state = url.searchParams.get("state");
  const parsed = readState(state);
  if (!parsed || !cookieState || cookieState !== state) return fail(req, "Sign-in expired or was tampered with. Please try again.");
  if (url.searchParams.get("error")) return fail(req, `Google sign-in was cancelled (${url.searchParams.get("error")}).`);
  const code = url.searchParams.get("code");
  if (!code) return fail(req, "Google did not return an authorisation code.");

  let tokens, who;
  try {
    tokens = await exchangeCode(code);
    who = await userInfo(tokens.access_token);
  } catch (e) {
    return fail(req, (e as Error).message);
  }
  if (!who.verified) return fail(req, "That Google account's email is not verified.");

  const e = env();
  const gmail = (e.GMAIL_ADDRESS || "").toLowerCase();
  const db = await getDb();
  const profile = (await db.query<{ role: string; name: string }>("select role, name from profiles where lower(email) = $1", [who.email])).rows[0];
  const allowed = who.email === gmail || isAllowedManager(who.email) || !!profile;
  if (!allowed) return fail(req, `${who.email} is not an authorised Glowleaf manager.`);

  if (parsed.purpose === "connect") {
    if (who.email !== gmail) return fail(req, `Connect Gmail with ${gmail || "the GMAIL_ADDRESS account"} — you signed in as ${who.email}.`);
    const granted = (tokens.scope ?? "").split(" ");
    const missing = GMAIL_SCOPES.filter((s) => !granted.includes(s));
    if (missing.length) return back(req, `/settings?gmail=${encodeURIComponent("Missing permission: tick both Gmail boxes on Google's consent screen and try again.")}`);
    try {
      await saveTokens(db, who.email, tokens, who.email);
    } catch (err) {
      return back(req, `/settings?gmail=${encodeURIComponent((err as Error).message)}`);
    }
    await audit(db, { actorType: "MANAGER", actor: who.email, action: "GMAIL_CONNECTED", newValue: { email: who.email, scopes: granted.filter((s) => s.includes("gmail")) } });
  }

  await db.query("insert into profiles (email, name, role) values ($1, $2, $3) on conflict ((lower(email))) do nothing", [who.email, who.name, who.email === gmail ? "admin" : "manager"]);
  const role = (profile?.role as "manager" | "admin") ?? (who.email === gmail ? "admin" : "manager");
  await audit(db, { actorType: "MANAGER", actor: who.email, action: "SIGNED_IN", reason: "google" });
  await setSessionCookie({ email: who.email, name: profile?.name || who.name, role, via: "google" });
  return back(req, parsed.purpose === "connect" ? "/settings?gmail=connected" : "/dashboard");
}
