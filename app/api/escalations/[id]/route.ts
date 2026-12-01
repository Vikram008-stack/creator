import { api, notFound } from "@/lib/http";
import { listEscalations } from "@/services/dashboard/queries";

export const GET = api<{ id: string }>(async ({ db, scope, params }) => {
  const e = (await listEscalations(db, scope)).find((x) => x.id === params.id);
  if (!e) notFound("Escalation not found");
  const safe = { ...e };
  delete safe.manager_token; // reply token is a credential; never expose it
  return { escalation: safe };
});
