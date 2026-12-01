/** Read-only: waits for Supabase Cron runs and shows the app's HTTP responses. */
import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const start = Date.now();
let runs: Array<Record<string, unknown>> = [];
while (Date.now() - start < 150_000) {
  runs = (await c.query("select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'glowleaf-process-jobs') order by start_time desc limit 3")).rows;
  const resp = (await c.query("select status_code, left(content, 120) as body, error_msg, created from net._http_response order by created desc limit 3")).rows;
  if (runs.length >= 2 && resp.length >= 1) {
    console.log("cron runs:", runs.map((r) => `${r.status} ${String(r.return_message).slice(0, 40)}`));
    console.log("http responses:", resp.map((r) => `${r.status_code} ${r.body ?? r.error_msg}`));
    break;
  }
  await new Promise((r) => setTimeout(r, 10_000));
}
if (runs.length < 2) console.log("not enough runs yet:", runs);
await c.end();
