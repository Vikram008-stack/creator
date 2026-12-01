import fs from "node:fs";
import path from "node:path";
import type { Queryable } from "./types";

export function migrationFiles(): Array<{ version: string; sql: string }> {
  const dir = path.join(process.cwd(), "supabase", "migrations");
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ version: f.replace(/\.sql$/, ""), sql: fs.readFileSync(path.join(dir, f), "utf8") }));
}

/** Apply pending migrations in order. `exec` runs a multi-statement script. */
export async function applyMigrations(q: Queryable, exec: (sql: string) => Promise<void>): Promise<string[]> {
  await exec("create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await q.query<{ version: string }>("select version from schema_migrations")).rows.map((r) => r.version));
  const applied: string[] = [];
  for (const m of migrationFiles()) {
    if (done.has(m.version)) continue;
    await exec(m.sql);
    await q.query("insert into schema_migrations(version) values ($1) on conflict do nothing", [m.version]);
    applied.push(m.version);
  }
  return applied;
}
