"use client";
import { useState } from "react";
import { CheckCircle2, Inbox, Mail, RefreshCw, Send } from "lucide-react";

interface Props {
  configured: boolean;
  address: string | null;
  connected: null | { email: string; connectedAt: string; lastPolledAt: string | null; lastPollError: string | null; scopes: string };
  live: boolean;
  flash: string | null;
}

/** Settings card: connect Gmail (OAuth), send a test email to yourself, check the inbox now. */
export function GmailCard({ configured, address, connected, live, flash }: Props) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(flash ? { ok: flash === "connected", text: flash === "connected" ? `Gmail connected: emails will be sent from ${address}.` : flash } : null);
  const [busy, setBusy] = useState(false);
  const call = async (url: string, label: string) => {
    setBusy(true);
    try {
      const r = await fetch(url, { method: "POST" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setMsg({ ok: true, text: label === "test" ? `Test email sent to ${j.to}. Check that inbox.` : `Inbox checked: ${JSON.stringify(j)}` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  if (!configured) {
    return (
      <div className="panel-body">
        <p className="tiny muted">
          Not configured. Set <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code> and <code>GMAIL_ADDRESS</code> (see SETUP_GUIDE.md → Gmail).
        </p>
      </div>
    );
  }
  return (
    <div className="panel-body form-col">
      <div className="kv">
        <small>Send from</small>
        <div>
          <Mail size={12} /> {address}
        </div>
      </div>
      {connected ? (
        <div className="notice ok">
          <CheckCircle2 size={13} style={{ display: "inline", marginRight: 6 }} />
          Connected {new Date(connected.connectedAt).toLocaleString("en-IN")}. Replies come back to {address?.replace("@", "+<tag>@")}.
          {connected.lastPolledAt ? ` Inbox last checked ${new Date(connected.lastPolledAt).toLocaleTimeString("en-IN")}.` : ""}
          {connected.lastPollError ? <div style={{ color: "#a0574c" }}>Last inbox error: {connected.lastPollError}</div> : null}
        </div>
      ) : (
        <div className="notice warn">Not connected yet. Click Connect Gmail and approve “send email” and “read email” for {address}.</div>
      )}
      {!live ? <div className="notice info">The app is in TEST MODE: creator emails stay in the mock outbox even with Gmail connected. Switch APP_MODE=live to send for real.</div> : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <a className="button primary small" href="/api/auth/google/start?purpose=connect">
          <Mail size={13} />
          {connected ? "Reconnect Gmail" : "Connect Gmail"}
        </a>
        <button className="button secondary small" disabled={!connected || busy} onClick={() => call("/api/gmail/test-send", "test")}>
          <Send size={13} />
          Send test email to me
        </button>
        <button className="button ghost small" disabled={!connected || busy || !live} onClick={() => call("/api/gmail/poll", "poll")}>
          {busy ? <RefreshCw size={13} className="animate-spin" /> : <Inbox size={13} />}
          Check inbox now
        </button>
      </div>
      {msg ? <div className={`notice ${msg.ok ? "ok" : "bad"}`}>{msg.text}</div> : null}
    </div>
  );
}
