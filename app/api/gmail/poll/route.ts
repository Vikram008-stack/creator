import { api } from "@/lib/http";
import { pollGmailInbox } from "@/lib/google/poll";
import { runAll } from "@/lib/jobs/runner";

/** "Check inbox now" from Settings (otherwise the cron polls every minute). */
export const POST = api(async ({ db }) => {
  const r = await pollGmailInbox(db, { force: true });
  await runAll(db);
  return r ?? { note: "Gmail polling is only active in live mode with Gmail connected." };
}, { perMinute: 6 });
