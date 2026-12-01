import { getDb, resetDbForTests } from "@/lib/db";
import type { Db } from "@/lib/db/types";
import { mockEmailControl } from "@/lib/resend/provider";
import { aiTestControl } from "@/lib/gemini";
import { runAll } from "@/lib/jobs/runner";
import { buildWorkbook, type WbCreator, type WbInvitation } from "@/lib/demo/workbook";
import { handleUpload } from "@/services/uploads/upload-service";
import { advanceClock, simulateCreatorReply, simulateManagerReply } from "@/services/simulation/simulation-service";

export const MANAGER = "manager@glowleaf.test";

export function futureDate(days = 20): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

export function creator(id: string, std = 10000, max = 14000, extra: Partial<WbCreator> = {}): WbCreator {
  const n = id.toLowerCase();
  return { creator_id: id, name: `Creator ${id}`, email: `${n}@creators.example`, niche: "Skincare", standard_fee: std, max_fee: max, ...extra };
}

export function invitation(inviteId: string, creatorId: string, extra: Partial<WbInvitation> = {}): WbInvitation {
  return { invite_id: inviteId, creator_id: creatorId, campaign: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", post_deadline: futureDate(), manager_email: MANAGER, ...extra };
}

export async function fresh(): Promise<Db> {
  await resetDbForTests();
  mockEmailControl.reset();
  aiTestControl.malformedResponses = 0;
  aiTestControl.transientFailures = 0;
  aiTestControl.writerInjectAmount = null;
  return getDb();
}

export async function launch(db: Db, creators: WbCreator[], invitations: WbInvitation[], opts: { invitationHeaders?: string[]; fileName?: string } = {}) {
  const data = await buildWorkbook({ creators, invitations, invitationHeaders: opts.invitationHeaders });
  const out = await handleUpload(db, { fileName: opts.fileName ?? "roster.xlsx", data, uploadedBy: MANAGER });
  await runAll(db);
  return { out, data };
}

export async function inv(db: Db, inviteId: string) {
  const r = (await db.query("select * from invitations where external_invite_id = $1", [inviteId])).rows[0];
  if (!r) throw new Error(`No invitation ${inviteId}`);
  return r;
}

export async function reply(db: Db, inviteId: string, text: string, opts: { from?: string; deliveries?: number; eventId?: string; minutesAgo?: number; headers?: Record<string, string>; subject?: string } = {}) {
  const r = await inv(db, inviteId);
  return simulateCreatorReply(db, { invitationId: r.id as string, text, ...opts });
}

export async function managerReply(db: Db, inviteId: string, text: string, from?: string) {
  const r = await inv(db, inviteId);
  const esc = (await db.query("select id from escalations where invitation_id = $1 order by created_at desc limit 1", [r.id])).rows[0];
  if (!esc) throw new Error(`No escalation for ${inviteId}`);
  return simulateManagerReply(db, { escalationId: esc.id as string, text, from });
}

export const advance = (db: Db, minutes: number) => advanceClock(db, minutes, MANAGER);

export const sentTo = (addr: string) => mockEmailControl.sent.filter((m) => m.to === addr);
export const sentWithSubject = (re: RegExp) => mockEmailControl.sent.filter((m) => re.test(m.subject));
