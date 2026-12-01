import Link from "next/link";
import { Search } from "lucide-react";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { listCreators, listInvitations, type InvitationRow } from "@/services/dashboard/queries";
import { formatINR } from "@/lib/money";
import { fmtDate, fmtDateTime, humanize, relTime, STATUS_LABEL } from "@/lib/format";
import { Avatar, Empty, PageHeading, Panel, StatusBadge } from "@/components/ui/bits";
import { DealBoard } from "@/components/dashboard/DealBoard";
import { INVITATION_STATUSES } from "@/types/domain";

export const dynamic = "force-dynamic";

const SORTS: Record<string, (a: InvitationRow, b: InvitationRow) => number> = {
  invite: (a, b) => a.inviteId.localeCompare(b.inviteId),
  creator: (a, b) => a.creatorName.localeCompare(b.creatorName),
  status: (a, b) => a.status.localeCompare(b.status),
  activity: (a, b) => (b.lastActivity?.getTime() ?? 0) - (a.lastActivity?.getTime() ?? 0),
  fee: (a, b) => (b.confirmedFee ?? -1) - (a.confirmedFee ?? -1),
};

export default async function InvitationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const s = await requirePageSession();
  const db = await getDb();
  const rows = (await listInvitations(db, scopeOf(s), { q: sp.q, status: sp.status && (INVITATION_STATUSES as readonly string[]).includes(sp.status) ? sp.status : undefined })).sort(SORTS[sp.sort ?? "invite"] ?? SORTS.invite);
  const view = sp.view === "board" ? "board" : sp.view === "creators" ? "creators" : "table";
  return (
    <>
      {view === "creators" ? (
        <PageHeading eyebrow="Creator roster" title="Every creator you work with" subtitle="Fees, collaborations and contact status across all campaigns." />
      ) : view === "board" ? (
        <PageHeading eyebrow="Deal board" title="Where every deal stands" subtitle="Outreach, negotiating, needs a decision, deal locked: one card per invitation." />
      ) : (
        <PageHeading eyebrow="Invitations" title="Invitations and negotiations" subtitle="Every fee decision is made by fixed rules; Gemini only reads and writes the emails." />
      )}
      {view === "creators" ? <CreatorRoster creators={await listCreators(db, scopeOf(s))} q={sp.q} /> : (<>
      <form className="workflow-toolbar" role="search">
        <label className="search-field"><Search size={13} /><input name="q" defaultValue={sp.q ?? ""} placeholder="Search invite, creator, campaign or email…" aria-label="Search invitations" /></label>
        <span className="toolbar-divider" />
        <label className="workflow-select">Status
          <select name="status" defaultValue={sp.status ?? ""} aria-label="Filter by status"><option value="">All</option>{INVITATION_STATUSES.map((st) => <option key={st} value={st}>{STATUS_LABEL[st]}</option>)}</select>
        </label>
        <label className="workflow-select">Sort
          <select name="sort" defaultValue={sp.sort ?? "invite"} aria-label="Sort"><option value="invite">Invite ID</option><option value="creator">Creator</option><option value="status">Status</option><option value="activity">Last activity</option><option value="fee">Confirmed fee</option></select>
        </label>
        <input type="hidden" name="view" value={view} />
        <button className="button secondary small" type="submit">Apply</button>
        <span className="workflow-total">{rows.length} invitations</span>
      </form>
      {view === "board" ? <DealBoard invitations={rows} /> : (
        <Panel title="Invitations" count={rows.length}>
          {rows.length === 0 ? <Empty title="No invitations match">Try a different search or filter.</Empty> : (
            <div className="table-scroll"><table>
              <thead><tr><th>Invite</th><th>Creator</th><th>Campaign</th><th>Standard</th><th>Maximum</th><th>Requested</th><th>Current offer</th><th>Confirmed</th><th>Reminders</th><th>Last activity</th><th>Deadline</th><th className="status-cell">Status</th></tr></thead>
              <tbody>{rows.map((i) => (
                <tr key={i.id}>
                  <td><Link className="invite-id" href={`/invitations/${i.id}`}>{i.inviteId}</Link></td>
                  <td><Link className="row-link" href={`/invitations/${i.id}`}><div className="creator-cell"><Avatar name={i.creatorName} /><div className="creator-text"><strong>{i.creatorName}</strong><small>{i.niche}</small></div></div></Link></td>
                  <td>{i.campaign}</td>
                  <td className="fee">{formatINR(i.standardFee)}</td>
                  <td className="fee">{formatINR(i.maxFee)}</td>
                  <td className="fee">{formatINR(i.requestedFee)}{i.requestedFee !== null && i.requestedFee > i.maxFee ? <span className="max-fee">above max</span> : null}</td>
                  <td className="fee">{formatINR(i.currentOffer)}</td>
                  <td className="fee">{i.status === "CONFIRMED" ? formatINR(i.confirmedFee) : "-"}</td>
                  <td>{i.reminderCount}/1</td>
                  <td title={fmtDateTime(i.lastActivity)}>{relTime(i.lastActivity)}</td>
                  <td>{fmtDateTime(i.resolutionDueAt)}</td>
                  <td className="status-cell">
                    <span className="status-note">
                      <StatusBadge status={i.status} />
                      {i.statusReason && i.status !== "CONFIRMED" ? <small>{humanize(i.statusReason)}</small> : null}
                    </span>
                  </td>
                </tr>))}</tbody>
            </table></div>
          )}
        </Panel>
      )}
      </>)}
    </>
  );
}

function CreatorRoster({ creators, q }: { creators: Awaited<ReturnType<typeof listCreators>>; q?: string }) {
  const needle = (q ?? "").toLowerCase();
  const rows = needle ? creators.filter((c) => `${c.name} ${c.email} ${c.externalId} ${c.niche}`.toLowerCase().includes(needle)) : creators;
  return (
    <>
      <form className="workflow-toolbar" role="search">
        <label className="search-field"><Search size={13} /><input name="q" defaultValue={q ?? ""} placeholder="Search creator, email, ID or niche…" aria-label="Search creators" /></label>
        <input type="hidden" name="view" value="creators" />
        <button className="button secondary small" type="submit">Apply</button>
        <span className="workflow-total">{rows.length} creators</span>
      </form>
      <Panel title="Creator roster" count={rows.length} subtitle="Fees from the latest roster. Ongoing deals keep the fees snapshotted at invitation time.">
        {rows.length === 0 ? <Empty title="No creators yet">They appear after a valid roster upload.</Empty> : (
          <div className="table-scroll"><table>
            <thead><tr><th>Creator</th><th>ID</th><th>Niche</th><th>Standard fee</th><th>Maximum fee</th><th>Collaborations</th><th>Last invited</th><th>Contact</th></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}>
                <td><Link className="row-link" href={`/creators/${c.id}`}><div className="creator-cell"><Avatar name={c.name} /><div className="creator-text"><strong>{c.name}</strong><small>{c.email}</small></div></div></Link></td>
                <td className="invite-id">{c.externalId}</td>
                <td>{c.niche}</td>
                <td className="fee">{formatINR(c.standardFee)}</td>
                <td className="fee">{formatINR(c.maxFee)}</td>
                <td>{c.confirmed} confirmed / {c.invitations} invited<span className="max-fee">{formatINR(c.totalConfirmed)} total</span></td>
                <td>{fmtDate(c.lastInvited)}</td>
                <td>{c.doNotContact ? <span className="status status-declined"><span />Do not contact</span> : <span className="status status-confirmed"><span />Contactable</span>}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </Panel>
    </>
  );
}
