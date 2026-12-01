import { api } from "@/lib/http";
import { listEscalations } from "@/services/dashboard/queries";

export const GET = api(async ({ db, scope }) => ({ escalations: await listEscalations(db, scope) }));
