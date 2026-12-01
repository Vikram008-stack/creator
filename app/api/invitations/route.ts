import { api } from "@/lib/http";
import { listInvitations } from "@/services/dashboard/queries";

export const GET = api(async ({ req, db, scope }) => {
  const u = new URL(req.url);
  return { invitations: await listInvitations(db, scope, { q: u.searchParams.get("q") ?? undefined, status: u.searchParams.get("status") ?? undefined, campaignId: u.searchParams.get("campaign") ?? undefined }) };
});
