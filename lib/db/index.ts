import "server-only";
import { env } from "../env";
import { applyMigrations } from "./migrate";
import type { Db, Queryable, Row } from "./types";

export type { Db, Queryable, Row } from "./types";

/**
 * Database access.
 * - Live / Supabase: DATABASE_URL (Supabase pooler connection string) via node-postgres.
 * - Local test mode: embedded PGlite (real Postgres compiled to WASM) persisted under .data/,
 *   or in-memory for automated tests. The same SQL migrations run on both.
 */
const g = globalThis as unknown as { __glowleafDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  if (!g.__glowleafDb) {
    g.__glowleafDb = createDb().catch((e) => {
      g.__glowleafDb = undefined;
      throw e;
    });
  }
  return g.__glowleafDb;
}

/** Tests: drop the cached instance so the next getDb() starts a fresh database. */
export async function resetDbForTests(): Promise<void> {
  const cur = g.__glowleafDb;
  g.__glowleafDb = undefined;
  if (cur) await (await cur).close().catch(() => undefined);
}

async function createDb(): Promise<Db> {
  const e = env();
  // On Vercel without DATABASE_URL, PGlite lives in /tmp (ephemeral per instance; demo only).
  const pgliteDir = e.PGLITE_MEMORY === "1" ? null : process.env.VERCEL ? `${(await import("node:os")).tmpdir()}/glowleaf-pglite` : e.PGLITE_DIR;
  const db = e.DATABASE_URL ? await createPostgres(e.DATABASE_URL) : await createPglite(pgliteDir);
  // Env timing values are the initial defaults until a manager changes them in Settings.
  const reminder = Math.min(e.REMINDER_INTERVAL_MINUTES, e.RESOLUTION_TIMEOUT_MINUTES - 1);
  await db.query(
    `update app_settings set reminder_interval_minutes = $1, resolution_timeout_minutes = $2, test_mode = $3
     where id = 1 and not exists (select 1 from audit_logs where action = 'SETTINGS_UPDATED')`,
    [reminder, e.RESOLUTION_TIMEOUT_MINUTES, e.APP_MODE === "test"],
  );
  return db;
}

async function createPglite(dir: string | null): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) {
    const fs = await import("node:fs");
    fs.mkdirSync(dir, { recursive: true });
  }
  const pg = dir ? await PGlite.create(dir) : await PGlite.create();
  // PGlite is a single connection with its own internal mutex: queries and transactions are
  // serialised. Code inside tx() must use the transaction handle it receives (never getDb()).
  const plain: Queryable = {
    async query<T extends Row>(sql: string, params: unknown[] = []) {
      const r = await pg.query<T>(sql, params as unknown[]);
      return { rows: r.rows };
    },
  };
  const db: Db = {
    kind: "pglite",
    query: (sql, params) => plain.query(sql, params),
    tx: <T>(fn: (q: Queryable) => Promise<T>) =>
      pg.transaction(async (t) => {
        const q: Queryable = {
          async query<R extends Row>(sql: string, params: unknown[] = []) {
            const r = await t.query<R>(sql, params as unknown[]);
            return { rows: r.rows };
          },
        };
        return fn(q);
      }) as Promise<T>,
    close: () => pg.close(),
  };
  await applyMigrations(plain, async (sql) => {
    await pg.exec(sql);
  });
  return db;
}

async function createPostgres(url: string): Promise<Db> {
  const { Pool, types } = await import("pg");
  // int8 (bigint counts) -> number; numeric stays string (converted to paise in code).
  types.setTypeParser(20, (v: string) => Number(v));
  types.setTypeParser(1082, (v: string) => v); // DATE stays YYYY-MM-DD
  const pool = new Pool({ connectionString: url, max: 5, ssl: url.includes("localhost") ? undefined : { rejectUnauthorized: false } });
  const db: Db = {
    kind: "postgres",
    async query<T extends Row>(sql: string, params: unknown[] = []) {
      const r = await pool.query(sql, params);
      return { rows: r.rows as T[] };
    },
    async tx<T>(fn: (q: Queryable) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const q: Queryable = {
          async query<R extends Row>(sql: string, params: unknown[] = []) {
            const r = await client.query(sql, params);
            return { rows: r.rows as R[] };
          },
        };
        const out = await fn(q);
        await client.query("commit");
        return out;
      } catch (err) {
        await client.query("rollback").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
  return db;
}
