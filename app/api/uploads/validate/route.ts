import { api } from "@/lib/http";
import { allowSharedCreatorEmails } from "@/lib/settings";
import { HttpError } from "@/lib/auth/api";
import { validateWorkbookFile } from "@/lib/validation/validate";
import { todayIST, now as clockNow } from "@/lib/clock";
import { MAX_FILE_BYTES } from "@/lib/validation/workbook";

export const runtime = "nodejs";

/** Dry-run validation: nothing is stored and no email is sent. */
export const POST = api(
  async ({ req, db }) => {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Attach the .xlsx workbook as 'file'");
    if (file.size > MAX_FILE_BYTES + 1024) throw new HttpError(413, "File too large");
    const data = new Uint8Array(await file.arrayBuffer());
    const creators = (await db.query("select external_creator_id, lower(email) as email, do_not_contact from creators")).rows;
    const invites = (await db.query("select external_invite_id from invitations")).rows;
    const suppressed = (await db.query("select email from suppression_list")).rows;
    const r = await validateWorkbookFile(file.name || "upload.xlsx", data, {
      today: todayIST(await clockNow(db)),
      allowSharedEmails: await allowSharedCreatorEmails(db),
      existingCreatorsById: new Map(creators.map((c) => [c.external_creator_id as string, { email: c.email as string, doNotContact: !!c.do_not_contact }])),
      existingCreatorsByEmail: new Map(creators.map((c) => [c.email as string, c.external_creator_id as string])),
      existingInviteIds: new Set(invites.map((i) => i.external_invite_id as string)),
      suppressedEmails: new Set(suppressed.map((s) => s.email as string)),
    });
    return { valid: r.valid, errors: r.errors, warnings: r.warnings, creators: r.creators.slice(0, 200), invitations: r.invitations.slice(0, 200) };
  },
  { perMinute: 30 },
);
