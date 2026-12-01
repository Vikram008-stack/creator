import { Bell, CalendarDays, ChevronRight } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { UploadModalHost } from "@/components/uploads/UploadModalHost";
import { Sidebar } from "@/components/ui/Sidebar";
import { AutoRefresh } from "@/components/ui/AutoRefresh";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { now as clockNow } from "@/lib/clock";
import { env, openAccess, replyUploadEnabled, testToolsEnabled } from "@/lib/env";
import { signOut } from "../login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requirePageSession();
  const scope = scopeOf(session);
  const db = await getDb();
  const mode = env().APP_MODE;
  const vis = `($2::boolean or lower(i.manager_email) = $1) and exists (select 1 from campaigns c where c.id = i.campaign_id and c.mode = $3)`;
  const [esc, overdue] = await Promise.all([
    db.query<{ n: number }>(`select count(*)::int as n from escalations e join invitations i on i.id = e.invitation_id where e.status in ('PENDING','CLARIFICATION_REQUESTED') and ${vis}`, [scope.email, scope.admin, mode]),
    db.query<{ n: number }>(`select count(*)::int as n from deliverables d join invitations i on i.id = d.invitation_id where d.status = 'OVERDUE' and ${vis}`, [scope.email, scope.admin, mode]),
  ]);
  const today = await clockNow(db);
  const settingsRow = (await db.query<{ clock_offset_minutes: number }>("select clock_offset_minutes from app_settings where id = 1")).rows[0];
  const clockAhead = Number(settingsRow?.clock_offset_minutes ?? 0) > 0;
  const testMode = mode === "test";
  return (
    <div className="app-shell">
      <Sidebar badges={{ escalations: Number(esc.rows[0].n), overdue: Number(overdue.rows[0].n) }} user={{ name: session.name, email: session.email }} testMode={testMode} showLab={testToolsEnabled()} />
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <ChevronRight size={13} aria-hidden /> <span>Creator Deal Dashboard</span>
          </div>
          <div className="topbar-right">
            <span className={`mode-pill ${testMode ? "mode-test" : "mode-live"}`} title={testMode ? "No real emails leave the system" : "Live: real emails are sent"}>
              {testMode ? "TEST MODE" : "LIVE"}
            </span>
            <span className="today"><CalendarDays size={14} aria-hidden />{today.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })}{testMode && clockAhead ? " (test clock)" : ""}</span>
            <span className="top-divider" />
            <a className="icon-button notification-button" href="/escalations" aria-label={`${esc.rows[0].n} open escalations`}>
              <Bell size={16} />
              {Number(esc.rows[0].n) > 0 ? <i /> : null}
            </a>
            <span className="avatar small-avatar">{session.name.slice(0, 2).toUpperCase()}</span>
            {openAccess() ? null : <form action={signOut}><button className="signout" type="submit">Sign out</button></form>}
          </div>
        </header>
        <main>{children}</main>
        <AutoRefresh seconds={20} />
        <Suspense fallback={null}>
          <UploadModalHost testMode={testMode} managerEmail={session.email} repliesEnabled={replyUploadEnabled()} />
        </Suspense>
      </div>
    </div>
  );
}
