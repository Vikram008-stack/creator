/** Apply supabase/migrations/*.sql to DATABASE_URL (Supabase). Usage: npm run db:migrate */
import pg from "pg";
import { applyMigrations } from "../lib/db/migrate";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (use the Supabase session pooler, port 5432, for migrations).");
  process.exit(1);
}
const client = new pg.Client({ connectionString: url, ssl: url.includes("localhost") ? undefined : { rejectUnauthorized: false } });
await client.connect();
const q = { query: async (sql: string, params: unknown[] = []) => ({ rows: (await client.query(sql, params)).rows }) };
const applied = await applyMigrations(q, async (sql) => {
  await client.query(sql);
});
console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
await client.end();
