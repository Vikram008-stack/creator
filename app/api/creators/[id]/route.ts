import { api, notFound } from "@/lib/http";
import { getCreatorDetail } from "@/services/dashboard/queries";

export const GET = api<{ id: string }>(async ({ db, scope, params }) => {
  const c = await getCreatorDetail(db, scope, params.id);
  if (!c) notFound("Creator not found");
  return c;
});
