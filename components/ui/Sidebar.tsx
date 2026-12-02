"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, ChevronDown, FlaskConical, LayoutGrid, Leaf, Mail, Megaphone, Settings, ShieldAlert, Sparkles, Wallet, Columns3, Users, Gavel } from "lucide-react";

const NAV = [
  { href: "/dashboard", label: "Overview", icon: LayoutGrid },
  { href: "/invitations", label: "Invitations", icon: Mail },
  { href: "/board", label: "Deal board", icon: Columns3 },
  { href: "/creators", label: "Creator roster", icon: Users },
  { href: "/escalations", label: "Escalations", icon: ShieldAlert, badge: "escalations" },
  { href: "/decisions", label: "Manager decisions", icon: Gavel },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone, badge: "overdue" },
  { href: "/budgets", label: "Budget", icon: Wallet },
  { href: "/activity", label: "Activity", icon: Activity },
] as const;

export function Sidebar({ badges, user, testMode, showLab }: { badges: Record<string, number>; user: { name: string; email: string }; testMode: boolean; showLab: boolean }) {
  const path = usePathname();
  const isActive = (href: string) => path === href || path.startsWith(`${href}/`);
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <Link href="/dashboard" className="brand">
        <span className="brand-mark"><Leaf size={26} /></span>glowleaf<span className="brand-dot">.</span>
      </Link>
      <div className="workspace">
        <span className="workspace-logo">G</span>
        <span>
          Glowleaf workspace
          <small>{testMode ? "Test mode · no real emails" : "Live mode"}</small>
        </span>
        <ChevronDown size={14} aria-hidden />
      </div>
      <div className="nav-label">WORKSPACE</div>
      <nav>
        {NAV.map((n) => {
          const Icon = n.icon;
          const active = isActive(n.href);
          const count = "badge" in n ? badges[n.badge] ?? 0 : 0;
          const link = (
            <Link key={n.href} href={n.href} className={`nav-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
              <Icon size={17} aria-hidden />
              <span>{n.label}</span>
              {active ? <i className="active-dot" aria-hidden /> : count > 0 ? <b aria-label={`${count} open`}>{count}</b> : null}
            </Link>
          );
          return link;
        })}
      </nav>
      <div className="sidebar-bottom">
        <div className="autopilot-card">
          <Sparkles className="autopilot-icon" size={18} aria-hidden />
          <strong>A little less chasing.<br />A lot more growing.</strong>
          <p>Fees never exceed approved limits. One reminder. Explicit acceptance only.</p>
          <span><i className="live-dot" />Outreach engine {testMode ? "in test mode" : "live"}</span>
          <Leaf className="auto-leaf" size={56} aria-hidden />
        </div>
        {showLab ? (
          <Link href="/test-lab" className={`nav-item ${isActive("/test-lab") ? "active" : ""}`}>
            <FlaskConical size={17} aria-hidden /><span>Test lab</span>
          </Link>
        ) : null}
        <Link href="/settings" className={`nav-item ${isActive("/settings") ? "active" : ""}`}>
          <Settings size={17} aria-hidden /><span>Settings</span>
        </Link>
        <div className="profile">
          <span className="avatar profile-avatar">{user.name.slice(0, 2).toUpperCase()}</span>
          <span>
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </span>
        </div>
      </div>
    </aside>
  );
}
