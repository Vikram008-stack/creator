import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { jsonError, requireCron } from "@/lib/auth/api";
import { runAll } from "@/lib/jobs/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Protected scheduler endpoint (Supabase Cron / pg_net). Authorization: Bearer CRON_SECRET. */
export async function POST(req: Request) {
  try {
    requireCron(req);
    const db = await getDb();
    return NextResponse.json({ ok: true, ...(await runAll(db, 8, ["OUTREACH_REMINDER", "SEND_OUTREACH"])) });
  } catch (e) {
    return jsonError(e);
  }
}

export const GET = POST;
