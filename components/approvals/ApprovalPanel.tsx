"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, MailCheck, X } from "lucide-react";
import { EmailPreviews, type PreviewMail } from "./EmailPreviews";

export interface ApprovalRow {
  id: string;
  inviteId: string;
  invitationId: string;
  creatorName: string;
  creatorEmail: string;
  managerEmail: string;
  receivedAt: string;
  replyText: string;
  classification: string;
  decision: string;
  rule: string;
  reason: string;
  previousStatus: string;
  proposedStatus: string;
  previews: PreviewMail[];
  emailed: boolean;
  status: string;
  result: string | null;
  decidedBy: string | null;
}

const pill = (c: string) => (/CONFIRM/.test(c) ? "class-confirm" : /ESCALATE/.test(c) ? "class-escalate" : /DECLINE|OPT-OUT/.test(c) ? "class-decline" : "class-other");
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
const human = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Held decisions as a Deal-funnel-style table: classification, reason, email preview, approve / reject. */
export function ApprovalPanel({ pending, recent }: { pending: ApprovalRow[]; recent: ApprovalRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function post(url: string, body: unknown, key: string, done: (j: Record<string, unknown>) => string) {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setMsg({ ok: true, text: done(j) });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const notEmailed = pending.filter((p) => !p.emailed).length;
  return (
    <section className="panel" style={{ marginBottom: 18 }}>
      <div className="panel-heading">
        <h3>
          Decisions awaiting your approval <span className="count-badge">{pending.length}</span>
        </h3>
        {pending.length ? (
          <div className="approval-actions">
            <button className="button secondary small" disabled={!!busy || !notEmailed} onClick={() => post("/api/approvals", { action: "send_digest" }, "digest", (j) => `Approval list emailed to ${((j.managers as string[]) ?? []).join(", ") || "the manager"}.`)}>
              {busy === "digest" ? <Loader2 size={13} className="animate-spin" /> : <MailCheck size={13} />}
              {notEmailed ? `Email list to manager (${notEmailed})` : "List emailed"}
            </button>
            <button className="button primary small" disabled={!!busy} onClick={() => post("/api/approvals", { action: "approve_all" }, "all", (j) => `${((j.results as Array<{ ok: boolean }>) ?? []).filter((r) => r.ok).length} approved and sent.`)}>
              {busy === "all" ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              Approve all
            </button>
          </div>
        ) : null}
      </div>
      <p className="tiny muted" style={{ margin: "0 24px 12px" }}>
        Creator replies are classified by the rules but nothing is sent until you approve. Approve here, or reply to the approval email with APPROVE ALL, APPROVE INV-… or REJECT INV-…
      </p>
      {msg ? <div className={`notice ${msg.ok ? "ok" : "bad"}`} style={{ margin: "0 24px 12px" }}>{msg.text}</div> : null}
      {pending.length === 0 ? (
        <p className="tiny muted" style={{ margin: "0 24px 20px" }}>Nothing waiting.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Invite</th><th>Creator</th><th>Classification</th><th>Status change</th><th>Creator said</th><th>Reason</th><th>Email preview</th><th>Approval email</th><th />
              </tr>
            </thead>
            <tbody>
              {pending.map((p) => (
                <tr key={p.id}>
                  <td><Link className="invite-id" href={`/invitations/${p.invitationId}`}>{p.inviteId}</Link></td>
                  <td>
                    <div className="creator-cell">
                      <span className="avatar" aria-hidden>{initials(p.creatorName)}</span>
                      <div className="creator-text"><strong>{p.creatorName}</strong><small>{p.creatorEmail}</small></div>
                    </div>
                  </td>
                  <td><span className={`class-pill ${pill(p.classification)}`}>{p.classification}</span><span className="max-fee">{p.rule}</span></td>
                  <td className="tiny">{human(p.previousStatus)} → <b>{human(p.proposedStatus)}</b></td>
                  <td style={{ whiteSpace: "normal", minWidth: 200, maxWidth: 260 }} className="tiny">“{p.replyText}”</td>
                  <td style={{ whiteSpace: "normal", minWidth: 200, maxWidth: 280 }} className="tiny">{p.reason}</td>
                  <td style={{ whiteSpace: "normal", minWidth: 260 }}><EmailPreviews previews={p.previews} /></td>
                  <td className="tiny">{p.emailed ? <span className="status status-confirmed"><span />Sent</span> : <span className="status status-negotiating"><span />Not yet</span>}</td>
                  <td>
                    <div className="approval-actions" style={{ flexWrap: "nowrap" }}>
                      <button className="button primary small" disabled={!!busy} onClick={() => post(`/api/approvals/${p.id}`, { action: "approve" }, p.id, (j) => `${p.inviteId}: ${String(j.detail)}`)}>
                        {busy === p.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                        Approve
                      </button>
                      <button className="button ghost small" disabled={!!busy} onClick={() => post(`/api/approvals/${p.id}`, { action: "reject" }, `r${p.id}`, () => `${p.inviteId}: rejected, nothing sent.`)} aria-label={`Reject ${p.inviteId}`}>
                        <X size={13} />
                        Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {recent.length ? (
        <details style={{ margin: "14px 24px 20px" }}>
          <summary className="tiny muted" style={{ cursor: "pointer" }}>Recently decided ({recent.length})</summary>
          <div className="table-scroll" style={{ marginTop: 8 }}>
            <table>
              <thead>
                <tr><th>Invite</th><th>Creator</th><th>Classification</th><th>Outcome</th><th>By</th></tr>
              </thead>
              <tbody>
                {recent.map((r) => (
                  <tr key={r.id}>
                    <td className="invite-id">{r.inviteId}</td>
                    <td>{r.creatorName}</td>
                    <td><span className={`class-pill ${pill(r.classification)}`}>{r.classification}</span></td>
                    <td style={{ whiteSpace: "normal" }}>{human(r.status)}: {r.result}</td>
                    <td className="tiny">{r.decidedBy ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </section>
  );
}
