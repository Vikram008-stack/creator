import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { replyUploadEnabled } from "@/lib/env";
import { parseRepliesWorkbook } from "@/lib/replies/parse";
import { listInvitations } from "@/services/dashboard/queries";

export const runtime = "nodejs";

/**
 * TEST MODE ONLY: read a creator-replies workbook and match each row to an invitation.
 * Nothing is processed here; the browser then sends each row through /api/test/simulate-reply
 * (one request per reply, so Gemini + the rule engine never hit the serverless time limit).
 */
export const POST = api(
  async ({ req, db, scope }) => {
    if (!replyUploadEnabled()) throw new HttpError(404, "Not available");
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Attach the replies .xlsx as 'file'");
    if (file.size > 2 * 1024 * 1024) throw new HttpError(413, "Replies file must be under 2 MB");
    const parsed = await parseRepliesWorkbook(file.name || "replies.xlsx", new Uint8Array(await file.arrayBuffer()));
    const invs = await listInvitations(db, scope);
    const byInvite = new Map(invs.map((i) => [i.inviteId.toLowerCase(), i]));
    const errors = [...parsed.errors];
    const rows = parsed.rows.flatMap((r) => {
      const inv = byInvite.get(r.inviteId.toLowerCase());
      if (!inv) {
        errors.push({ row: r.row, field: "invite_id", message: `${r.inviteId} is not an invitation in your campaigns. Upload the matching roster first.` });
        return [];
      }
      return [{ ...r, invitationId: inv.id, creatorName: inv.creatorName, creatorEmail: inv.creatorEmail, status: inv.status }];
    });
    return { rows, errors };
  },
  { perMinute: 20 },
);
