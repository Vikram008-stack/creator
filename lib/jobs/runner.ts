import "server-only";
import type { Db, Row } from "@/lib/db/types";
import { audit, logEvent } from "@/lib/audit";
import { addMinutes, now as clockNow } from "@/lib/clock";
import { enqueueInitialOutreach, enqueueReminder, resolveTimeout } from "@/services/outreach/outreach-service";
import { drainOutbox } from "@/services/outreach/outbox-drain";
import { markOverdue } from "@/services/deliverables/deliverable-service";
import { processWebhookEvent } from "@/services/inbound/inbound-service";
import { maybeSendSummary } from "@/services/summary/summary-service";
import { pollGmailInbox } from "@/lib/google/poll";
import { sendApprovalDigest } from "@/services/approvals/approval-service";

const LEASE_MINUTES = 5;

type Handler = (db: Db, job: Row) => Promise<string>;
const HANDLERS: Record<string, Handler> = {
  SEND_OUTREACH: (db, j) => enqueueInitialOutreach(db, j.invitation_id as string),
  OUTREACH_REMINDER: (db, j) => enqueueReminder(db, j.invitation_id as string),
  OUTREACH_TIMEOUT: (db, j) => resolveTimeout(db, j.invitation_id as string),
  DELIVERABLE_DEADLINE: async (db, j) => `${await markOverdue(db, j.invitation_id as string)} overdue`,
  PROCESS_INBOUND: (db, j) => processWebhookEvent(db, (j.payload as { webhookEventId: string }).webhookEventId),
  APPROVAL_DIGEST: (db, j) => sendApprovalDigest(db, (j.payload as { manager: string }).manager),
  SUMMARY_CHECK: async (db, j) => {
    const r = await db.tx(async (q) => maybeSendSummary(q, j.upload_id as string, await clockNow(q)));
    return `summaries sent: ${r.sent}`;
  },
};

/**
 * Atomically claim due jobs (FOR UPDATE SKIP LOCKED + lease), run them, and record the result.
 * Stale RUNNING jobs whose lease expired are recovered. Failures retry with backoff, then FAILED
 * (dead letter, visible on the Activity page).
 */
export async function runDueJobs(db: Db, limit = 25, types: string[] | null = null): Promise<{ claimed: number; done: number; failed: number }> {
  const t = await clockNow(db);
  const jobs = await db.tx(async (q) =>
    (
      await q.query(
        `update scheduled_jobs set status = 'RUNNING', attempts = attempts + 1, locked_until = $1
         where id in (
           select id from scheduled_jobs
           where ((status = 'PENDING' and scheduled_at <= $2) or (status = 'RUNNING' and locked_until < $2))
             and ($4::text[] is null or job_type = any($4::text[]))
           order by scheduled_at limit $3 for update skip locked)
         returning *`,
        [addMinutes(t, LEASE_MINUTES), t, limit, types],
      )
    ).rows,
  );
  let done = 0, failed = 0;
  for (const job of jobs) {
    const handler = HANDLERS[job.job_type as string];
    try {
      if (!handler) throw new Error(`No handler for ${job.job_type}`);
      const result = await handler(db, job);
      await db.query("update scheduled_jobs set status = 'DONE', completed_at = now(), last_error = $2, locked_until = null where id = $1", [job.id, result.slice(0, 300)]);
      done += 1;
    } catch (e) {
      const err = (e as Error).message ?? String(e);
      const attempts = Number(job.attempts);
      const final = attempts >= Number(job.max_attempts);
      const t2 = await clockNow(db);
      await db.query("update scheduled_jobs set status = $2, last_error = $3, locked_until = null, scheduled_at = $4 where id = $1", [job.id, final ? "FAILED" : "PENDING", err.slice(0, 500), final ? job.scheduled_at : addMinutes(t2, 2 ** Math.min(attempts, 4))]);
      await audit(db, { invitationId: (job.invitation_id as string) ?? null, actorType: "SCHEDULER", action: final ? "JOB_FAILED" : "JOB_RETRY_SCHEDULED", newValue: { job: job.job_type, attempts }, reason: err.slice(0, 300) });
      logEvent(final ? "error" : "warn", "job_failed", { job: job.id, type: job.job_type, attempts, error: err });
      failed += 1;
    }
  }
  return { claimed: jobs.length, done, failed };
}

/** Run jobs and drain the outbox until quiet (bounded). Used by cron, webhooks and the test lab. */
export async function runAll(db: Db, maxRounds = 8, types: string[] | null = null): Promise<{ jobs: number; emails: number; failures: number }> {
  let jobs = 0, emails = 0, failures = 0;
  // Live Gmail mode: pick up creator/manager replies from the connected inbox (throttled, ~every 40 s).
  await pollGmailInbox(db).catch((e) => logEvent("error", "gmail_poll_crashed", { error: (e as Error).message }));
  for (let i = 0; i < maxRounds; i += 1) {
    const j = await runDueJobs(db, 25, i === 0 ? types : null);
    const o = await drainOutbox(db);
    jobs += j.done;
    emails += o.sent;
    failures += j.failed + o.failed;
    if (j.claimed === 0 && o.sent + o.failed + o.cancelled === 0) break;
  }
  return { jobs, emails, failures };
}
