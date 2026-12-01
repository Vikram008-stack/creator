/**
 * Turn the manager-approval step on/off directly in the database (same as Settings → Manager approval).
 * Usage: DATABASE_URL=... npx tsx scripts/set-approval.mts on|off
 */
import pg from "pg";

const on = (process.argv[2] ?? "on") === "on";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
await c.query("update app_settings set approval_required = $1, updated_at = now() where id = 1", [on]);
await c.query(
  "insert into audit_logs (actor_type, actor, action, new_value, reason) values ('SYSTEM', 'setup', 'APPROVAL_SETTING_CHANGED', $1::jsonb, $2)",
  [JSON.stringify({ approvalRequired: on }), "Set at the manager's request: hold every decision for manager approval"],
);
console.log((await c.query("select approval_required from app_settings where id = 1")).rows[0]);
await c.end();
