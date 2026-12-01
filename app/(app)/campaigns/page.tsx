import Link from "next/link";
import { redirect } from "next/navigation";
import { ListChecks, Megaphone, Upload } from "lucide-react";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { listCampaigns, listDeliverables } from "@/services/dashboard/queries";
import { formatINR } from "@/lib/money";
import { fmtDate, fmtDateTime, humanize } from "@/lib/format";
import { Empty, PageHeading, Panel } from "@/components/ui/bits";
import { VerifyButton } from "@/components/ui/actions";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "campaigns", label: "Campaigns", icon: Megaphone },
  { key: "deliverables", label: "Deliverables", icon: ListChecks },
] as const;
type Tab = (typeof TABS)[number]["key"];

const TONE: Record<string, string> = { VERIFIED: "asset-approved", SUBMITTED: "asset-in-review", PARTIALLY_SUBMITTED: "asset-in-progress", OVERDUE: "asset-overdue", PENDING: "" };

/** Campaigns and deliverable tracking (budget has its own page: /budgets). */
export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  if (view === "budget") redirect("/budgets"); // Budget is its own page now
  const tab: Tab = TABS.some((t) => t.key === view) ? (view as Tab) : "campaigns";
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const [campaigns, deliverables] = await Promise.all([listCampaigns(db, scope), listDeliverables(db, scope)]);
  const overdue = deliverables.filter((d) => d.status === "OVERDUE").length;

  return (
    <>
      <PageHeading
        eyebrow="Campaigns · deliverables"
        title="Every campaign, accounted for"
        subtitle="Outreach progress and posted content, in one place. Spend lives under Budget."
        action={
          <Link className="button primary" href="/campaigns?upload=roster" scroll={false}>
            <Upload size={15} />
            New campaign
          </Link>
        }
      />
      <nav className="table-tabs" style={{ marginBottom: 20, padding: 0 }} aria-label="Campaign views">
        {TABS.map((t) => (
          <Link key={t.key} href={`/campaigns?view=${t.key}`} className={tab === t.key ? "selected" : ""} aria-current={tab === t.key ? "page" : undefined}>
            {t.label}
            {t.key === "deliverables" && overdue ? <span>{overdue} overdue</span> : null}
          </Link>
        ))}
      </nav>

      {tab === "campaigns" ? (
        <Panel title="Campaigns" count={campaigns.length}>
          {campaigns.length === 0 ? (
            <Empty title="No campaigns yet">Use the upload icon next to Overview to add a roster.</Empty>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>Campaign</th><th>Invitations</th><th>Confirmation rate</th><th>Approved budget</th><th>Confirmed spend</th><th>Outreach deadline</th><th>Status</th><th>Deliverables</th></tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link className="row-link" href={`/campaigns/${c.id}`}>
                          <div className="creator-text"><strong>{c.name}</strong><small>{c.product ?? "Product not specified"} · {c.managerEmail}</small></div>
                        </Link>
                      </td>
                      <td>{c.invitations}</td>
                      <td>{c.invitations ? Math.round((c.confirmed / c.invitations) * 100) : 0}% <span className="max-fee">{c.confirmed} confirmed</span></td>
                      <td className="fee">{formatINR(c.budget.maxApprovedBudget)}</td>
                      <td className="fee">{formatINR(c.budget.confirmedSpend)}</td>
                      <td>{fmtDateTime(c.deadline)}</td>
                      <td><span className={`status ${c.status === "OUTREACH" ? "status-negotiating" : "status-confirmed"}`}><span />{humanize(c.status)}</span></td>
                      <td>{c.deliverablesTotal ? `${c.deliverablesDone}/${c.deliverablesTotal}` : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : null}

      {tab === "deliverables" ? <DeliverablesView rows={deliverables} /> : null}
    </>
  );
}

function DeliverablesView({ rows }: { rows: Awaited<ReturnType<typeof listDeliverables>> }) {
  const total = rows.length;
  const done = rows.filter((r) => ["SUBMITTED", "VERIFIED"].includes(r.status as string)).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const count = (st: string) => rows.filter((r) => r.status === st).length;
  return (
    <>
      <div className="delivery-overview">
        <div className="delivery-progress">
          <span className="progress-ring" style={{ background: `conic-gradient(#e90083 ${pct * 3.6}deg, #f2e8f6 0)` }}><strong>{pct}%</strong></span>
          <div><h3>Deliverable completion</h3><p>{done} of {total} items submitted or verified</p></div>
        </div>
        <div className="delivery-stat"><strong>{count("PENDING")}</strong><span>Pending</span></div>
        <div className="delivery-stat"><strong>{count("PARTIALLY_SUBMITTED")}</strong><span>Partial</span></div>
        <div className="delivery-stat"><strong>{count("SUBMITTED") + count("VERIFIED")}</strong><span>Submitted / verified</span></div>
        <div className="delivery-stat"><strong style={{ color: "#b0727d" }}>{count("OVERDUE")}</strong><span>Overdue</span></div>
      </div>
      <Panel title="Tracked deliverables" count={total} subtitle="Creators reply on the email thread with their links. SUBMITTED = evidence received; VERIFIED = you checked it.">
        {total === 0 ? (
          <Empty title="Nothing to track yet">Deliverables are created when a deal is confirmed.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Creator</th><th>Campaign</th><th>Required</th><th>Posting deadline</th><th>Submitted</th><th>Completion</th><th>Evidence</th><th>Status</th><th>Verify</th></tr></thead>
              <tbody>
                {rows.map((d) => {
                  const q = Number(d.quantity);
                  const sq = Math.min(Number(d.submitted_quantity), q);
                  return (
                    <tr key={d.id as string}>
                      <td><Link className="row-link" href={`/invitations/${d.invitation_id}`}><div className="creator-text"><strong>{d.creator_name as string}</strong><small>{d.external_invite_id as string}</small></div></Link></td>
                      <td>{d.campaign_name as string}</td>
                      <td>{q} × {humanize(d.deliverable_type as string)}</td>
                      <td>{fmtDate(d.due_date as string)}</td>
                      <td>{sq}/{q}</td>
                      <td style={{ minWidth: 90 }}><div className="bar"><span style={{ width: `${(sq / q) * 100}%` }} /></div></td>
                      <td>{((d.urls as string[] | null) ?? []).map((u) => <a key={u} className="content-url" href={u} target="_blank" rel="noopener noreferrer nofollow" style={{ display: "block" }}>{u.replace(/^https?:\/\//, "").slice(0, 38)}</a>)}</td>
                      <td><span className={`asset-status ${TONE[d.status as string] ?? ""}`}><span />{humanize(d.status as string)}</span></td>
                      <td><VerifyButton id={d.id as string} disabled={d.status !== "SUBMITTED"} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
