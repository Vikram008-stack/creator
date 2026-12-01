import type { ReactNode } from "react";
import { avatarTone, humanize, initials, STATUS_LABEL, statusClass } from "@/lib/format";
import type { InvitationStatus } from "@/types/domain";

export function StatusBadge({ status, reason }: { status: string; reason?: string | null }) {
  const label = STATUS_LABEL[status as InvitationStatus] ?? humanize(status);
  return (
    <span className={`status ${statusClass(status)}`} title={reason ? humanize(reason) : undefined}>
      <span aria-hidden />
      {label}
      {reason && status !== "CONFIRMED" ? <em className="status-reason">· {humanize(reason)}</em> : null}
    </span>
  );
}

export function Avatar({ name, size = "" }: { name: string; size?: string }) {
  return <span className={`avatar ${avatarTone(name)} ${size}`} aria-hidden>{initials(name)}</span>;
}

export function PageHeading({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow"><span />{eyebrow}</div>
        <h1>
          {title}
          <span className="heading-period">.</span>
        </h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function StatCard({ label, value, icon, tone = "purple", footer, small }: { label: string; value: ReactNode; icon: ReactNode; tone?: "purple" | "green" | "orange" | "pink"; footer?: ReactNode; small?: ReactNode }) {
  return (
    <div className="stat-card">
      <div className="stat-label">
        {label}
        <span className={`stat-icon ${tone}`}>{icon}</span>
      </div>
      <div className="stat-value">
        {value}
        {small}
      </div>
      {footer ? <div className="stat-footer">{footer}</div> : null}
    </div>
  );
}

export function Panel({ title, count, subtitle, action, children, className = "" }: { title: ReactNode; count?: ReactNode; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <div>
          <h3>
            {title}
            {count !== undefined ? <span className="count-badge">{count}</span> : null}
          </h3>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty-state">
      {icon}
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <small>{label}</small>
      <div>{children}</div>
    </div>
  );
}
