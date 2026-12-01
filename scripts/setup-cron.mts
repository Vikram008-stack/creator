/**
 * Schedules Supabase Cron to call /api/jobs/process every minute.
 * The cron secret is stored in Supabase Vault (not in the job text).
 * Usage: DATABASE_URL=<session pooler> APP_BASE_URL=https://... CRON_SECRET=... npx tsx scripts/setup-cron.mts
 */
import pg from "pg";

const url = process.env.DATABASE_URL;
const app = (process.env.APP_BASE_URL || "").replace(/\/$/, "");
const secret = process.env.CRON_SECRET;
if (!url || !app.startsWith("https://") || !secret) throw new Error("DATABASE_URL, https APP_BASE_URL and CRON_SECRET are required");

const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await c.connect();
await c.query("create extension if not exists pg_cron with schema pg_catalog");
await c.query("create extension if not exists pg_net with schema extensions");
const existing = (await c.query("select id from vault.secrets where name = 'glowleaf_cron_secret'")).rows[0];
if (existing) await c.query("select vault.update_secret($1, $2)", [existing.id, secret]);
else await c.query("select vault.create_secret($1, 'glowleaf_cron_secret', 'Bearer token for /api/jobs/process')", [secret]);
await c.query("select cron.unschedule(jobid) from cron.job where jobname = 'glowleaf-process-jobs'");
const command = `select net.http_post(
    url := '${app}/api/jobs/process',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'glowleaf_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )`;
const r = await c.query("select cron.schedule('glowleaf-process-jobs', '* * * * *', $1) as id", [command]);
console.log("scheduled job id", r.rows[0].id);
console.log((await c.query("select jobid, jobname, schedule, active from cron.job where jobname = 'glowleaf-process-jobs'")).rows);
await c.end();
