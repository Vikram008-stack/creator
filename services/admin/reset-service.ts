import "server-only";
import type { Db } from "@/lib/db/types";
import { audit, logEvent } from "@/lib/audit";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/** Everything a roster upload creates. Settings, the Gmail connection and sign-in profiles are kept. */
const DATA_TABLES = [
  "uploads", "campaigns", "creators", "invitations", "email_messages", "email_outbox", "negotiations", "escalations",
  "deliverables", "deliverable_evidence", "scheduled_jobs", "webhook_events", "campaign_summaries", "pending_decisions",
  "approval_batches", "manager_decisions", "audit_logs",
];

export interface ResetResult {
  removed: Record<string, number>;
  workbooks: number;
  optOutsCleared: boolean;
}

/**
 * Start fresh: delete all campaign data (uploads, creators, invitations, emails, decisions, jobs,
 * history) and the stored workbooks; reset the test clock. Opt-outs are kept unless asked, so
 * nobody who said "stop emailing me" is contacted again by mistake. Cannot be undone.
 */
export async function resetAllData(db: Db, by: string, opts: { clearOptOuts?: boolean } = {}): Promise<ResetResult> {
  const removed: Record<string, number> = {};
  for (const t of [...DATA_TABLES, ...(opts.clearOptOuts ? ["suppression_list"] : [])]) {
    removed[t] = Number((await db.query<{ n: number }>(`select count(*)::int as n from ${t}`)).rows[0]?.n ?? 0);
  }
  let workbooks = 0;
  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      const files = (await db.query<{ name: string }>("select name from storage.objects where bucket_id = 'workbooks'")).rows.map((r) => r.name);
      for (let i = 0; i < files.length; i += 100) {
        const { error } = await admin.storage.from("workbooks").remove(files.slice(i, i + 100));
        if (error) throw new Error(error.message);
      }
      workbooks = files.length;
    } catch (e) {
      logEvent("warn", "reset_storage_failed", { error: (e as Error).message });
    }
  }
  await db.tx(async (q) => {
    await q.query(`truncate ${[...DATA_TABLES, ...(opts.clearOptOuts ? ["suppression_list"] : [])].join(", ")} cascade`);
    await q.query("update app_settings set clock_offset_minutes = 0, updated_at = now() where id = 1");
    await audit(q, { actorType: "MANAGER", actor: by, action: "DATA_RESET", newValue: { removed, workbooks, optOutsCleared: !!opts.clearOptOuts }, reason: "All campaign data deleted from Settings" });
  });
  return { removed, workbooks, optOutsCleared: !!opts.clearOptOuts };
}
