export type Row = Record<string, unknown>;

export interface Queryable {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queryable {
  /** Run fn in a single transaction. Code inside fn must only use the handle it is given. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  readonly kind: "pglite" | "postgres";
  close(): Promise<void>;
}
