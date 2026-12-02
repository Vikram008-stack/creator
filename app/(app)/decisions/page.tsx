import Link from "next/link";
import { Clock, Mail, MonitorCheck, ShieldX, ThumbsDown, ThumbsUp } from "lucide-react";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { fmtDateTime, humanize } from "@/lib/format";
import { Avatar, Empty, PageHeading, Panel, StatCard } from "@/components/ui/bits";
import { decisionLabel, decisionTone, listManagerDecisions } from "@/services/dashboard/manager-decisions";

export const dynamic = "force-dynamic";

const FILTERS = [
  { key: "all", label: "All replies" },
  { key: "email", label: "By email" },
  { key: "dashboard", label: "On dashboard" },
  { key: "rejected", label: "Not accepted" },
] as const;

/** Every manager answer on an escalation, accounted for separately. */
export default async function ManagerDecisionsPage({ searchParams }: { searchParams: Promise<{ f?: string }> }) {
  const { f } = await searchParams;
  const filter = FILTERS.some((x) => x.key === f) ? (f as (typeof FILTERS)[number]["key"]) : "all";
  const s = await requirePageSession();
  const db = await getDb();
  const all = await listManagerDecisions(db, scopeOf(s));
  const rows = all.filter((r) => (filter === "email" ? r.via === "EMAIL" : filter === "dashboard" ? r.via === "DASHBOARD" : filter === "rejected" ? !r.accepted : true));
  const accepted = all.filter((r) => r.accepted);
  const yes = accepted.filter((r) => r.parsed === "YES" || r.parsed === "APPROVE_TERMS").length;
  const no = accepted.filter((r) => r.parsed === "NO" || r.parsed === "REJECT_TERMS").length;
  const clarify = accepted.filter((r) => r.parsed === "REQUEST_CLARIFICATION").length;
  const byEmail = all.filter((r) => r.via === "EMAIL").length;
  const notAccepted = all.length - accepted.length;
  const times = accepted.map((r) => r.minutesToDecide).filter((m): m is number => m !== null);
  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;

  return (
    <>
      <PageHeading
        eyebrow="Manager decisions"
        title="Every answer the manager gave"
        subtitle="Replies to ESCALATION emails from the manager address in the roster, and decisions made on the dashboard. Unreadable replies and replies from any other address are recorded too."
      />
      <div className="kpi-grid">
        <StatCard label="Manager replies" value={String(all.length).padStart(2, "0")} icon={<Mail size={15} />} tone="pink" footer={<>{byEmail} by email · {all.length - byEmail} on dashboard</>} />
        <StatCard label="Approved (YES)" value={String(yes).padStart(2, "0")} icon={<ThumbsUp size={15} />} tone="green" footer={<>Creator asked to confirm</>} />
        <StatCard label="Rejected (NO)" value={String(no).padStart(2, "0")} icon={<ThumbsDown size={15} />} footer={<>Standard brief re-offered</>} />
        <StatCard label="Clarification asked" value={String(clarify).padStart(2, "0")} icon={<MonitorCheck size={15} />} footer={<>Creator asked to explain</>} />
        <StatCard label="Not accepted" value={String(notAccepted).padStart(2, "0")} icon={<ShieldX size={15} />} tone="orange" footer={<>Unreadable, wrong sender or above the cap</>} />
        <StatCard label="Time to decide" value={avg === null ? "-" : avg < 60 ? `${avg} min` : `${(avg / 60).toFixed(1)} h`} icon={<Clock size={15} />} footer={<>Average, escalation raised → answer</>} />
      </div>

      <div className="table-tabs" style={{ margin: "8px 0 16px", padding: 0 }}>
        {FILTERS.map((x) => (
          <Link key={x.key} href={`/decisions?f=${x.key}`} className={filter === x.key ? "selected" : ""}>
            {x.label}
          </Link>
        ))}
      </div>

      <Panel title="Manager decisions" count={rows.length}>
        {rows.length === 0 ? (
          <Empty title="No manager decisions yet">When an escalation is raised, the manager in the roster gets an ESCALATION email. Their YES / NO reply appears here.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Received</th><th>Invite</th><th>Creator</th><th>Escalation</th><th>From</th><th>Via</th><th>Manager wrote</th><th>Read as</th><th>Time to decide</th><th className="status-cell">Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="tiny">{fmtDateTime(r.createdAt)}</td>
                    <td>{r.invitationId ? <Link className="invite-id" href={`/invitations/${r.invitationId}`}>{r.inviteId}</Link> : r.inviteId}</td>
                    <td><div className="creator-cell"><Avatar name={r.creatorName} /><div className="creator-text"><strong>{r.creatorName}</strong><small>{r.campaign}</small></div></div></td>
                    <td style={{ whiteSpace: "normal", minWidth: 170 }}>
                      {r.escalationType ? humanize(r.escalationType) : "-"}
                      {r.requestedTerms.length ? <span className="max-fee">{r.requestedTerms.join("; ")}</span> : null}
                    </td>
                    <td className="tiny">
                      {r.fromEmail}
                      {r.managerEmail && r.fromEmail !== r.managerEmail ? <span className="max-fee">roster manager: {r.managerEmail}</span> : null}
                    </td>
                    <td><span className={`status ${r.via === "EMAIL" ? "status-negotiating" : "status-escalated"}`}><span />{r.via === "EMAIL" ? "Email" : "Dashboard"}</span></td>
                    <td className="tiny" style={{ whiteSpace: "normal", minWidth: 160, maxWidth: 260 }}>“{r.replyText.split("\n")[0].slice(0, 160)}”</td>
                    <td className="tiny">{decisionLabel(r.parsed)}</td>
                    <td className="tiny">{r.minutesToDecide === null ? "-" : r.minutesToDecide < 60 ? `${r.minutesToDecide} min` : `${(r.minutesToDecide / 60).toFixed(1)} h`}</td>
                    <td className="status-cell">
                      <span className="status-note">
                        <span className={`status ${decisionTone(r)}`}><span />{humanize(r.outcome.split(" - ")[0])}</span>
                        {r.detail ? <small>{r.detail.slice(0, 120)}</small> : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
