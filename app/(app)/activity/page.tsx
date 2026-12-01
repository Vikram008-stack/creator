import Link from "next/link";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { listActivity } from "@/services/dashboard/queries";
import { fmtDateTime, humanize } from "@/lib/format";
import { PageHeading, Panel } from "@/components/ui/bits";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const a = await listActivity(db, scope, 300);
  return (
    <>
      <PageHeading eyebrow="Activity & audit" title="Everything that happened" subtitle="Uploads, emails, AI readings, rule decisions, reminders, escalations and summaries, in order." />
      {scope.admin ? (
        <div className="grid-3">
          <Panel title="Quarantined / late emails" count={a.quarantined.length} subtitle="Unknown senders, unmatched replies, late or failed processing">
            <ul className="timeline">{a.quarantined.length === 0 ? <li><span /><span className="tiny muted">None</span></li> : a.quarantined.map((m) => <li key={m.id as string}><time>{fmtDateTime((m.received_at ?? m.created_at) as Date)}</time><div><b>{m.sender as string}</b> · {humanize(m.processing_status as string)}<div className="tiny muted">{m.subject as string}</div><div className="tiny" style={{ color: "#a0574c" }}>{m.quarantine_reason as string}</div></div></li>)}</ul>
          </Panel>
          <Panel title="Failed jobs (dead letter)" count={a.failedJobs.length}>
            <ul className="timeline">{a.failedJobs.length === 0 ? <li><span /><span className="tiny muted">None</span></li> : a.failedJobs.map((j) => <li key={j.id as string}><time>{fmtDateTime(j.created_at as Date)}</time><div><b>{humanize(j.job_type as string)}</b> {j.external_invite_id as string}<div className="tiny muted">{j.last_error as string}</div></div></li>)}</ul>
          </Panel>
          <Panel title="Delivery failures" count={a.failedEmails.length}>
            <ul className="timeline">{a.failedEmails.length === 0 ? <li><span /><span className="tiny muted">None</span></li> : a.failedEmails.map((o) => <li key={o.id as string}><time>{fmtDateTime(o.created_at as Date)}</time><div><b>{humanize(o.message_type as string)}</b> → {o.recipient as string} · {o.status as string}<div className="tiny muted">{o.last_error as string}</div></div></li>)}</ul>
          </Panel>
        </div>
      ) : null}
      <Panel title="Audit trail" count={a.audit.length}>
        <ul className="timeline">{a.audit.map((e) => (
          <li key={e.id as string}>
            <time>{fmtDateTime(e.created_at as Date)}</time>
            <div>
              <b>{humanize(e.action as string)}</b>{e.external_invite_id ? <> · <Link className="invite-id" href={`/invitations/${e.invitation_id}`}>{e.external_invite_id as string}</Link></> : null} <span className="muted">· {e.actor_type as string}{e.actor ? ` (${e.actor})` : ""}</span>
              {e.reason ? <div className="tiny muted">{e.reason as string}</div> : null}
              {e.new_value ? <div className="tiny mono muted" style={{ whiteSpace: "normal", wordBreak: "break-all" }}>{JSON.stringify(e.new_value).slice(0, 240)}</div> : null}
            </div>
          </li>))}</ul>
      </Panel>
    </>
  );
}
