import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { getCreatorDetail } from "@/services/dashboard/queries";
import { formatINR, toPaise } from "@/lib/money";
import { fmtDateTime } from "@/lib/format";
import { Avatar, KV, PageHeading, Panel, StatusBadge } from "@/components/ui/bits";

export const dynamic = "force-dynamic";

export default async function CreatorDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requirePageSession();
  const db = await getDb();
  const d = await getCreatorDetail(db, scopeOf(s), id);
  if (!d) notFound();
  const c = d.creator;
  return (
    <>
      <PageHeading eyebrow="Creator" title={c.name as string} subtitle={`${c.external_creator_id} · ${c.email} · ${c.niche}`} />
      {c.do_not_contact ? <div className="blocked-message" style={{ marginBottom: 16 }}><div><strong>Do not contact</strong><p>Opted out {fmtDateTime(c.opted_out_at as Date)}. No outreach is sent in any campaign until valid re-consent.</p></div></div> : null}
      <Panel title={<><Avatar name={c.name as string} /> Roster fees</>}>
        <div className="kv-grid">
          <KV label="Standard fee">{formatINR(toPaise(c.standard_fee as string))}</KV>
          <KV label="Approved maximum">{formatINR(toPaise(c.max_fee as string))}</KV>
          <KV label="Invitations">{d.invitations.length}</KV>
          <KV label="Confirmed">{d.invitations.filter((i) => i.status === "CONFIRMED").length}</KV>
        </div>
      </Panel>
      <div style={{ height: 18 }} />
      <Panel title="Collaboration history" count={d.invitations.length}>
        <div className="table-scroll"><table><thead><tr><th>Invite</th><th>Campaign</th><th>Status</th><th>Fee snapshot (std / max)</th><th>Confirmed</th></tr></thead>
          <tbody>{d.invitations.map((i) => <tr key={i.id}><td><Link className="invite-id" href={`/invitations/${i.id}`}>{i.inviteId}</Link></td><td>{i.campaign}</td><td><StatusBadge status={i.status} reason={i.statusReason} /></td><td className="fee">{formatINR(i.standardFee)} / {formatINR(i.maxFee)}</td><td className="fee">{i.status === "CONFIRMED" ? formatINR(i.confirmedFee) : "-"}</td></tr>)}</tbody></table></div>
      </Panel>
    </>
  );
}
