import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, ShieldCheck } from "lucide-react";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { getInvitationDetail } from "@/services/dashboard/queries";
import { decisionLabel, decisionTone, listManagerDecisions } from "@/services/dashboard/manager-decisions";
import { formatINR, toPaiseOrNull } from "@/lib/money";
import { fmtDate, fmtDateTime, humanize } from "@/lib/format";
import { Avatar, KV, PageHeading, Panel, StatusBadge } from "@/components/ui/bits";
import { EscalationDecision } from "@/components/ui/actions";

export const dynamic = "force-dynamic";

export default async function InvitationDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const d = await getInvitationDetail(db, scope, id);
  const mgr = d ? await listManagerDecisions(db, scope, { invitationId: d.inv.id }) : [];
  if (!d) notFound();
  const i = d.inv;
  const canDecide = scope.admin || (d.raw.manager_email as string).toLowerCase() === scope.email;
  return (
    <>
      <PageHeading eyebrow={`${i.inviteId} · ${i.campaign}`} title="Every conversation, clear" subtitle="Full email thread, AI reading, rule decisions and audit trail." action={<Link className="button secondary" href="/invitations">All invitations</Link>} />
      <div className="detail-grid">
        <div className="stack">
          <Panel title="Creator and brief">
            <div className="panel-body">
              <div className="drawer-creator">
                <Avatar name={i.creatorName} size="large-avatar" />
                <div><h3>{i.creatorName}</h3><p>{i.creatorEmail} · {i.creatorExternalId} · {i.niche}</p></div>
                <StatusBadge status={i.status} reason={i.statusReason} />
              </div>
              {i.doNotContact ? <div className="blocked-message" style={{ marginTop: 14 }}><div><strong>Creator opted out</strong><p>No further emails will be sent to this address.</p></div></div> : null}
              <div className="detail-budget">
                <div><small>Standard fee</small><strong>{formatINR(i.standardFee)}</strong></div>
                <div><small>Approved maximum</small><strong>{formatINR(i.maxFee)}</strong></div>
                <div><small>Current offer</small><strong>{formatINR(i.currentOffer)}</strong></div>
                <div><small>Requested</small><strong>{formatINR(i.requestedFee)}</strong></div>
                <div><small>Confirmed</small><strong>{i.status === "CONFIRMED" ? formatINR(i.confirmedFee) : "-"}</strong></div>
                <ShieldCheck size={22} color="#5f9a6a" aria-label="Fee ceiling enforced" />
              </div>
              <div className="kv-grid" style={{ padding: "18px 0 0" }}>
                <KV label="Campaign">{i.campaign}</KV>
                <KV label="Product">{(d.campaign?.product_name_optional as string) ?? "Not specified"}</KV>
                <KV label="Deliverables">{i.deliverables}</KV>
                <KV label="Posting deadline">{fmtDate(i.postDeadline)}</KV>
                <KV label="Counteroffers used">{i.counterofferCount}/1</KV>
                <KV label="Clarifications used">{i.clarificationCount}/1</KV>
                <KV label="Reminders sent">{i.reminderCount}/1</KV>
                <KV label="Outreach deadline">{fmtDateTime(i.resolutionDueAt)}</KV>
                <KV label="Delivery">{humanize(i.deliveryState)}</KV>
                <KV label="Manager">{d.raw.manager_email as string}</KV>
              </div>
            </div>
          </Panel>

          <Panel title="Email thread" count={d.emails.length} subtitle="Inbound and outbound, in order. Creator text is shown as received (sanitised).">
            <div className="panel-body">
              {d.emails.length === 0 ? <p className="tiny muted">No emails yet.</p> : (
                <div className="email-thread">
                  {d.emails.map((m) => (
                    <div key={m.id as string} className={`email-message ${m.direction === "INBOUND" ? "inbound" : "outbound"}`}>
                      <span className="email-meta">
                        <span>{m.direction === "INBOUND" ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />} {m.direction === "INBOUND" ? `From ${m.sender}` : `To ${m.recipient}`} · {humanize(m.message_type as string)}</span>
                        <span>{fmtDateTime((m.sent_at ?? m.received_at) as Date)} {m.delivery_status ? `· ${m.delivery_status}` : ""} {m.processing_status !== "NONE" ? `· ${humanize(m.processing_status as string)}` : ""}</span>
                      </span>
                      <strong>{m.subject as string}</strong>
                      <pre>{(m.direction === "INBOUND" ? (m.latest_reply_text ?? m.body_text) : m.body_text) as string}</pre>
                      {m.quarantine_reason ? <p className="tiny" style={{ color: "#a0574c" }}>{m.quarantine_reason as string}</p> : null}
                    </div>
                  ))}
                </div>
              )}
              {d.outbox.length ? <div className="notice warn" style={{ marginTop: 12 }}>{d.outbox.map((o) => <div key={o.id as string}>{humanize(o.message_type as string)} to {o.recipient as string}: {o.status as string}{o.last_error ? ` (${o.last_error})` : ""}</div>)}</div> : null}
            </div>
          </Panel>

          {mgr.length ? (
            <Panel title="Manager decisions" count={mgr.length} subtitle="Answers on this invitation's escalation, by email from the roster manager or on the dashboard">
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Received</th><th>From</th><th>Via</th><th>Manager wrote</th><th>Read as</th><th>Result</th></tr></thead>
                  <tbody>
                    {mgr.map((m) => (
                      <tr key={m.id}>
                        <td className="tiny">{fmtDateTime(m.createdAt)}</td>
                        <td className="tiny">{m.fromEmail}</td>
                        <td className="tiny">{m.via === "EMAIL" ? "Email" : "Dashboard"}</td>
                        <td className="tiny" style={{ whiteSpace: "normal", maxWidth: 240 }}>“{m.replyText.split("\n")[0].slice(0, 140)}”</td>
                        <td className="tiny">{decisionLabel(m.parsed)}</td>
                        <td><span className={`status ${decisionTone(m)}`}><span />{m.outcome}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
          <Panel title="Negotiation timeline" count={d.negotiations.length} subtitle="What the AI extracted, and what the rule engine decided">
            {d.negotiations.length === 0 ? <div className="empty-state"><p>No creator replies processed yet.</p></div> : (
              <div className="table-scroll"><table>
                <thead><tr><th>When</th><th>AI intent</th><th>Requested</th><th>Offered</th><th>Decision</th><th>Rule</th><th>Status</th></tr></thead>
                <tbody>{d.negotiations.map((n) => {
                  const x = n.extraction as { confidence?: number; requested_terms?: string[]; reasoning_summary?: string; provider?: string } | null;
                  return (
                    <tr key={n.id as string}>
                      <td>{fmtDateTime(n.created_at as Date)}</td>
                      <td>{n.extracted_intent as string}{x?.confidence !== undefined ? <span className="max-fee">confidence {Math.round((x.confidence ?? 0) * 100)}% · {x?.provider ?? ""}</span> : null}{x?.requested_terms?.length ? <span className="max-fee">terms: {x.requested_terms.join("; ")}</span> : null}</td>
                      <td className="fee">{formatINR(toPaiseOrNull(n.creator_requested_fee as string | null))}</td>
                      <td className="fee">{formatINR(toPaiseOrNull(n.system_offered_fee as string | null))}</td>
                      <td><b>{humanize(n.decision as string)}</b><span className="max-fee" style={{ whiteSpace: "normal", maxWidth: 260 }}>{n.reason as string}</span></td>
                      <td className="mono tiny">{n.rule_triggered as string}</td>
                      <td>{humanize(n.previous_status as string)} → {humanize(n.new_status as string)}</td>
                    </tr>);
                })}</tbody>
              </table></div>
            )}
          </Panel>

          <Panel title="Audit history" count={d.audit.length}>
            <ul className="timeline">{d.audit.map((a) => (
              <li key={a.id as string}><time>{fmtDateTime(a.created_at as Date)}</time><div><b>{humanize(a.action as string)}</b> <span className="muted">· {a.actor_type as string}{a.actor ? ` (${a.actor})` : ""}</span>{a.reason ? <div className="tiny muted">{a.reason as string}</div> : null}{a.new_value ? <div className="tiny mono muted" style={{ whiteSpace: "normal", wordBreak: "break-all" }}>{JSON.stringify(a.new_value).slice(0, 220)}</div> : null}</div></li>
            ))}</ul>
          </Panel>
        </div>

        <div className="stack">
          {d.escalations.map((e) => (
            <Panel key={e.id as string} title={`Escalation · ${humanize(e.escalation_type as string)}`} subtitle={`${humanize(e.status as string)} · ${fmtDateTime(e.created_at as Date)}`}>
              <div className="panel-body">
                {((e.requested_terms as string[]) ?? []).map((t) => <span key={t} className="term-tag">{t}</span>)}
                <p className="tiny" style={{ margin: "8px 0" }}>{e.reason as string}</p>
                {e.fee_exceeds_max ? <div className="notice bad">Requested fee {formatINR(toPaiseOrNull(e.requested_fee as string | null))} is above the approved maximum {formatINR(i.maxFee)}.</div> : null}
                {e.manager_response ? <div className="notice info">Manager: {e.manager_response as string}</div> : null}
                {["PENDING", "CLARIFICATION_REQUESTED"].includes(e.status as string) ? <EscalationDecision escalationId={e.id as string} maxFee={formatINR(i.maxFee)} canDecide={canDecide} /> : null}
              </div>
            </Panel>
          ))}
          <Panel title="Deliverables" count={d.deliverables.length}>
            <div className="panel-body">
              {d.deliverables.length === 0 ? <p className="tiny muted">Created when the deal is confirmed.</p> : d.deliverables.map((x) => (
                <div key={x.id as string} style={{ marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><b className="tiny">{humanize(x.deliverable_type as string)} · {Math.min(Number(x.submitted_quantity), Number(x.quantity))}/{x.quantity as number}</b><span className="asset-status"><span />{humanize(x.status as string)}</span></div>
                  <div className="bar" style={{ marginTop: 6 }}><span style={{ width: `${Math.min(100, (Number(x.submitted_quantity) / Number(x.quantity)) * 100)}%` }} /></div>
                  {d.evidence.filter((ev) => ev.deliverable_id === x.id).map((ev) => <a key={ev.id as string} className="content-url" href={ev.url as string} target="_blank" rel="noopener noreferrer nofollow">{ev.url as string}</a>)}
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="Scheduled jobs" count={d.jobs.length}>
            <ul className="timeline">{d.jobs.map((j) => <li key={j.id as string}><time>{fmtDateTime(j.scheduled_at as Date)}</time><div><b>{humanize(j.job_type as string)}</b> <span className="muted">· {j.status as string}</span>{j.last_error ? <div className="tiny muted">{j.last_error as string}</div> : null}</div></li>)}</ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
