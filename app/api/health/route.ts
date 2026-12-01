import { NextResponse } from "next/server";
import { integrationHealth } from "@/lib/env";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Which integrations are configured. Never returns secret values. */
export async function GET() {
  let database = "ok";
  let pendingJobs = 0;
  let failedJobs = 0;
  try {
    const db = await getDb();
    const r = (await db.query<{ p: number; f: number }>("select count(*) filter (where status = 'PENDING')::int as p, count(*) filter (where status = 'FAILED')::int as f from scheduled_jobs")).rows[0];
    pendingJobs = Number(r.p);
    failedJobs = Number(r.f);
  } catch (e) {
    database = `error: ${(e as Error).message.slice(0, 80)}`;
  }
  return NextResponse.json({ status: database === "ok" ? "ok" : "degraded", database, pendingJobs, failedJobs, integrations: integrationHealth() });
}
