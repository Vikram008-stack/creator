import { Leaf } from "lucide-react";
import { redirect } from "next/navigation";
import { env, openAccess } from "@/lib/env";
import { getSession } from "@/lib/auth/session";
import { demoSignIn } from "./actions";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (openAccess() || (await getSession())) redirect("/dashboard");
  const { error } = await searchParams;
  const e = env();
  const supabaseReady = !!(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const googleReady = !!(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);
  const testMode = e.APP_MODE === "test";
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="brand" style={{ color: "#350043", margin: "0 0 18px" }}>
          <span className="brand-mark">
            <Leaf size={26} />
          </span>
          glowleaf<span className="heading-period">.</span>
        </div>
        <div className="eyebrow">
          <span />
          Creator Deal Dashboard
        </div>
        <h1>Manager sign in</h1>
        <p className="muted tiny" style={{ margin: "6px 0 18px" }}>
          Only authorised Glowleaf managers can upload rosters, see creator data and send emails.
        </p>
        {error ? (
          <div className="notice bad" role="alert">
            {error}
          </div>
        ) : null}
        {googleReady ? (
          <a className="button primary full-width" href="/api/auth/google/start?purpose=login" style={{ marginBottom: 12 }}>
            Sign in with Google
          </a>
        ) : null}
        {testMode ? (
          <>
            <div className="notice warn">
              <b>TEST MODE.</b> No real emails are sent. Creator replies are simulated through the real processing pipeline.
            </div>
            <form action={demoSignIn}>
              <button className="button secondary full-width" type="submit">
                Continue as demo manager ({e.DEFAULT_MANAGER_EMAIL})
              </button>
            </form>
          </>
        ) : null}
        {supabaseReady ? (
          <>
            <p className="tiny muted" style={{ margin: "16px 0 8px" }}>
              Or sign in with email and password:
            </p>
            <LoginForm disabled={false} />
          </>
        ) : null}
        {!testMode && !googleReady && !supabaseReady ? <div className="notice bad">Live mode needs Google sign-in or Supabase Auth configured. See SETUP_GUIDE.md.</div> : null}
      </div>
    </div>
  );
}
