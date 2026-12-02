import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { Activity, AlertTriangle, AtSign, Gavel, BadgeIndianRupee, CircleCheck, Clock, Download, FileCheck2, Heart, MailPlus, Megaphone, MessageCircle, Play, Send, ShieldCheck, Sparkles, Upload, Users, Wallet } from "lucide-react";
import { replyUploadEnabled, testToolsEnabled } from "@/lib/env";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { getOverview, listCampaigns } from "@/services/dashboard/queries";
import { formatINR } from "@/lib/money";
import { PageHeading, Panel, StatCard } from "@/components/ui/bits";
import { ResetButton } from "@/components/settings/ResetButton";
import { listManagerDecisions } from "@/services/dashboard/manager-decisions";
import { BudgetChart, DeliverableChart, FunnelChart, StatusChart } from "@/components/charts/Charts";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await requirePageSession();
  const scope = scopeOf(session);
  const db = await getDb();
  const [o, campaigns, mgr] = await Promise.all([getOverview(db, scope), listCampaigns(db, scope), listManagerDecisions(db, scope)]);
  const mgrByEmail = mgr.filter((m) => m.via === "EMAIL").length;
  const hasSpotlight = fs.existsSync(path.join(process.cwd(), "public", "creator-spotlight.png"));
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  const greet = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = session.name.split(/\s+/)[0];
  const compliancePct = o.budget.invitations ? (o.budget.compliant ? 100 : Math.round(((o.budget.invitations - o.budget.violations) / o.budget.invitations) * 100)) : 100;

  return (
    <>
      <PageHeading
        eyebrow="Your collaboration command center"
        title={`${greet}, ${first}`}
        subtitle="Less back-and-forth. More beautiful collaborations."
        action={
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <ResetButton canEdit={scope.admin} />
            <Link href="/dashboard?upload=roster" scroll={false} className="button primary">
              <Upload size={15} />
              New campaign
            </Link>
          </div>
        }
      />

      <section className="hero-banner">
        <div className="hero-content">
          <span className="hero-kicker">
            <i className="pulse-dot" />
            CONNECT · COLLABORATE · GROW
          </span>
          <h2>
            Big creator energy.
            <br />
            Zero chasing.
          </h2>
          <p>From the first email to the final yes, every creator is offered the approved fee, negotiated within limits, and accounted for within two hours of upload.</p>
          <div className="hero-actions">
            <Link href="/dashboard?upload=roster" scroll={false} className="button hero-button">
              <Upload size={15} />
              1 · Upload campaign roster
            </Link>
            {replyUploadEnabled() ? (
              <Link href="/dashboard?upload=replies" scroll={false} className="button secondary hero-secondary">
                <MailPlus size={15} />
                2 · Upload creator replies
              </Link>
            ) : null}
          </div>
          {testToolsEnabled() ? (
            <span className="hero-caption">
              Test data:{" "}
              <a href="/samples/glowleaf-sample-roster.xlsx" download>
                <Download size={10} /> sample roster
              </a>{" "}
              ·{" "}
              <a href="/samples/glowleaf-sample-creator-replies.xlsx" download>
                <Download size={10} /> sample creator replies
              </a>{" "}
              ·{" "}
              <a href="/samples/glowleaf-sample-roster-invalid.xlsx" download>
                <Download size={10} /> invalid roster (validation test)
              </a>
            </span>
          ) : (
            <span className="hero-caption">One upload. Every creator accounted for.</span>
          )}
        </div>
        <div className="hero-art" aria-hidden>
          {hasSpotlight ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/creator-spotlight.png" alt="" style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "76% center", maskImage: "linear-gradient(to right,transparent,black 24%)" }} />
          ) : (
            <div className="hero-art-abstract">
              <span className="hero-orb" style={{ width: 300, height: 300, right: -40, top: 20, background: "radial-gradient(circle at 30% 30%, #ff8cc8, #e90083 60%, #a000b0)" }} />
              <div className="orb-social" style={{ width: 300, height: 300, right: -40, top: 20 }}>
                <span className="ig-tile">
                  <InstagramGlyph size={46} />
                </span>
                <span className="orb-chip chip-heart"><Heart size={18} fill="currentColor" /></span>
                <span className="orb-chip chip-comment"><MessageCircle size={17} /></span>
                <span className="orb-chip chip-send"><Send size={16} /></span>
                <span className="orb-chip chip-reel"><Play size={15} fill="currentColor" /></span>
                <span className="orb-chip chip-at"><AtSign size={15} /></span>
              </div>
              <span className="hero-orb" style={{ width: 120, height: 120, right: 230, top: 40, background: "#fff32c", opacity: 0.85 }} />
              <span className="hero-orb" style={{ width: 70, height: 70, right: 260, bottom: 50, background: "#f5e4fc" }} />
            </div>
          )}
          <Sparkles className="art-star star-one" size={26} strokeWidth={1.2} />
          <div className="floating-note note-bottom">
            <span className="round-icon green-icon">
              <CircleCheck size={16} />
            </span>
            <span>
              {o.kpis.confirmed} deal{o.kpis.confirmed === 1 ? "" : "s"} locked
              <small>Every fee within its approved maximum</small>
            </span>
          </div>
        </div>
      </section>

      <div className="kpi-grid">
        <StatCard label="Active campaigns" value={String(o.kpis.activeCampaigns).padStart(2, "0")} icon={<Megaphone size={15} />} tone="pink" footer={<>Outreach in progress</>} />
        <StatCard label="Total creators" value={String(o.kpis.creators).padStart(2, "0")} icon={<Users size={15} />} footer={<>In your campaigns</>} />
        <StatCard label="Total invitations" value={String(o.kpis.invitations).padStart(2, "0")} icon={<Activity size={15} />} footer={<>Across all uploads</>} />
        <StatCard label="Confirmed deals" value={String(o.kpis.confirmed).padStart(2, "0")} icon={<CircleCheck size={15} />} tone="green" footer={<>Clear yes to a specific fee</>} />
        <StatCard label="Pending replies" value={String(o.kpis.pendingReplies).padStart(2, "0")} icon={<Clock size={15} />} tone="orange" footer={<>Still in the outreach window</>} />
        <StatCard label="Escalations" value={String(o.kpis.escalations).padStart(2, "0")} icon={<AlertTriangle size={15} />} tone="orange" footer={<>Terms that need your decision</>} />
        <StatCard label="Manager decisions" value={String(mgr.filter((m) => m.accepted).length).padStart(2, "0")} icon={<Gavel size={15} />} tone="pink" footer={<><Link href="/decisions">{mgrByEmail} by email from the roster manager →</Link></>} />
        <StatCard label="Approved budget" value={formatINR(o.budget.maxApprovedBudget)} icon={<Wallet size={15} />} footer={<>Sum of approved maxima</>} />
        <StatCard label="Confirmed spend" value={formatINR(o.budget.confirmedSpend)} icon={<BadgeIndianRupee size={15} />} tone="pink" footer={<>Savings {formatINR(o.budget.confirmedSavings)} vs maximum</>} />
        <StatCard
          label="Budget compliance"
          value={`${compliancePct}%`}
          small={o.budget.compliant ? <span className="within-badge">On track</span> : undefined}
          icon={<ShieldCheck size={15} />}
          tone="green"
          footer={<>{o.budget.violations} fee violations</>}
        />
        <StatCard label="Outstanding deliverables" value={String(o.kpis.outstandingDeliverables).padStart(2, "0")} icon={<FileCheck2 size={15} />} footer={<>{o.deliverableStats.overdue} overdue</>} />
      </div>

      <div className="grid-2">
        <Panel title="Invitation status" subtitle="Where every invitation stands right now">
          <StatusChart data={o.statusCounts} />
        </Panel>
        <Panel title="Campaign conversion funnel" subtitle="Invited → replied → negotiated → confirmed">
          <FunnelChart data={o.funnel} />
        </Panel>
        <Panel title="Budget utilisation" subtitle="Confirmed spend and open offers against approved allocation">
          <BudgetChart
            data={campaigns.slice(0, 6).map((c) => ({
              name: c.name,
              confirmed: c.budget.confirmedSpend,
              outstanding: c.budget.outstandingOffers,
              remaining: Math.max(0, c.budget.remainingAllocation - c.budget.outstandingOffers),
            }))}
          />
        </Panel>
        <Panel title="Deliverable completion" subtitle="Tracked separately from outreach">
          <DeliverableChart s={o.deliverableStats} />
        </Panel>
      </div>

      <footer className="page-footer">
        <span>Thoughtfully connected. Beautifully managed.</span>
        <span>Glowleaf Creator Deal Dashboard</span>
      </footer>
    </>
  );
}

/** Instagram camera glyph (lucide-react no longer ships brand icons). */
function InstagramGlyph({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" />
      <circle cx="12" cy="12" r="4.3" />
      <circle cx="17.4" cy="6.6" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}
