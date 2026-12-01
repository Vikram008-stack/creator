import { api } from "@/lib/http";
import { listActivity } from "@/services/dashboard/queries";

export const GET = api(async ({ db, scope }) => listActivity(db, scope, 300));
