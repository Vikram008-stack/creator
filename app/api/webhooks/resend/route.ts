import { after, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { verifyResendWebhook } from "@/lib/resend/provider";
import { recordWebhookEvent } from "@/services/inbound/inbound-service";
import { runAll } from "@/lib/jobs/runner";
import { logEvent } from "@/lib/audit";
import { clientKey, rateLimit } from "@/lib/auth/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Resend webhook (email.received + delivery events).
 * 1) verify the Svix signature on the RAW body, 2) dedupe by svix-id, 3) persist durably,
 * 4) acknowledge, 5) process after the response (and by cron if this instance dies).
 */
export async function POST(req: Request) {
  try {
    rateLimit(`${clientKey(req)}:webhook`, 600);
  } catch {
    return NextResponse.json({ error: "rate limited" }, { status: 429 });
  }
  const raw = await req.text();
  const id = req.headers.get("svix-id");
  let event: { type?: string };
  try {
    event = verifyResendWebhook(raw, { id, timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") }) as { type?: string };
  } catch (e) {
    logEvent("warn", "webhook_rejected", { reason: (e as Error).message });
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }
  const db = await getDb();
  const r = await recordWebhookEvent(db, { eventId: id!, type: event.type ?? "unknown", payload: event });
  if (!r.duplicate) after(async () => { await runAll(db).catch((e) => logEvent("error", "webhook_processing_failed", { error: (e as Error).message })); });
  return NextResponse.json({ received: true, duplicate: r.duplicate });
}
