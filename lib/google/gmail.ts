import "server-only";
import type { Queryable } from "@/lib/db/types";
import { env } from "@/lib/env";
import type { InboundEmail } from "@/lib/email/inbound";
import { refreshAccess, seal, unseal } from "./oauth";

/**
 * Gmail API (REST) helpers: build RFC 5322 messages, send them as the connected account,
 * and read inbox messages for the reply poller. Tokens live encrypted in google_accounts.
 */
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export class GmailError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// ── MIME ────────────────────────────────────────────────────────────────────
const clean = (v: string) => v.replace(/[\r\n]+/g, " ").trim(); // no header injection
const encWord = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`);
const b64lines = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n").trimEnd();

function formatFrom(from: string): string {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (!m) return clean(from);
  return `${encWord(clean(m[1]).replace(/"/g, ""))} <${clean(m[2])}>`;
}

export function buildMime(m: { from: string; to: string; subject: string; text: string; html?: string | null; replyTo?: string | null; headers?: Record<string, string> }): string {
  const boundary = `gl_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const lines = [`From: ${formatFrom(m.from)}`, `To: ${clean(m.to)}`, `Subject: ${encWord(clean(m.subject))}`];
  if (m.replyTo) lines.push(`Reply-To: ${clean(m.replyTo)}`);
  for (const [k, v] of Object.entries(m.headers ?? {})) {
    if (/^[A-Za-z0-9-]+$/.test(k) && !/^(from|to|subject|reply-to|content-type|mime-version|bcc|cc)$/i.test(k)) lines.push(`${k}: ${clean(v)}`);
  }
  lines.push("MIME-Version: 1.0", `Content-Type: multipart/alternative; boundary="${boundary}"`, "");
  lines.push(`--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64lines(m.text));
  if (m.html) lines.push(`--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64lines(m.html));
  lines.push(`--${boundary}--`, "");
  return lines.join("\r\n");
}

// ── Tokens ──────────────────────────────────────────────────────────────────
export async function connectedAccount(q: Queryable): Promise<{ email: string; scopes: string; connectedAt: Date; lastPolledAt: Date | null; lastPollError: string | null } | null> {
  const want = (env().GMAIL_ADDRESS || "").toLowerCase();
  const r = (await q.query("select email, scopes, connected_at, last_polled_at, last_poll_error from google_accounts where email = $1", [want])).rows[0];
  return r ? { email: r.email as string, scopes: r.scopes as string, connectedAt: r.connected_at as Date, lastPolledAt: (r.last_polled_at as Date) ?? null, lastPollError: (r.last_poll_error as string) ?? null } : null;
}

export async function saveTokens(q: Queryable, email: string, t: { refresh_token?: string; access_token: string; expires_in: number; scope?: string }, by: string): Promise<void> {
  const existing = (await q.query("select refresh_token_enc from google_accounts where email = $1", [email])).rows[0];
  const refresh = t.refresh_token ? seal(t.refresh_token) : (existing?.refresh_token_enc as string | undefined);
  if (!refresh) throw new Error("Google did not return a refresh token. Remove the app's access in your Google account and connect again.");
  await q.query(
    `insert into google_accounts (email, refresh_token_enc, access_token_enc, access_expires_at, scopes, connected_by, connected_at)
     values ($1,$2,$3,$4,$5,$6, now())
     on conflict (email) do update set refresh_token_enc = excluded.refresh_token_enc, access_token_enc = excluded.access_token_enc,
       access_expires_at = excluded.access_expires_at, scopes = excluded.scopes, connected_by = excluded.connected_by, connected_at = now(), last_poll_error = null`,
    [email, refresh, seal(t.access_token), new Date(Date.now() + (t.expires_in - 60) * 1000), t.scope ?? "", by],
  );
}

export async function accessToken(q: Queryable, force = false): Promise<{ token: string; email: string }> {
  const email = (env().GMAIL_ADDRESS || "").toLowerCase();
  const r = (await q.query("select * from google_accounts where email = $1", [email])).rows[0];
  if (!r) throw new GmailError(`Gmail is not connected for ${email || "(GMAIL_ADDRESS not set)"}. Open Settings → Connect Gmail.`, 401);
  if (!force && r.access_token_enc && r.access_expires_at && new Date(r.access_expires_at as Date).getTime() > Date.now()) {
    return { token: unseal(r.access_token_enc as string), email };
  }
  let t;
  try {
    t = await refreshAccess(unseal(r.refresh_token_enc as string));
  } catch (e) {
    throw new GmailError(`Gmail access expired or was revoked — reconnect in Settings (${(e as Error).message})`, 401);
  }
  await q.query("update google_accounts set access_token_enc = $2, access_expires_at = $3 where email = $1", [email, seal(t.access_token), new Date(Date.now() + (t.expires_in - 60) * 1000)]);
  return { token: t.access_token, email };
}

async function gmailFetch<T>(q: Queryable, path: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { token } = await accessToken(q, attempt > 0);
    const res = await fetch(`${API}${path}`, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${token}`, "content-type": "application/json" } });
    if (res.status === 401 && attempt === 0) continue; // refresh once
    const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
    if (!res.ok) throw new GmailError(`Gmail API ${res.status}: ${body.error?.message ?? res.statusText}`, res.status);
    return body;
  }
  throw new GmailError("Gmail authorisation failed", 401);
}

