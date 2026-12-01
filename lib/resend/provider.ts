import "server-only";
import { Resend } from "resend";
import { emailChannel, env, liveEmailEnabled } from "@/lib/env";
import { getDb } from "@/lib/db";
import { buildMime, GmailError, gmailSend } from "@/lib/google/gmail";
import { sha256Hex } from "@/lib/ids";
import type { InboundEmail } from "@/lib/email/inbound";

export interface SendRequest {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string | null;
  replyTo?: string | null;
  headers?: Record<string, string>;
  idempotencyKey: string;
}

export interface EmailProvider {
  name: "resend" | "gmail" | "mock";
  /** messageId = the real RFC Message-ID when the provider replaces ours (Gmail). */
  send(req: SendRequest): Promise<{ id: string; messageId?: string | null }>;
  getInbound(emailId: string): Promise<InboundEmail>;
}

export class ProviderError extends Error {
  constructor(message: string, public permanent: boolean) {
    super(message);
  }
}

/** Test hooks for the mock provider. */
export const mockEmailControl = {
  failNext: 0, // fail the next N sends with a transient error
  sent: [] as Array<SendRequest & { id: string }>,
  reset() {
    this.failNext = 0;
    this.sent = [];
  },
};

class MockProvider implements EmailProvider {
  name = "mock" as const;
  async send(req: SendRequest) {
    if (mockEmailControl.failNext > 0) {
      mockEmailControl.failNext -= 1;
      throw new ProviderError("Simulated Resend outage (test mode)", false);
    }
    // Same idempotency key -> same id, mirroring Resend's idempotent behaviour.
    const id = `test_${sha256Hex(req.idempotencyKey).slice(0, 24)}`;
    if (!mockEmailControl.sent.some((s) => s.id === id)) mockEmailControl.sent.push({ ...req, id });
    return { id };
  }
  async getInbound(emailId: string): Promise<InboundEmail> {
    throw new ProviderError(`Mock provider cannot fetch inbound email ${emailId}; simulated emails carry their content`, true);
  }
}

class ResendProvider implements EmailProvider {
  name = "resend" as const;
  private client = new Resend(env().RESEND_API_KEY);
  async send(req: SendRequest) {
    const { data, error } = await this.client.emails.send(
      {
        from: req.from,
        to: [req.to],
        subject: req.subject,
        text: req.text,
        ...(req.html ? { html: req.html } : {}),
        ...(req.replyTo ? { replyTo: req.replyTo } : {}),
        ...(req.headers && Object.keys(req.headers).length ? { headers: req.headers } : {}),
      },
      { idempotencyKey: req.idempotencyKey.slice(0, 256) },
    );
    if (error || !data) {
      const name = (error as { name?: string } | null)?.name ?? "unknown_error";
      const permanent = ["validation_error", "invalid_from_address", "invalid_to_address", "missing_required_field", "invalid_parameter"].includes(name);
      throw new ProviderError(`Resend rejected the email: ${name}: ${(error as { message?: string } | null)?.message ?? ""}`.slice(0, 400), permanent);
    }
    return { id: data.id };
  }
  async getInbound(emailId: string): Promise<InboundEmail> {
    const { data, error } = await this.client.emails.receiving.get(emailId);
    if (error || !data) throw new ProviderError(`Could not fetch inbound email ${emailId}: ${(error as { message?: string } | null)?.message ?? "unknown"}`, false);
    return {
      providerEmailId: data.id,
      from: data.from,
      to: data.to ?? [],
      cc: data.cc ?? [],
      receivedFor: data.received_for ?? [],
      subject: data.subject ?? "",
      text: data.text,
      html: data.html,
      headers: data.headers ?? {},
      messageId: data.message_id ?? null,
      receivedAt: new Date(data.created_at),
    };
  }
}

/**
 * Gmail via OAuth: sends as the connected Google account. Gmail has no idempotency key, so the
 * outbox lease + "status re-check before send" is what prevents duplicates.
 */
class GmailProvider implements EmailProvider {
  name = "gmail" as const;
  async send(req: SendRequest) {
    const db = await getDb();
    try {
      const r = await gmailSend(db, buildMime({ from: req.from, to: req.to, subject: req.subject, text: req.text, html: req.html, replyTo: req.replyTo, headers: req.headers }));
      return { id: `gmail:${r.id}`, messageId: r.messageId };
    } catch (e) {
      const status = e instanceof GmailError ? e.status : 0;
      throw new ProviderError(`Gmail send failed: ${(e as Error).message}`.slice(0, 400), status === 400 || status === 401 || status === 403);
    }
  }
  async getInbound(emailId: string): Promise<InboundEmail> {
    throw new ProviderError(`Gmail replies are read by the inbox poller, not fetched by id (${emailId})`, true);
  }
}

let cached: EmailProvider | null = null;
/** Test mode always uses the mock provider: no real creator email can leave a test run. */
export function emailProvider(): EmailProvider {
  const want = !liveEmailEnabled() ? "mock" : emailChannel() === "gmail" ? "gmail" : "resend";
  if (!cached || cached.name !== want) cached = want === "resend" ? new ResendProvider() : want === "gmail" ? new GmailProvider() : new MockProvider();
  return cached;
}

/** Verify a Resend (Svix) webhook signature against the raw body. Throws if invalid. */
export function verifyResendWebhook(rawBody: string, headers: { id: string | null; timestamp: string | null; signature: string | null }): unknown {
  const secret = env().RESEND_WEBHOOK_SECRET;
  if (!secret) throw new ProviderError("RESEND_WEBHOOK_SECRET is not configured", true);
  if (!headers.id || !headers.timestamp || !headers.signature) throw new ProviderError("Missing webhook signature headers", true);
  const client = new Resend(env().RESEND_API_KEY || "re_unused_for_verification");
  return client.webhooks.verify({ payload: rawBody, headers: { id: headers.id, timestamp: headers.timestamp, signature: headers.signature }, webhookSecret: secret });
}
