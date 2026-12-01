import "server-only";
import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db/types";
import { audit } from "@/lib/audit";
import { addMinutes, now as clockNow } from "@/lib/clock";
import { inboundDomain, replyLocalPart, replyUploadEnabled, testToolsEnabled } from "@/lib/env";
import { runAll } from "@/lib/jobs/runner";
import { getInvitation } from "@/lib/repo";
import { buildDemoWorkbook, DEMO_CREATORS, DEMO_REPLIES } from "@/lib/demo/workbook";
import { recordWebhookEvent, type SimulatedEmail } from "../inbound/inbound-service";
import { handleUpload } from "../uploads/upload-service";
import { classificationLabel, type EmailPreview } from "@/lib/email/approval";

export interface SimulatedApproval {
  classification: string;
  decision: string;
  rule: string;
  reason: string;
  from: string;
  to: string;
  previews: EmailPreview[];
}

/**
 * TEST MODE simulator. Creates the same webhook events Resend would (minus the network), so
 * replies travel through the real dedupe → routing → sender check → AI → rule engine path.
 * Disabled in live mode unless ENABLE_TEST_TOOLS=true.
 */
export function assertTestTools(): void {
  if (!testToolsEnabled()) throw new Error("Test tools are disabled in live mode");
}

function assertReplyUpload(): void {
  if (!replyUploadEnabled()) throw new Error("Reply upload is disabled in live mode");
}

export async function simulateCreatorReply(
  db: Db,
  opts: { invitationId: string; text: string; from?: string; eventId?: string; deliveries?: number; minutesAgo?: number; subject?: string; headers?: Record<string, string> },
): Promise<{ eventId: string; duplicates: number; result: string; approval?: SimulatedApproval }> {
  assertReplyUpload();
  const inv = await getInvitation(db, opts.invitationId);
  if (!inv) throw new Error("Invitation not found");
  const creator = (await db.query("select email from creators where id = $1", [inv.creatorId])).rows[0];
  const now = await clockNow(db);
  const emailId = `sim_${randomUUID()}`;
  const sim: SimulatedEmail = {
    id: emailId,
    from: opts.from ?? (creator.email as string),
    to: [`${replyLocalPart()}+${inv.replyToken}@${inboundDomain()}`],
    subject: opts.subject ?? `Re: [${inv.externalInviteId}] Glowleaf Creator Collaboration`,
    text: opts.text,
    headers: opts.headers ?? {},
    receivedAt: addMinutes(now, -(opts.minutesAgo ?? 0)).toISOString(),
  };
  return deliver(db, sim, opts.eventId, opts.deliveries ?? 1, inv.id);
}

export async function simulateManagerReply(db: Db, opts: { escalationId: string; text: string; from?: string }): Promise<{ eventId: string; duplicates: number; result: string }> {
  assertReplyUpload();
  const esc = (await db.query("select e.manager_token, i.manager_email, i.external_invite_id, i.id as invitation_id from escalations e join invitations i on i.id = e.invitation_id where e.id = $1", [opts.escalationId])).rows[0];
  if (!esc) throw new Error("Escalation not found");
  const now = await clockNow(db);
  const sim: SimulatedEmail = {
    id: `sim_${randomUUID()}`,
    from: opts.from ?? (esc.manager_email as string),
    to: [`${replyLocalPart()}+m_${esc.manager_token}@${inboundDomain()}`],
    subject: `Re: ESCALATION [${esc.external_invite_id}]`,
    text: opts.text,
    receivedAt: now.toISOString(),
  };
  return deliver(db, sim, undefined, 1, esc.invitation_id as string);
}

