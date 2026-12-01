/** Read-only check of the Supabase schema: tables, RLS, bucket. */
import pg from "pg";
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await c.connect();
const t = await c.query("select tablename, rowsecurity from pg_tables where schemaname = 'public' order by 1");
console.log(t.rows.map((r) => `${r.tablename}${r.rowsecurity ? "(rls)" : ""}`).join(", "));
console.log("bucket:", JSON.stringify((await c.query("select id, public from storage.buckets where id = 'workbooks'")).rows));
console.log("policies:", (await c.query("select count(*)::int as n from pg_policies where schemaname = 'public'")).rows[0].n);
await c.end();
