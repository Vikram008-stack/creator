import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { getSettings } from "@/lib/settings";
import { integrationHealth } from "@/lib/env";
import { KV, PageHeading, Panel } from "@/components/ui/bits";
import { TimingForm } from "@/components/ui/actions";
import { GmailCard } from "@/components/settings/GmailCard";
import { ApprovalToggle } from "@/components/settings/ApprovalToggle";
import { SharedEmailToggle } from "@/components/settings/SharedEmailToggle";
import { allowSharedCreatorEmails } from "@/lib/settings";
import { ResetData } from "@/components/settings/ResetData";
import { connectedAccount } from "@/lib/google/gmail";

export const dynamic = "force-dynamic";

const yes = (b: boolean) => (b ? <span className="chip ok">Configured</span> : <span className="chip bad">Missing</span>);

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ gmail?: string }> }) {
  const { gmail: gmailFlash } = await searchParams;
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const settings = await getSettings(db);
  const sharedEmails = await allowSharedCreatorEmails(db);
  const h = integrationHealth();
  const gmailAcct = h.emailChannel === "gmail" ? await connectedAccount(db).catch(() => null) : null;
  return (
    <>
      <PageHeading eyebrow="Settings" title="Workspace settings" subtitle="Timing, mode and integration health. Secrets are never shown here." />
      <div className="grid-2">
        <Panel title="Manager profile">
          <div className="kv-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <KV label="Name">{s.name}</KV>
            <KV label="Email">{s.email}</KV>
            <KV label="Role">{s.role}</KV>
            <KV label="Signed in via">{s.via === "demo" ? "Test-mode demo manager" : "Supabase Auth"}</KV>
          </div>
        </Panel>
        <Panel title="Outreach timing" subtitle={scope.admin ? "Admins can change these; existing uploads keep their schedule" : "Read only"}>
          <div className="panel-body"><TimingForm reminder={settings.reminderIntervalMinutes} resolution={settings.resolutionTimeoutMinutes} canEdit={scope.admin} /></div>
        </Panel>
        <Panel title="Mode">
          <div className="panel-body">
            <span className={`mode-pill ${h.mode === "test" ? "mode-test" : "mode-live"}`}>{h.mode === "test" ? "TEST MODE" : "LIVE MODE"}</span>
            <p className="field-hint">{h.mode === "test" ? "Creator emails use the mock provider and never leave the system. Switch with APP_MODE=live in the deployment environment once Resend, Supabase and the allow-list are configured." : `Live: emails are sent through ${h.emailChannel === "gmail" ? "Gmail" : "Resend"}, restricted to EMAIL_ALLOWLIST (use * to allow all).`}</p>
            {h.mode === "test" && settings.clockOffsetMinutes ? <div className="notice warn">Test clock is {settings.clockOffsetMinutes} minutes ahead of real time.</div> : null}
          </div>
        </Panel>
        <Panel title="Creator emails" subtitle="Testing with one inbox">
          <SharedEmailToggle on={sharedEmails} canEdit={scope.admin} />
        </Panel>
        <Panel title="Manager approval" subtitle="Hold decisions until the manager approves them">
          <ApprovalToggle on={settings.approvalRequired} canEdit={scope.admin} />
        </Panel>
        <Panel title="Email sending — Gmail (OAuth)" subtitle="Creator emails go out from your own Gmail; replies come back to the same inbox">
          <GmailCard
            configured={h.gmailConfigured}
            address={h.gmailAddress}
            live={h.liveEmail}
            flash={gmailFlash ?? null}
            connected={gmailAcct ? { email: gmailAcct.email, scopes: gmailAcct.scopes, connectedAt: gmailAcct.connectedAt.toISOString(), lastPolledAt: gmailAcct.lastPolledAt?.toISOString() ?? null, lastPollError: gmailAcct.lastPollError } : null}
          />
        </Panel>
        <Panel title="Reset data" subtitle="Start fresh: delete all campaign data">
          <ResetData canEdit={scope.admin} />
        </Panel>
        <Panel title="Integration health">
          <div className="kv-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <KV label="Database">{h.database === "supabase-postgres" ? "Supabase Postgres" : "Local PGlite (test)"}</KV>
            <KV label="Supabase Auth">{yes(h.supabaseAuth)}</KV>
            <KV label="Supabase Storage (service role)">{yes(h.supabaseServiceRole)}</KV>
            <KV label="Gemini API key">{yes(h.gemini)}</KV>
            <KV label="AI provider in use">{h.aiProvider === "gemini" ? `Gemini (${h.geminiModel})` : "Mock (deterministic, test)"}</KV>
            <KV label="Email channel">{h.emailChannel === "gmail" ? "Gmail (OAuth)" : "Resend"}</KV>
            <KV label="Resend API key">{yes(h.resendApiKey)}</KV>
            <KV label="Sending address">{yes(h.resendFrom)}</KV>
            <KV label="Inbound domain">{h.resendInboundDomain ?? <span className="chip bad">Missing</span>}</KV>
            <KV label="Webhook secret">{yes(h.resendWebhookSecret)}</KV>
            <KV label="Live email active">{yes(h.liveEmail)}</KV>
            <KV label="Email allow-list entries">{h.emailAllowlistCount}</KV>
            <KV label="Cron secret">{yes(h.cronSecret)}</KV>
          </div>
        </Panel>
      </div>
    </>
  );
}
