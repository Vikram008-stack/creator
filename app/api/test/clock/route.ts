import { z } from "zod";
import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { advanceClock, resetClock } from "@/services/simulation/simulation-service";
import { testToolsEnabled } from "@/lib/env";
import { runAll } from "@/lib/jobs/runner";

const Body = z.object({ action: z.enum(["advance", "reset", "run"]), minutes: z.number().int().optional() });

export const POST = api(async ({ req, db, scope }) => {
  if (!testToolsEnabled()) throw new HttpError(404, "Not available");
  const b = Body.safeParse(await req.json().catch(() => null));
  if (!b.success) throw new HttpError(400, "Invalid request");
  if (b.data.action === "reset") {
    await resetClock(db, scope.email);
    return { ok: true };
  }
  if (b.data.action === "run") return runAll(db);
  try {
    return await advanceClock(db, b.data.minutes ?? 0, scope.email);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
});
