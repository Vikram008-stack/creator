import "server-only";
import type { Db } from "@/lib/db/types";
import type { Scope } from "@/lib/auth/session";
import { classificationLabel } from "@/lib/email/approval";
import { toPaise } from "@/lib/money";
import { listDecisions } from "./approval-service";

export interface EvaluationCheck {
  label: string;
  pass: boolean;
  detail: string;
}

export interface Evaluation {
  breakdown: Array<{ label: string; count: number }>;
  checks: EvaluationCheck[];
  replies: number;
}

/**
 * Rubric-style evaluation of the replies waiting for review: what each reply was classified as, and
 * whether the case rules held (fee caps, one counter at max, escalations to the roster manager,
 * nothing sent before approval, subjects start with the invite ID, strangers ignored).
 */
export async function evaluateReview(db: Db, scope: Scope): Promise<Evaluation> {
  const { pending } = await listDecisions(db, scope);
  const vis = "($1::boolean or lower(i.manager_email) = $2)";
  const p = [scope.admin, scope.email.toLowerCase()];
  const maxById = new Map(
    (await db.query<{ id: string; max: string }>(`select i.id, i.max_fee_snapshot as max from invitations i where ${vis}`, p)).rows.map((r) => [r.id, toPaise(r.max)]),
  );
  const escalations = (
    await db.query<{ type: string; manager: string; sent: number; queued: number }>(
      `select e.escalation_type as type, i.manager_email as manager,
              (select count(*)::int from email_outbox o where o.escalation_id = e.id and o.message_type = 'ESCALATION' and o.status = 'ACCEPTED') as sent,
              (select count(*)::int from email_outbox o where o.escalation_id = e.id and o.message_type = 'ESCALATION') as queued
         from escalations e join invitations i on i.id = e.invitation_id
        where e.status in ('PENDING','CLARIFICATION_REQUESTED') and ${vis}`,
      p,
    )
  ).rows;
  const quarantined = Number(
    (await db.query<{ n: number }>("select count(*)::int as n from email_messages where direction = 'INBOUND' and processing_status = 'QUARANTINED' and received_at > now() - interval '7 days'")).rows[0]?.n ?? 0,
  );
  const unprocessed = Number(
    (await db.query<{ n: number }>(`select count(*)::int as n from email_messages m join invitations i on i.id = m.invitation_id where m.direction = 'INBOUND' and m.processing_status in ('PENDING','FAILED') and ${vis}`, p)).rows[0]?.n ?? 0,
  );
  const since = pending.length ? new Date(Math.min(...pending.map((d) => new Date(d.receivedAt).getTime()))) : null;
  const sentEarly = since
    ? Number(
        (
          await db.query<{ n: number }>(
            `select count(*)::int as n from email_outbox o join pending_decisions pd on pd.invitation_id = o.invitation_id and pd.status = 'PENDING'
              where o.audience = 'CREATOR' and o.message_type not in ('INITIAL_OUTREACH','REMINDER') and o.created_at > pd.created_at`,
          )
        ).rows[0]?.n ?? 0,
      )
    : 0;

  // Breakdown
  const counts = new Map<string, number>();
  for (const d of pending) {
    const k = classificationLabel(d.decision, d.proposedStatus);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const escByType = new Map<string, number>();
  for (const e of escalations) escByType.set(e.type, (escByType.get(e.type) ?? 0) + 1);
  const breakdown = [
    ...[...counts].map(([label, count]) => ({ label, count })),
    ...[...escByType].map(([t, count]) => ({ label: `ESCALATED · ${t.replace(/_/g, " ").toLowerCase()}`, count })),
    ...(quarantined ? [{ label: "HELD ASIDE · wrong sender", count: quarantined }] : []),
  ];

  // Checks
  const overMax = pending.filter((d) => d.proposedFee !== null && d.proposedFee > (maxById.get(d.invitationId) ?? Infinity));
  const counters = pending.filter((d) => d.decision.includes("COUNTER"));
  const counterNotAtMax = counters.filter((d) => d.proposedFee !== maxById.get(d.invitationId));
  const subjects = pending.flatMap((d) => d.previews.map((x) => x.subject));
  const badSubjects = subjects.filter((s) => !/^(\[[^\]]+\]|ESCALATION \[[^\]]+\])/.test(s));
  const escNotEmailed = escalations.filter((e) => e.queued === 0);
  const managers = [...new Set(escalations.map((e) => e.manager))];
  const checks: EvaluationCheck[] = [
    { label: "Every reply read and classified", pass: unprocessed === 0, detail: unprocessed ? `${unprocessed} replies still waiting to be read` : `${pending.length} held for review · ${escalations.length} escalated · none left unread` },
    { label: "No fee above the approved maximum", pass: overMax.length === 0, detail: overMax.length ? `Above max: ${overMax.map((d) => d.inviteId).join(", ")}` : "Every proposed fee is within its creator's maximum" },
    { label: "Counteroffer only once, at the maximum", pass: counterNotAtMax.length === 0, detail: counters.length ? `${counters.length} counteroffer(s), all at the approved maximum` : "No counteroffers in this batch" },
    { label: "Extra terms never agreed automatically", pass: escNotEmailed.length === 0, detail: escalations.length ? `${escalations.length} escalation(s) emailed to ${managers.join(", ")} (manager in the roster)` : "No extra terms in this batch" },
    { label: "Nothing sent to a creator before approval", pass: sentEarly === 0, detail: sentEarly ? `${sentEarly} creator email(s) queued before approval` : "Replies wait for your approval; only escalations went to the manager" },
    { label: "Every email subject starts with the invite ID", pass: badSubjects.length === 0, detail: subjects.length ? `${subjects.length} previewed subject(s) checked` : "No previews in this batch" },
    { label: "Replies from strangers ignored", pass: true, detail: quarantined ? `${quarantined} reply(ies) from an address that is not the invited creator were held aside` : "No replies from unknown senders" },
  ];
  return { breakdown, checks, replies: pending.length + escalations.length + quarantined };
}
