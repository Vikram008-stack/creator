import { api } from "@/lib/http";
import { listCampaigns } from "@/services/dashboard/queries";

export const GET = api(async ({ db, scope }) => ({ campaigns: await listCampaigns(db, scope) }));
