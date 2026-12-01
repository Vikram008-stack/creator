import { api, notFound } from "@/lib/http";
import { getInvitationDetail } from "@/services/dashboard/queries";

export const GET = api<{ id: string }>(async ({ db, scope, params }) => {
  const d = await getInvitationDetail(db, scope, params.id);
  if (!d) notFound("Invitation not found");
  return { ...d, raw: undefined };
});
