import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { runAll } from "@/lib/jobs/runner";
import { approveDecision, rejectDecision } from "@/services/approvals/approval-service";

const Body = z.object({ action: z.enum(["approve", "reject"]), note: z.string().max(500).optional() });

export const POST = api<{ id: string }>(
  async ({ req, db, scope, params }) => {
    const p = Body.safeParse(await req.json().catch(() => null));
    if (!p.success) throw new HttpError(400, "Send { action: 'approve' | 'reject' }");
    const row = (await db.query("select manager_email from pending_decisions where id = $1", [params.id])).rows[0];
    if (!row || (!scope.admin && (row.manager_email as string) !== scope.email.toLowerCase())) throw new HttpError(404, "Decision not found");
    const out = p.data.action === "approve" ? await approveDecision(db, params.id, scope.email, "DASHBOARD") : await rejectDecision(db, params.id, scope.email, "DASHBOARD", p.data.note ?? null);
    if (p.data.action === "approve") await runAll(db).catch(() => undefined);
    return out;
  },
  { perMinute: 60 },
);
