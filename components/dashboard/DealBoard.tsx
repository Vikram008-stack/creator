import Link from "next/link";
import { ArrowRight, CircleCheck, Clock, MessageSquareWarning, Send, ShieldAlert, XCircle } from "lucide-react";
import { formatINR } from "@/lib/money";
import { humanize } from "@/lib/format";
import { LANES, type InvitationRow } from "@/services/dashboard/queries";
import { Avatar } from "@/components/ui/bits";

function note(i: InvitationRow): { icon: React.ReactNode; text: string } {
  switch (i.status) {
    case "CONFIRMED":
      return { icon: <CircleCheck size={12} />, text: `Confirmed at ${formatINR(i.confirmedFee)} · within approved maximum` };
    case "ESCALATED":
      return { icon: <ShieldAlert size={12} />, text: `Needs your decision${i.statusReason ? ` · ${humanize(i.statusReason)}` : ""}` };
    case "NEGOTIATING":
      return { icon: <MessageSquareWarning size={12} />, text: i.counterofferCount ? `Counteroffer at maximum ${formatINR(i.currentOffer)} sent` : `Agreed ${formatINR(i.currentOffer)} · awaiting explicit yes` };
    case "AWAITING_CLARIFICATION":
      return { icon: <MessageSquareWarning size={12} />, text: "One clarification question sent" };
    case "REMINDER_SENT":
      return { icon: <Clock size={12} />, text: "Single reminder sent" };
    case "DECLINED":
      return { icon: <XCircle size={12} />, text: `Declined${i.statusReason ? ` · ${humanize(i.statusReason)}` : ""}` };
    case "NO_RESPONSE":
      return { icon: <XCircle size={12} />, text: "No reply after one reminder" };
    default:
      return { icon: <Send size={12} />, text: i.status === "OUTREACH_QUEUED" ? "Outreach email queued" : "Invitation sent · awaiting reply" };
  }
}

export function DealBoard({ invitations }: { invitations: InvitationRow[] }) {
  return (
    <>
      <div className="funnel-ribbon" aria-label="Pipeline counts">
        {LANES.map((l, idx) => (
          <div key={l.key} className={`funnel-step ${l.tone}`}>
            <span className="lane-dot" />
            {l.title}
            <strong>{String(invitations.filter((i) => (l.statuses as readonly string[]).includes(i.status)).length).padStart(2, "0")}</strong>
            {idx < LANES.length - 1 ? <ArrowRight className="step-arrow" size={12} aria-hidden /> : null}
          </div>
        ))}
      </div>
      <div className="deal-board">
        {LANES.map((l) => {
          const cards = invitations.filter((i) => (l.statuses as readonly string[]).includes(i.status));
          return (
            <section key={l.key} className={`deal-lane ${l.tone}`} aria-label={l.title}>
              <div className="lane-title">
                <span className="lane-dot" />
                <h3>{l.title}</h3>
                <span>{cards.length}</span>
              </div>
              <p className="lane-description">{l.description}</p>
              <div className="lane-cards">
                {cards.length === 0 ? <div className="lane-empty">Nothing here yet</div> : null}
                {cards.slice(0, 12).map((i) => {
                  const n = note(i);
                  return (
                    <Link key={i.id} href={`/invitations/${i.id}`} className="deal-card">
                      <div className="deal-card-top">
                        <span>{i.inviteId}</span>
                        <ArrowRight size={11} aria-hidden />
                      </div>
                      <div className="deal-person">
                        <Avatar name={i.creatorName} />
                        <span>
                          <strong>{i.creatorName}</strong>
                          <small>{i.niche}</small>
                        </span>
                      </div>
                      <span className="deal-campaign">{i.campaign}</span>
                      <div className="deal-price">
                        <strong>{formatINR(i.confirmedFee ?? i.currentOffer ?? i.standardFee)}</strong>
                        <span>Max {formatINR(i.maxFee)}</span>
                      </div>
                      <div className="deal-note">
                        {n.icon}
                        <p>{n.text}</p>
                      </div>
                    </Link>
                  );
                })}
                {cards.length > 12 ? (
                  <Link className="text-button tiny" href="/invitations">
                    +{cards.length - 12} more
                  </Link>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
