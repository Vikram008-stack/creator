import { api } from "@/lib/http";
import { listCreators } from "@/services/dashboard/queries";

export const GET = api(async ({ db, scope }) => ({ creators: await listCreators(db, scope) }));