async function deliver(db: Db, sim: SimulatedEmail, eventId: string | undefined, deliveries: number, invitationId: string) {
  const id = eventId ?? `evt_sim_${randomUUID()}`;
  let duplicates = 0;
  for (let i = 0; i < Math.max(1, Math.min(deliveries, 5)); i += 1) {
    const r = await recordWebhookEvent(db, { eventId: id, type: "email.received", payload: { type: "email.received", created_at: sim.receivedAt, data: { email_id: sim.id, from: sim.from, to: sim.to, subject: sim.subject }, _simulated: sim } });
    if (r.duplicate) duplicates += 1;
  }
  await runAll(db);
  const msg = (await db.query("select id, processing_status, quarantine_reason from email_messages where resend_email_id = $1", [sim.id])).rows[0];
  // Manager approval on: the decision is held with its reason and email previews.
  const held = msg ? (await db.query("select decision, rule, reason, previous_status, proposed_status, previews, status from pending_decisions where message_id = $1 order by created_at desc limit 1", [msg.id])).rows[0] : undefined;
  if (held) {
    return {
      eventId: id, duplicates,
      result: `AWAITING APPROVAL: ${held.decision} (${held.rule}) -> ${held.proposed_status}`,
      approval: { classification: classificationLabel(held.decision as string, held.proposed_status as string), decision: held.decision as string, rule: held.rule as string, reason: held.reason as string, from: held.previous_status as string, to: held.proposed_status as string, previews: held.previews as EmailPreview[] },
    };
  }
  const last = (await db.query("select decision, rule_triggered, new_status from negotiations where incoming_message_id = $1 order by created_at desc limit 1", [msg?.id ?? null])).rows[0]
    ?? (await db.query("select decision, rule_triggered, new_status from negotiations where invitation_id = $1 order by created_at desc limit 1", [invitationId])).rows[0];
  const result = msg?.processing_status === "QUARANTINED" ? `quarantined: ${msg.quarantine_reason}` : last ? `${last.decision} (${last.rule_triggered}) -> ${last.new_status}` : String(msg?.processing_status ?? "processed");
  return { eventId: id, duplicates, result };
}

/** Move the test clock forward (e.g. 61 minutes to trigger the reminder), then run due jobs. */
export async function advanceClock(db: Db, minutes: number, actor: string) {
  assertTestTools();
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60 * 24 * 60) throw new Error("Minutes must be a whole number between 1 and 86400");
  await db.query("update app_settings set clock_offset_minutes = clock_offset_minutes + $1 where id = 1", [minutes]);
  await audit(db, { actorType: "MANAGER", actor, action: "TEST_CLOCK_ADVANCED", newValue: { minutes } });
  return runAll(db);
}

export async function resetClock(db: Db, actor: string) {
  assertTestTools();
  await db.query("update app_settings set clock_offset_minutes = 0 where id = 1");
  await audit(db, { actorType: "MANAGER", actor, action: "TEST_CLOCK_RESET" });
}

async function nextInviteNumber(db: Db): Promise<number> {
  const r = await db.query<{ n: number | null }>("select max((regexp_match(external_invite_id, '^INV-(\\d+)$'))[1]::int) as n from invitations");
  return Number(r.rows[0]?.n ?? 0) + 1;
}

/** Full demo: upload 8 fictional creators, then play every scripted scenario through the real pipeline. */
export async function runDemoScenario(db: Db, managerEmail: string, opts: { playReplies?: boolean } = {}) {
  assertTestTools();
  const now = await clockNow(db);
  const deadline = new Date(now.getTime() + 21 * 86400000).toISOString().slice(0, 10);
  const start = await nextInviteNumber(db);
  const data = await buildDemoWorkbook(start, managerEmail, deadline);
  const up = await handleUpload(db, { fileName: `glowleaf-demo-${start}.xlsx`, data, uploadedBy: managerEmail });
  await runAll(db);
  const log: string[] = [`Upload ${up.status}: ${up.invitations} invitations`];
  if (up.status !== "LAUNCHED" || opts.playReplies === false) return { uploadId: up.uploadId, log };
  const invs = (await db.query("select i.id, i.external_invite_id, c.external_creator_id from invitations i join creators c on c.id = i.creator_id where i.upload_id = $1 order by i.external_invite_id", [up.uploadId])).rows;
  const byCreator = new Map(invs.map((r) => [r.external_creator_id as string, r]));
  const maxRounds = Math.max(...DEMO_REPLIES.map((r) => r.length));
  for (let round = 0; round < maxRounds; round += 1) {
    for (const [i, c] of DEMO_CREATORS.entries()) {
      const reply = DEMO_REPLIES[i][round];
      const inv = byCreator.get(c.creator_id);
      if (!reply || !inv) continue;
      const r = await simulateCreatorReply(db, { invitationId: inv.id as string, text: reply });
      log.push(`${inv.external_invite_id} (${c.name}): "${reply.slice(0, 60)}" -> ${r.result}`);
    }
  }
  return { uploadId: up.uploadId, log };
}
