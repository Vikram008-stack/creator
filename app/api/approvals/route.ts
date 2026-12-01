import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { runAll } from "@/lib/jobs/runner";
import { approveDecision, listDecisions, sendApprovalDigest } from "@/services/approvals/approval-service";

export const GET = api(async ({ db, scope }) => listDecisions(db, scope));

const Body = z.object({ action: z.enum(["approve_all", "send_digest"]) });

/** Approve every decision waiting for you, or email the waiting list to the manager now. */
export const POST = api(
  async ({ req, db, scope }) => {
    const p = Body.safeParse(await req.json().catch(() => null));
    if (!p.success) throw new HttpError(400, "Send { action: 'approve_all' | 'send_digest' }");
    const { pending } = await listDecisions(db, scope);
    if (p.data.action === "send_digest") {
      const managers = [...new Set(pending.filter((d) => !d.batchSentAt).map((d) => d.managerEmail))];
      const out = [];
      for (const m of managers) out.push(await sendApprovalDigest(db, m, { force: true }));
      await runAll(db).catch(() => undefined);
      return { sent: out, managers };
    }
    const results = [];
    for (const d of pending) results.push({ inviteId: d.inviteId, ...(await approveDecision(db, d.id, scope.email, "DASHBOARD")) });
    await runAll(db).catch(() => undefined);
    return { results };
  },
  { perMinute: 20 },
);
