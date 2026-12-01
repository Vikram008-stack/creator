import { api } from "@/lib/http";
import { budgetFor, listCampaigns, listInvitations } from "@/services/dashboard/queries";

export const GET = api(async ({ db, scope }) => {
  const invs = await listInvitations(db, scope);
  return { overall: await budgetFor(invs), campaigns: (await listCampaigns(db, scope)).map((c) => ({ id: c.id, name: c.name, budget: c.budget })) };
});
