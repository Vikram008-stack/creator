import type { ReactNode } from "react";
import Link from "next/link";
import { MailPlus, Search, X } from "lucide-react";
import { replyUploadEnabled, testToolsEnabled } from "@/lib/env";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { listEscalations } from "@/services/dashboard/queries";
import { formatINR, toPaise, toPaiseOrNull } from "@/lib/money";
import { fmtDateTime, humanize } from "@/lib/format";
import { Avatar, Empty, PageHeading, Panel, StatusBadge } from "@/components/ui/bits";
import { ApprovalPanel, type ApprovalRow } from "@/components/approvals/ApprovalPanel";
import { listDecisions, type PendingDecisionView } from "@/services/approvals/approval-service";
import { approvalRequired } from "@/lib/settings";
import { classificationLabel } from "@/lib/email/approval";
import { EvaluationPanel } from "@/components/approvals/EvaluationPanel";
import { evaluateReview } from "@/services/approvals/evaluation";
import { decisionLabel, decisionTone, listManagerDecisions } from "@/services/dashboard/manager-decisions";

export const dynamic = "force-dynamic";

type View = "approvals" | "open" | "resolved";
const OPEN = ["PENDING", "CLARIFICATION_REQUESTED"];

/** Escalations in the Deal funnel layout: tabs, search, tables; a row opens its decision panel. */
export default async function EscalationsPage({ searchParams }: { searchParams: Promise<{ focus?: string; view?: string; q?: string }> }) {
  const sp = await searchParams;
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const [rows, decisions, gate, mgr] = await Promise.all([listEscalations(db, scope), listDecisions(db, scope), approvalRequired(db), listManagerDecisions(db, scope)]);
  const evaluation = sp.view === "approvals" || (!sp.view && decisions.pending.length) ? await evaluateReview(db, scope) : null;
  const mailStatus = (e: (typeof rows)[number]) => {
    const st = e.mail_status as string | null;
    // Pill on top, details on their own line underneath (never inside the pill, so nothing overflows).
    const cell = (pill: ReactNode, sub?: string) => (
      <div className="mail-cell">
        {pill}
        {sub ? <small>{sub}</small> : null}
      </div>
    );
    if (st === "ACCEPTED") return cell(<span className="status status-confirmed"><span />Mail sent</span>, `${e.mail_to as string} · ${fmtDateTime(e.mail_sent_at as Date)}`);
    if (st === "PENDING" || st === "SENDING") return cell(<span className="status status-awaiting-reply"><span />Sending…</span>, e.mail_to as string);
    if (st === "FAILED" || st === "BLOCKED") return cell(<span className="status status-declined"><span />Not sent</span>, String(e.mail_error ?? "").slice(0, 80));
    return <span className="muted">No mail</span>;
  };
  const mgrFor = (escId: string) => mgr.filter((m) => m.escalationId === escId); // newest first
  const q = (sp.q ?? "").trim().toLowerCase();
  const match = (...vals: Array<unknown>) => !q || vals.some((v) => String(v ?? "").toLowerCase().includes(q));

  const toRow = (d: PendingDecisionView): ApprovalRow => ({
    id: d.id, inviteId: d.inviteId, invitationId: d.invitationId, creatorName: d.creatorName, creatorEmail: d.creatorEmail, managerEmail: d.managerEmail, receivedAt: d.receivedAt.toISOString(),
    replyText: d.replyText, classification: classificationLabel(d.decision, d.proposedStatus), decision: d.decision, rule: d.rule, reason: d.reason,
    previousStatus: d.previousStatus, proposedStatus: d.proposedStatus, previews: d.previews as ApprovalRow["previews"], emailed: !!d.batchSentAt, status: d.status, result: d.result, decidedBy: d.decidedBy,
  });
  const pending = decisions.pending.filter((d) => match(d.inviteId, d.creatorName, d.creatorEmail, d.replyText, d.reason)).map(toRow);
  const recent = decisions.recent.map(toRow);
  const filtered = rows.filter((e) => match(e.external_invite_id, e.creator_name, e.creator_email, e.campaign_name, e.reason, ...((e.requested_terms as string[]) ?? [])));
  const open = filtered.filter((e) => OPEN.includes(e.status as string));
  const closed = filtered.filter((e) => !OPEN.includes(e.status as string));
  const showApprovals = gate || decisions.pending.length > 0;
  const focusRow = sp.focus ? rows.find((e) => e.id === sp.focus) : undefined;
  const view: View =
    sp.view === "resolved" ? "resolved"
    : sp.view === "open" || !showApprovals ? "open"
    : sp.view === "approvals" ? "approvals"
    : focusRow ? (OPEN.includes(focusRow.status as string) ? "open" : "resolved") // links from ESCALATION emails
    : decisions.pending.length ? "approvals" : "open";
  const qs = (o: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { view, q: sp.q, ...o };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `/escalations?${p.toString()}`;
  };
  const focused = focusRow;

  const table = (list: typeof rows, resolved: boolean) => (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Invite</th><th>Creator</th><th>Campaign</th><th>Type</th><th>Requested terms</th><th>Standard</th><th>Maximum</th><th>Offered</th><th>Requested</th>
            <th>{resolved ? "Outcome" : "Status"}</th><th>Mail to manager</th><th>Manager reply</th><th>Deal</th><th>Raised</th><th />
          </tr>
        </thead>
        <tbody>
          {list.map((e) => {
            const max = toPaise(e.max_fee_snapshot as string);
            const req = toPaiseOrNull(e.requested_fee as string | null);
            const terms = (e.requested_terms as string[]) ?? [];
            const selected = sp.focus === e.id;
            return (
              <tr key={e.id as string} style={selected ? { background: "#fff3fa" } : undefined}>
                <td><Link className="invite-id" href={`/invitations/${e.invitation_id}`}>{e.external_invite_id as string}</Link></td>
                <td>
                  <Link className="row-link" href={qs({ focus: e.id as string })} scroll={false}>
                    <div className="creator-cell"><Avatar name={e.creator_name as string} /><div className="creator-text"><strong>{e.creator_name as string}</strong><small>{e.creator_email as string}</small></div></div>
                  </Link>
                </td>
                <td>{e.campaign_name as string}</td>
                <td>{humanize(e.escalation_type as string)}</td>
                <td style={{ whiteSpace: "normal", minWidth: 160 }}>{terms.length ? terms.map((t) => <span key={t} className="term-tag">{t}</span>) : <span className="muted tiny">see reason</span>}</td>
                <td className="fee">{formatINR(toPaise(e.standard_fee_snapshot as string))}</td>
                <td className="fee">{formatINR(max)}</td>
                <td className="fee">{formatINR(toPaiseOrNull(e.current_offer as string | null))}</td>
                <td className="fee">{formatINR(req)}{req !== null && req > max ? <span className="max-fee">above max</span> : null}</td>
                <td>
                  <span className={`status ${resolved ? (e.status === "APPROVED" || e.status === "RESOLVED" ? "status-confirmed" : "status-declined") : "status-escalated"}`}>
                    <span />{humanize(e.status as string)}
                  </span>
                  {resolved && e.approved_terms ? <span className="max-fee">{e.approved_terms as string}</span> : null}
                </td>
                <td className="tiny" style={{ whiteSpace: "normal", minWidth: 150 }}>{mailStatus(e)}</td>
                <td className="tiny" style={{ whiteSpace: "normal", minWidth: 150 }}>
                  {(() => {
                    const last = mgrFor(e.id as string)[0];
                    if (!last) return <span className="muted">No reply yet</span>;
                    return (
                      <Link href="/decisions" className="row-link mail-cell">
                        <span className={`status ${decisionTone(last)}`}><span />{decisionLabel(last.parsed)}</span>
                        <small>{last.via === "EMAIL" ? `by email · ${last.fromEmail}` : "on dashboard"} · {fmtDateTime(last.createdAt)}</small>
                      </Link>
                    );
                  })()}
                </td>
                <td><StatusBadge status={e.invitation_status as string} /></td>
                <td className="tiny">{fmtDateTime(e.created_at as Date)}</td>
                <td>
                  <Link className="button ghost small" href={qs({ focus: e.id as string })} scroll={false}>
                    View
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const detail = (e: (typeof rows)[number]) => {
    const max = toPaise(e.max_fee_snapshot as string);
    return (
      <section id="decide" className="panel attention-panel" style={{ marginTop: 16, outline: "2px solid #e90083" }}>
        <div className="right-panel-title">
          <Avatar name={e.creator_name as string} />
          <h3>{e.creator_name as string} · <Link href={`/invitations/${e.invitation_id}`}>{e.external_invite_id as string}</Link></h3>
          <span className="orange-count">{humanize(e.status as string)}</span>
          <Link href={qs({ focus: undefined })} scroll={false} className="button ghost small" aria-label="Close" style={{ marginLeft: 8 }}><X size={13} /></Link>
        </div>
        <p>{e.campaign_name as string} · {humanize(e.escalation_type as string)} · raised {fmtDateTime(e.created_at as Date)} · <StatusBadge status={e.invitation_status as string} /></p>
        <div className="grid-2" style={{ marginBottom: 0 }}>
          <div>
            <div className="section-label" style={{ marginTop: 0 }}>Reason</div>
            <p className="tiny">{e.reason as string}</p>
            {e.fee_exceeds_max ? <div className="notice bad" style={{ marginTop: 10 }}>Budget flag: requested fee is above the approved maximum. It cannot be approved.</div> : null}
            <div className="section-label">Original creator message</div>
            <div className="email-message inbound" style={{ borderRadius: 6 }}><pre>{(e.evidence as string) ?? ""}</pre></div>
            {mgrFor(e.id as string).length ? (
              <>
                <div className="section-label">Manager replies ({mgrFor(e.id as string).length}) · <Link href="/decisions">all manager decisions</Link></div>
                {mgrFor(e.id as string).map((m) => (
                  <div key={m.id} className="notice info" style={{ marginBottom: 6 }}>
                    <b>{decisionLabel(m.parsed)}</b> · {m.via === "EMAIL" ? `email from ${m.fromEmail}` : "dashboard"} · {fmtDateTime(m.createdAt)} · {m.outcome}
                    <div className="tiny muted">“{m.replyText.split("\n")[0].slice(0, 160)}”</div>
                  </div>
                ))}
              </>
            ) : null}
            {e.manager_response ? <><div className="section-label">Manager response</div><div className="notice info">{e.manager_response as string} {e.resolved_by ? `· ${e.resolved_by}` : ""}</div></> : null}
          </div>
          <div>
            <div className="section-label" style={{ marginTop: 0 }}>Mail to manager</div>
            <div style={{ marginBottom: 10 }}>{mailStatus(e)}</div>
            <div className="section-label">Decision</div>
            {OPEN.includes(e.status as string) ? (
              <div className="notice info">
                Waiting for the manager&apos;s reply. The manager ({e.manager_email as string}) answers by replying <b>YES</b> (approve what the creator asked for, capped at {formatINR(max)}) or <b>NO</b> to the ESCALATION email. The reply is applied here automatically.
              </div>
            ) : <div className="closed-notice">Resolved: {humanize(e.status as string)}{e.approved_terms ? ` · approved terms: ${e.approved_terms}` : ""}</div>}
          </div>
        </div>
      </section>
    );
  };

  return (
    <>
      <PageHeading
        eyebrow="Escalations"
        title="Decisions only you can make"
        subtitle="Exclusivity, usage rights and other terms outside the brief are never agreed or refused automatically."
        action={
          replyUploadEnabled() ? (
            <Link className="button primary" href="/escalations?upload=replies" scroll={false}>
              <MailPlus size={15} />
              Upload creator replies
            </Link>
          ) : undefined
        }
      />
      <div className="table-tabs" style={{ marginBottom: 16, padding: 0 }}>
        {showApprovals ? <Link href={qs({ view: "approvals", focus: undefined })} className={view === "approvals" ? "selected" : ""}>Awaiting approval<span>{decisions.pending.length}</span></Link> : null}
        <Link href={qs({ view: "open", focus: undefined })} className={view === "open" ? "selected" : ""}>Open escalations<span>{rows.filter((e) => OPEN.includes(e.status as string)).length}</span></Link>
        <Link href={qs({ view: "resolved", focus: undefined })} className={view === "resolved" ? "selected" : ""}>Resolved<span>{rows.filter((e) => !OPEN.includes(e.status as string)).length}</span></Link>
      </div>
      <form className="workflow-toolbar" role="search">
        <input type="hidden" name="view" value={view} />
        <label className="search-field"><Search size={13} /><input name="q" defaultValue={sp.q ?? ""} placeholder="Search invite, creator, campaign, terms…" aria-label="Search escalations" /></label>
        <button className="button secondary small" type="submit">Apply</button>
        <span className="workflow-total">
          {view === "approvals" ? `${pending.length} awaiting approval` : view === "open" ? `${open.length} open` : `${closed.length} resolved`}
        </span>
      </form>

      {view === "approvals" && evaluation ? <EvaluationPanel ev={evaluation} /> : null}
      {view === "approvals" ? <ApprovalPanel pending={pending} recent={recent} /> : null}

      {view === "open" ? (
        <Panel title="Open escalations" count={open.length}>
          {open.length ? table(open, false) : (
            <Empty title="All clear">
              Nothing is waiting on you.{testToolsEnabled() ? " To try it: upload the sample roster (Upload campaign roster on Overview), then “Upload creator replies” above with the sample replies file." : ""}
            </Empty>
          )}
        </Panel>
      ) : null}

      {view === "resolved" ? (
        <Panel title="Resolved escalations" count={closed.length}>
          {closed.length ? table(closed, true) : <Empty title="Nothing resolved yet">Decided escalations appear here.</Empty>}
        </Panel>
      ) : null}

      {focused && view !== "approvals" ? detail(focused) : null}
    </>
  );
}
