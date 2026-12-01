import "server-only";
import { NextResponse } from "next/server";
import { clientKey, HttpError, jsonError, rateLimit, requireApiSession, requireSameOrigin } from "@/lib/auth/api";
import { scopeOf, type Scope, type Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import type { Db } from "@/lib/db/types";

type Ctx<P> = { params: Promise<P> };

/** Authenticated JSON route wrapper: session, same-origin check for writes, rate limit, errors. */
export function api<P = Record<string, string>>(
  fn: (args: { req: Request; db: Db; session: Session; scope: Scope; params: P }) => Promise<unknown>,
  opts: { perMinute?: number } = {},
) {
  return async (req: Request, ctx: Ctx<P>) => {
    try {
      if (req.method !== "GET") requireSameOrigin(req);
      rateLimit(`${clientKey(req)}:${new URL(req.url).pathname}`, opts.perMinute ?? 120);
      const session = await requireApiSession();
      const db = await getDb();
      const params = ctx?.params ? await ctx.params : ({} as P);
      const out = await fn({ req, db, session, scope: scopeOf(session), params });
      return out instanceof NextResponse ? out : NextResponse.json(out);
    } catch (e) {
      return jsonError(e);
    }
  };
}

export function notFound(what = "Not found"): never {
  throw new HttpError(404, what);
}
