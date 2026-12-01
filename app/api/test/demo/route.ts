import { api } from "@/lib/http";
import { HttpError } from "@/lib/auth/api";
import { runDemoScenario } from "@/services/simulation/simulation-service";
import { testToolsEnabled } from "@/lib/env";

export const maxDuration = 60;

/** TEST MODE ONLY: upload the 8-creator demo roster and play every scripted reply. */
export const POST = api(async ({ req, db, session }) => {
  if (!testToolsEnabled()) throw new HttpError(404, "Not available");
  const body = (await req.json().catch(() => ({}))) as { playReplies?: boolean };
  return runDemoScenario(db, session.email, { playReplies: body.playReplies !== false });
}, { perMinute: 6 });
