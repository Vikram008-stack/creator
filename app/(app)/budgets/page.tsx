import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { budgetFor, listCampaigns, listInvitations } from "@/services/dashboard/queries";
import { formatINR } from "@/lib/money";
import { PageHeading, Panel, StatCard } from "@/components/ui/bits";
import { humanize } from "@/lib/format";
import { BudgetChart } from "@/components/charts/Charts";

export const dynamic = "force-dynamic";

/** Budget compliance: spend against the approved allocation, per campaign. */
export default async function BudgetPage() {
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const [campaigns, invs] = await Promise.all([listCampaigns(db, scope), listInvitations(db, scope)]);
  return (
    <>
      <PageHeading eyebrow="Budget" title="Every rupee within limits" subtitle="Standard fees, approved maximums, confirmed spend and savings, per campaign." />
      <BudgetView campaigns={campaigns} invs={invs} />
    </>
  );
}

async function BudgetView({ campaigns, invs }: { campaigns: Awaited<ReturnType<typeof listCampaigns>>; invs: Awaited<ReturnType<typeof listInvitations>> }) {
  const b = await budgetFor(invs);
  const flagged = invs.filter((i) => i.requestedFee !== null && i.requestedFee > i.maxFee);
  return (
    <>
      <div className="kpi-grid">
        <StatCard label="Standard allocation" value={formatINR(b.standardBudget)} icon={<ShieldCheck size={15} />} footer={<>Sum of standard fees</>} />
        <StatCard label="Approved maximum" value={formatINR(b.maxApprovedBudget)} icon={<ShieldCheck size={15} />} footer={<>Derived total allocation</>} />
        <StatCard label="Confirmed spend" value={formatINR(b.confirmedSpend)} icon={<ShieldCheck size={15} />} tone="pink" footer={<>{b.confirmedCount} deals · avg {formatINR(b.averageConfirmedFee)}</>} />
        <StatCard label="Outstanding offers" value={formatINR(b.outstandingOffers)} icon={<ShieldCheck size={15} />} tone="orange" footer={<>Offered, not yet accepted</>} />
        <StatCard label="Remaining allocation" value={formatINR(b.remainingAllocation)} icon={<ShieldCheck size={15} />} footer={<>Approved − confirmed (unconfirmed)</>} />
        <StatCard label="Confirmed savings" value={formatINR(b.confirmedSavings)} icon={<ShieldCheck size={15} />} tone="green" footer={<>Max − confirmed, deals only</>} />
        <StatCard label="Variance vs standard" value={formatINR(b.varianceVsStandard)} icon={<ShieldCheck size={15} />} footer={<>Confirmed − standard</>} />
        <StatCard label="Fee violations" value={String(b.violations)} small={b.compliant ? <span className="within-badge">Compliant</span> : undefined} icon={b.compliant ? <ShieldCheck size={15} /> : <AlertTriangle size={15} />} tone={b.compliant ? "green" : "orange"} footer={<>Offers or deals above max</>} />
        <StatCard label="Above-max requests" value={String(flagged.length)} icon={<AlertTriangle size={15} />} tone="orange" footer={<>Attempts blocked by the rules</>} />
        <StatCard label="Invitations" value={String(b.invitations)} icon={<ShieldCheck size={15} />} footer={<>In scope</>} />
      </div>
      <div className="grid-2">
        <Panel title="Utilisation by campaign" subtitle="Confirmed and offered against approved allocation">
          <BudgetChart data={campaigns.map((c) => ({ name: c.name, confirmed: c.budget.confirmedSpend, outstanding: c.budget.outstandingOffers, remaining: Math.max(0, c.budget.remainingAllocation - c.budget.outstandingOffers) }))} />
        </Panel>
        <Panel title="Compliance warnings" count={flagged.length} subtitle="Creators who asked for more than their approved maximum">
          {flagged.length === 0 ? (
            <div className="all-clear">No above-maximum requests.</div>
          ) : (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Invite</th><th>Creator</th><th>Requested</th><th>Maximum</th><th>Outcome</th></tr></thead>
                <tbody>
                  {flagged.map((i) => (
                    <tr key={i.id}><td className="invite-id">{i.inviteId}</td><td>{i.creatorName}</td><td className="fee">{formatINR(i.requestedFee)}</td><td className="fee">{formatINR(i.maxFee)}</td><td>{i.status === "CONFIRMED" ? `Confirmed at ${formatINR(i.confirmedFee)}` : humanize(i.status)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
      <Panel title="Per-campaign breakdown" count={campaigns.length}>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Campaign</th><th>Standard</th><th>Approved max</th><th>Confirmed</th><th>Outstanding</th><th>Remaining</th><th>Savings</th><th>Compliance</th></tr></thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td className="fee">{formatINR(c.budget.standardBudget)}</td>
                  <td className="fee">{formatINR(c.budget.maxApprovedBudget)}</td>
                  <td className="fee">{formatINR(c.budget.confirmedSpend)}</td>
                  <td className="fee">{formatINR(c.budget.outstandingOffers)}</td>
                  <td className="fee">{formatINR(c.budget.remainingAllocation)}</td>
                  <td className="fee">{formatINR(c.budget.confirmedSavings)}</td>
                  <td>{c.budget.compliant ? <span className="status status-confirmed"><span />Pass</span> : <span className="status status-declined"><span />Fail</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

