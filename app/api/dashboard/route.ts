import { api } from "@/lib/http";
import { getOverview } from "@/services/dashboard/queries";

export const GET = api(async ({ db, scope }) => {
  const o = await getOverview(db, scope);
  return { kpis: o.kpis, budget: o.budget, statusCounts: o.statusCounts, funnel: o.funnel, deliverables: o.deliverableStats, openEscalations: o.escalations.length };
});
