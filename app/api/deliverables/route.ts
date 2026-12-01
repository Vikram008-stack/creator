import { api } from "@/lib/http";
import { listDeliverables } from "@/services/dashboard/queries";

export const GET = api(async ({ db, scope }) => ({ deliverables: await listDeliverables(db, scope) }));
