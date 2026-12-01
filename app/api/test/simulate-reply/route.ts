import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { simulateCreatorReply, simulateManagerReply } from "@/services/simulation/simulation-service";
import { replyUploadEnabled } from "@/lib/env";

const Body = z.object({
  invitationId: z.string().uuid().optional(),
  escalationId: z.string().uuid().optional(),
  text: z.string().min(1).max(5000),
  from: z.string().email().optional(),
  deliveries: z.number().int().min(1).max(5).optional(),
  eventId: z.string().max(100).optional(),
  minutesAgo: z.number().int().min(0).max(10000).optional(),
  autoReply: z.boolean().optional(),
});

/** Replies upload (test mode, or live with ENABLE_REPLY_UPLOAD=true): inject a creator or manager reply through the real inbound pipeline. */
export const POST = api(async ({ req, db, scope }) => {
  if (!replyUploadEnabled()) throw new HttpError(404, "Not available");
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) throw new HttpError(400, b.error.issues.map((i) => i.message).join("; "));
  if (b.data.escalationId) return simulateManagerReply(db, { escalationId: b.data.escalationId, text: b.data.text, from: b.data.from });
  if (!b.data.invitationId) throw new HttpError(400, "invitationId or escalationId required");
  const inv = (await db.query("select manager_email from invitations where id = $1", [b.data.invitationId])).rows[0];
  if (!inv || (!scope.admin && (inv.manager_email as string).toLowerCase() !== scope.email)) throw new HttpError(404, "Invitation not found");
  return simulateCreatorReply(db, {
    invitationId: b.data.invitationId, text: b.data.text, from: b.data.from, deliveries: b.data.deliveries, eventId: b.data.eventId, minutesAgo: b.data.minutesAgo,
    headers: b.data.autoReply ? { "Auto-Submitted": "auto-replied" } : undefined, subject: b.data.autoReply ? "Automatic reply: out of office" : undefined,
  });
});
