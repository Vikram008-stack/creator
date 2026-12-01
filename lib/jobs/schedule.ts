import type { Queryable } from "@/lib/db/types";

export type JobType = "SEND_OUTREACH" | "OUTREACH_REMINDER" | "OUTREACH_TIMEOUT" | "DELIVERABLE_DEADLINE" | "PROCESS_INBOUND" | "SUMMARY_CHECK" | "APPROVAL_DIGEST";

export async function scheduleJob(
  q: Queryable,
  j: { type: JobType; scheduledAt: Date; idempotencyKey: string; invitationId?: string | null; campaignId?: string | null; uploadId?: string | null; payload?: Record<string, unknown> },
): Promise<boolean> {
  const r = await q.query(
    `insert into scheduled_jobs (job_type, scheduled_at, idempotency_key, invitation_id, campaign_id, upload_id, payload)
     values ($1, $2, $3, $4, $5, $6, $7) on conflict (idempotency_key) do nothing returning id`,
    [j.type, j.scheduledAt, j.idempotencyKey, j.invitationId ?? null, j.campaignId ?? null, j.uploadId ?? null, JSON.stringify(j.payload ?? {})],
  );
  return r.rows.length > 0;
}

export async function cancelInvitationJobs(q: Queryable, invitationId: string, types: JobType[], reason: string): Promise<number> {
  const r = await q.query(
    `update scheduled_jobs set status = 'CANCELLED', last_error = $3, completed_at = now()
     where invitation_id = $1 and job_type = any($2::text[]) and status in ('PENDING') returning id`,
    [invitationId, types, reason],
  );
  return r.rows.length;
}

/** Cancel queued (not yet sent) creator emails for an invitation, e.g. a reminder after a reply. */
export async function cancelPendingCreatorEmails(q: Queryable, invitationId: string, messageTypes: string[] | null, reason: string): Promise<number> {
  const r = await q.query(
    `update email_outbox set status = 'CANCELLED', last_error = $3
     where invitation_id = $1 and audience = 'CREATOR' and status = 'PENDING' and ($2::text[] is null or message_type = any($2::text[])) returning id`,
    [invitationId, messageTypes, reason],
  );
  return r.rows.length;
}
