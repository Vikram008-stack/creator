"use server";
import { redirect } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { clearSessionCookie, isAllowedManager, setSessionCookie } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/audit";

export async function demoSignIn(): Promise<void> {
  if (env().APP_MODE !== "test") throw new Error("Demo sign-in is only available in test mode");
  const email = env().DEFAULT_MANAGER_EMAIL.toLowerCase();
  const db = await getDb();
  await db.query("insert into profiles (email, name, role) values ($1, 'Demo Manager', 'admin') on conflict ((lower(email))) do nothing", [email]);
  await audit(db, { actorType: "MANAGER", actor: email, action: "SIGNED_IN", reason: "test-mode demo manager" });
  await setSessionCookie({ email, name: "Demo Manager", role: "admin", via: "demo" });
  redirect("/dashboard");
}

export async function passwordSignIn(_: unknown, form: FormData): Promise<{ error: string } | void> {
  const e = env();
  if (!e.NEXT_PUBLIC_SUPABASE_URL || !e.NEXT_PUBLIC_SUPABASE_ANON_KEY) return { error: "Supabase Auth is not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY)." };
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password." };
  const supabase = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user?.email) return { error: "Sign-in failed. Check your email and password." };
  const db = await getDb();
  const profile = (await db.query<{ role: string; name: string }>("select role, name from profiles where lower(email) = $1", [email])).rows[0];
  if (!profile && !isAllowedManager(email)) return { error: "This account is not an authorised Glowleaf manager." };
  await db.query(
    "insert into profiles (auth_user_id, email, name, role) values ($1, $2, $3, 'manager') on conflict ((lower(email))) do update set auth_user_id = excluded.auth_user_id",
    [data.user.id, email, (data.user.user_metadata?.name as string) ?? email.split("@")[0]],
  );
  const role = (profile?.role as "manager" | "admin") ?? "manager";
  await audit(db, { actorType: "MANAGER", actor: email, action: "SIGNED_IN", reason: "supabase password" });
  await setSessionCookie({ email, name: profile?.name || email.split("@")[0], role, via: "supabase" });
  redirect("/dashboard");
}

export async function signOut(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}
