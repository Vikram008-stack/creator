import { api, notFound } from "@/lib/http";
import { listCampaigns, listInvitations } from "@/services/dashboard/queries";

export const GET = api<{ id: string }>(async ({ db, scope, params }) => {
  const c = (await listCampaigns(db, scope)).find((x) => x.id === params.id);
  if (!c) notFound("Campaign not found");
  return { campaign: c, invitations: await listInvitations(db, scope, { campaignId: params.id }) };
});
