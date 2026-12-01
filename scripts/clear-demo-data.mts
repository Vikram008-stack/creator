/**
 * Removes ALL campaign data (uploads, creators, invitations, emails, jobs, audit, suppression list)
 * and the stored workbooks, and resets the test clock. Keeps schema, settings and profiles.
 * Usage: DATABASE_URL=... SUPABASE_URL=... SUPABASE_SECRET_KEY=... npx tsx scripts/clear-demo-data.mts
 */
import pg from "pg";
import { createClient } from "@supabase/supabase-js";

const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const files = (await c.query("select name from storage.objects where bucket_id = 'workbooks'")).rows.map((r) => r.name as string);
if (files.length && process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY) {
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const { error } = await sb.storage.from("workbooks").remove(files);
  console.log(error ? `storage error: ${error.message}` : `removed ${files.length} stored workbook(s)`);
}
await c.query("begin");
await c.query(`truncate uploads, campaigns, creators, invitations, email_messages, email_outbox, negotiations, escalations,
  deliverables, deliverable_evidence, scheduled_jobs, webhook_events, campaign_summaries, audit_logs, suppression_list cascade`);
await c.query("update app_settings set clock_offset_minutes = 0, updated_at = now() where id = 1");
await c.query("commit");
for (const t of ["uploads", "creators", "invitations", "email_messages", "scheduled_jobs", "audit_logs", "suppression_list"]) console.log(t.padEnd(18), (await c.query(`select count(*)::int as n from ${t}`)).rows[0].n);
console.log("storage objects:", (await c.query("select count(*)::int as n from storage.objects where bucket_id = 'workbooks'")).rows[0].n);
console.log("clock offset:", (await c.query("select clock_offset_minutes from app_settings")).rows[0].clock_offset_minutes);
await c.end();