export async function gmailSend(q: Queryable, mime: string): Promise<{ id: string; threadId: string; messageId: string | null }> {
  const raw = Buffer.from(mime, "utf8").toString("base64url");
  const sent = await gmailFetch<{ id: string; threadId: string }>(q, "/messages/send", { method: "POST", body: JSON.stringify({ raw }) });
  // Gmail may replace our Message-ID: read back the real one so replies thread correctly.
  let messageId: string | null = null;
  try {
    const meta = await gmailFetch<{ payload?: { headers?: Array<{ name: string; value: string }> } }>(q, `/messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`);
    messageId = meta.payload?.headers?.find((h) => h.name.toLowerCase() === "message-id")?.value ?? null;
  } catch {
    messageId = null;
  }
  return { ...sent, messageId };
}

// ── Inbox reading ───────────────────────────────────────────────────────────
export async function listInbox(q: Queryable, query: string, max = 50): Promise<Array<{ id: string }>> {
  const r = await gmailFetch<{ messages?: Array<{ id: string }> }>(q, `/messages?${new URLSearchParams({ q: query, maxResults: String(max) })}`);
  return r.messages ?? [];
}

interface Part {
  mimeType?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { data?: string; size?: number };
  parts?: Part[];
}
export interface GmailMessage {
  id: string;
  threadId?: string;
  internalDate?: string;
  payload?: Part;
}

export const getMessage = (q: Queryable, id: string) => gmailFetch<GmailMessage>(q, `/messages/${id}?format=full`);

function walk(p: Part | undefined, out: { text: string[]; html: string[] }) {
  if (!p) return;
  const data = p.body?.data ? Buffer.from(p.body.data, "base64url").toString("utf8") : "";
  if (p.mimeType === "text/plain" && data) out.text.push(data);
  else if (p.mimeType === "text/html" && data) out.html.push(data);
  for (const c of p.parts ?? []) walk(c, out);
}

/** Convert a Gmail API message (format=full) to the app's InboundEmail. */
export function toInboundEmail(m: GmailMessage): InboundEmail {
  const headers: Record<string, string> = {};
  const all: Array<[string, string]> = [];
  for (const h of m.payload?.headers ?? []) {
    all.push([h.name.toLowerCase(), h.value]);
    headers[h.name] = headers[h.name] ? `${headers[h.name]}, ${h.value}` : h.value;
  }
  const get = (n: string) => all.filter(([k]) => k === n).map(([, v]) => v);
  const split = (vals: string[]) => vals.flatMap((v) => v.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)).map((s) => s.trim()).filter(Boolean);
  const body = { text: [] as string[], html: [] as string[] };
  walk(m.payload, body);
  return {
    providerEmailId: `gmail:${m.id}`,
    from: get("from")[0] ?? "",
    to: split(get("to")),
    cc: split(get("cc")),
    receivedFor: split([...get("delivered-to"), ...get("x-original-to")]),
    subject: get("subject")[0] ?? "",
    text: body.text.join("\n") || null,
    html: body.html.join("\n") || null,
    headers,
    messageId: get("message-id")[0] ?? null,
    receivedAt: m.internalDate ? new Date(Number(m.internalDate)) : new Date(),
  };
}
