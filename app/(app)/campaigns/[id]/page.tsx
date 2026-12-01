import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { listCampaigns, listInvitations } from "@/services/dashboard/queries";
import { formatINR } from "@/lib/money";
import { fmtDateTime } from "@/lib/format";
import { KV, PageHeading, Panel } from "@/components/ui/bits";
import { DealBoard } from "@/components/dashboard/DealBoard";

export const dynamic = "force-dynamic";

export default async function CampaignDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const c = (await listCampaigns(db, scope)).find((x) => x.id === id);
  if (!c) notFound();
  const invs = await listInvitations(db, scope, { campaignId: id });
  return (
    <>
      <PageHeading eyebrow="Campaign" title={c.name} subtitle={`${c.product ?? "Product not specified"} · reports to ${c.managerEmail}`} action={<Link className="button secondary" href={`/uploads/${c.uploadId}`}>Upload & summary</Link>} />
      <Panel title="Budget and progress">
        <div className="kv-grid">
          <KV label="Standard allocation">{formatINR(c.budget.standardBudget)}</KV>
          <KV label="Approved maximum">{formatINR(c.budget.maxApprovedBudget)}</KV>
          <KV label="Confirmed spend">{formatINR(c.budget.confirmedSpend)}</KV>
          <KV label="Remaining allocation">{formatINR(c.budget.remainingAllocation)}</KV>
          <KV label="Invitations">{c.invitations}</KV>
          <KV label="Confirmed">{c.confirmed}</KV>
          <KV label="Outreach deadline">{fmtDateTime(c.deadline)}</KV>
          <KV label="Summary">{c.summarySentAt ? `Sent ${fmtDateTime(c.summarySentAt)}` : "Pending"}</KV>
        </div>
      </Panel>
      <div style={{ height: 20 }} />
      <DealBoard invitations={invs} />
    </>
  );
}
