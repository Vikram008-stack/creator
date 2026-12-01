import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { verifyDeliverable } from "@/services/deliverables/deliverable-service";
import { now as clockNow } from "@/lib/clock";

export const POST = api<{ id: string }>(async ({ db, scope, params }) => {
  const d = (await db.query("select i.manager_email from deliverables d join invitations i on i.id = d.invitation_id where d.id = $1", [params.id])).rows[0];
  if (!d) throw new HttpError(404, "Deliverable not found");
  if (!scope.admin && (d.manager_email as string).toLowerCase() !== scope.email) throw new HttpError(403, "Only the invitation's manager can verify");
  try {
    await verifyDeliverable(db, params.id, scope.email, await clockNow(db));
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
  return { ok: true };
});
