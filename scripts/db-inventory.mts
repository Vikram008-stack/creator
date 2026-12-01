/** Read-only inventory of the live database (counts + what kind of data is there). */
import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const tables = ["uploads", "campaigns", "creators", "invitations", "email_messages", "email_outbox", "negotiations", "escalations", "deliverables", "deliverable_evidence", "scheduled_jobs", "webhook_events", "campaign_summaries", "audit_logs", "suppression_list", "profiles"];
for (const t of tables) console.log(t.padEnd(22), (await c.query(`select count(*)::int as n from ${t}`)).rows[0].n);
console.log("uploads:", (await c.query("select file_name, uploaded_by, mode, status from uploads order by uploaded_at")).rows);
console.log("creator email domains:", (await c.query("select split_part(email,'@',2) as d, count(*)::int as n from creators group by 1")).rows);
console.log("manager emails:", (await c.query("select distinct manager_email from invitations")).rows.map((r) => r.manager_email));
console.log("webhook events non-simulated:", (await c.query("select count(*)::int as n from webhook_events where not (payload ? '_simulated')")).rows[0].n);
console.log("profiles:", (await c.query("select email, role from profiles")).rows);
console.log("clock offset:", (await c.query("select clock_offset_minutes from app_settings")).rows[0]);
console.log("storage objects:", (await c.query("select count(*)::int as n from storage.objects where bucket_id = 'workbooks'")).rows[0].n);
await c.end();
