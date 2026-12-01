import { api, notFound } from "@/lib/http";
import { getUpload, listInvitations } from "@/services/dashboard/queries";

export const GET = api<{ id: string }>(async ({ db, scope, params }) => {
  const u = await getUpload(db, scope, params.id);
  if (!u) notFound("Upload not found");
  return { ...u, invitations: await listInvitations(db, scope, { uploadId: params.id }) };
});
