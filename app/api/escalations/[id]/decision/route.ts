import { after } from "next/server";
import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { decideFromDashboard } from "@/services/escalation/dashboard-decision";
import { runAll } from "@/lib/jobs/runner";

const Body = z.object({ command: z.string().min(3).max(800) });

export const POST = api<{ id: string }>(
  async ({ req, db, scope, params }) => {
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Send { command: 'APPROVE TERMS: …' | 'REJECT TERMS' | 'REQUEST CLARIFICATION' }");
    const out = await decideFromDashboard(db, scope, params.id, parsed.data.command);
    if (out.accepted) after(async () => { await runAll(db).catch(() => undefined); });
    return out;
  },
  { perMinute: 30 },
);
