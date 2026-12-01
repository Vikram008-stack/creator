import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { approvalRequired, setApprovalRequired } from "@/lib/settings";
import { audit } from "@/lib/audit";

const Body = z.object({ on: z.boolean() });

/** Turn the manager-approval step on or off (admin only). */
export const POST = api(async ({ req, db, scope }) => {
  if (!scope.admin) throw new HttpError(403, "Only an admin can change this setting");
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) throw new HttpError(400, "Send { on: true | false }");
  const before = await approvalRequired(db);
  await setApprovalRequired(db, p.data.on);
  await audit(db, { actorType: "MANAGER", actor: scope.email, action: "APPROVAL_SETTING_CHANGED", previousValue: { approvalRequired: before }, newValue: { approvalRequired: p.data.on } });
  return { approvalRequired: p.data.on };
});
