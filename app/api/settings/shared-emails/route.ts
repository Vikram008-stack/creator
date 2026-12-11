import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { allowSharedCreatorEmails, setAllowSharedCreatorEmails } from "@/lib/settings";
import { audit } from "@/lib/audit";

const Body = z.object({ on: z.boolean() });

/** Turn "same email for several creators" on or off (admin only). */
export const POST = api(async ({ req, db, scope }) => {
  if (!scope.admin) throw new HttpError(403, "Only an admin can change this setting");
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) throw new HttpError(400, "Send { on: true | false }");
  const before = await allowSharedCreatorEmails(db);
  await setAllowSharedCreatorEmails(db, p.data.on);
  await audit(db, { actorType: "MANAGER", actor: scope.email, action: "SHARED_EMAIL_SETTING_CHANGED", previousValue: { allowSharedCreatorEmails: before }, newValue: { allowSharedCreatorEmails: p.data.on } });
  return { allowSharedCreatorEmails: p.data.on };
});
