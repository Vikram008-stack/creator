import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { emailChannel, env, fromAddress, gmailConfigured } from "@/lib/env";
import { buildMime, gmailSend } from "@/lib/google/gmail";
import { audit } from "@/lib/audit";

/** Sends one test email from the connected Gmail to itself (works in test or live mode). */
export const POST = api(async ({ db, scope }) => {
  if (emailChannel() !== "gmail" || !gmailConfigured()) throw new HttpError(400, "Gmail is not configured");
  const to = env().GMAIL_ADDRESS!; // send to yourself: proves send works without emailing anyone else
  const text = `This is a test from the Glowleaf Creator Deal Dashboard.

If you can read this, emails are sent from ${env().GMAIL_ADDRESS} through Gmail.
Replies to creator emails will come back to that inbox with a +tag and are picked up automatically.`;
  try {
    const r = await gmailSend(db, buildMime({ from: fromAddress(), to, subject: "[TEST] Glowleaf email check", text }));
    await audit(db, { actorType: "MANAGER", actor: scope.email, action: "GMAIL_TEST_SENT", newValue: { to, id: r.id } });
    return { ok: true, to, id: r.id };
  } catch (e) {
    throw new HttpError(502, (e as Error).message);
  }
}, { perMinute: 5 });
