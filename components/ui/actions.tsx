"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, ShieldCheck, ThumbsDown, HelpCircle } from "lucide-react";

async function postJson(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

export function EscalationDecision({ escalationId, maxFee, canDecide, requestedTerms = [] }: { escalationId: string; maxFee: string; canDecide: boolean; requestedTerms?: string[] }) {
  const router = useRouter();
  const [terms, setTerms] = useState("");
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirming, setConfirming] = useState<{ command: string; label: string } | null>(null);

  async function send(command: string) {
    setBusy(true);
    setMsg(null);
    try {
      const out = await postJson(`/api/escalations/${escalationId}/decision`, { command });
      setMsg({ ok: !!out.accepted, text: `${out.outcome}: ${out.detail}` });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  if (!canDecide) return <p className="tiny muted">Only the invitation&apos;s manager can decide.</p>;
  const asked = requestedTerms.filter(Boolean);
  return (
    <div>
      <p className="tiny" style={{ margin: "0 0 10px" }}>
        Creator asked for: <b>{asked.length ? asked.join("; ") : "terms outside the brief (see their message)"}</b>
      </p>
      {confirming ? (
        <div className="notice warn" role="alertdialog" aria-label="Confirm decision">
          <p>
            <b>{confirming.label}</b>: this emails the creator and cannot be undone.
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <button className="button primary small" onClick={() => send(confirming.command)} disabled={busy}>
              {busy ? <Loader2 size={12} className="animate-spin" /> : null}Confirm
            </button>
            <button className="button ghost small" onClick={() => setConfirming(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="action-grid">
            <button onClick={() => setConfirming({ command: "YES", label: "Yes, approve what the creator asked for" })} disabled={busy}>
              <ShieldCheck size={14} />
              Yes, approve<small>Creator is asked to confirm</small>
            </button>
            <button onClick={() => setConfirming({ command: "NO", label: "No, reject the extra terms" })} disabled={busy}>
              <ThumbsDown size={14} />
              No, reject<small>Standard brief re-offered</small>
            </button>
          </div>
          <div style={{ display: "flex", gap: 14, marginTop: 10, flexWrap: "wrap" }}>
            <button className="link-button tiny" onClick={() => setConfirming({ command: "REQUEST CLARIFICATION", label: "Ask the creator to clarify" })} disabled={busy}>
              <HelpCircle size={12} /> Ask the creator to clarify
            </button>
            <button className="link-button tiny" onClick={() => setCustom((v) => !v)} disabled={busy}>
              Approve different wording…
            </button>
          </div>
          {custom ? (
            <div style={{ marginTop: 10 }}>
              <textarea aria-label="Terms you approve" value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="e.g. 3-month category exclusivity for serums only" maxLength={500} />
              <button className="button secondary small" style={{ marginTop: 6 }} disabled={busy || terms.trim().length < 3} onClick={() => setConfirming({ command: `APPROVE TERMS: ${terms.trim()}`, label: `Approve: ${terms.trim()}` })}>
                Approve this wording
              </button>
            </div>
          ) : null}
        </>
      )}
      <p className="field-hint">Approval can never raise the fee above the approved maximum of {maxFee}. The creator must still reply with a clear yes before the deal is confirmed.</p>
      {msg ? (
        <div className={`notice ${msg.ok ? "ok" : "bad"}`} style={{ marginTop: 10 }} role="status">
          {msg.text}
        </div>
      ) : null}
    </div>
  );
}

export function VerifyButton({ id, disabled }: { id: string; disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span>
      <button
        className="asset-edit-button"
        disabled={disabled || busy}
        onClick={async () => {
          if (!window.confirm("Mark this deliverable as verified? Only do this after checking the content meets the brief.")) return;
          setBusy(true);
          setErr(null);
          try {
            await postJson(`/api/deliverables/${id}/verify`, {});
            router.refresh();
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <CheckCircle2 size={12} />
        Verify
      </button>
      {err ? <small className="tiny" style={{ color: "#a0574c" }}>{err}</small> : null}
    </span>
  );
}

export function TimingForm({ reminder, resolution, canEdit }: { reminder: number; resolution: number; canEdit: boolean }) {
  const router = useRouter();
  const [r1, setR1] = useState(reminder);
  const [r2, setR2] = useState(resolution);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="form-col"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!window.confirm(`Change timing to reminder at ${r1} min and resolution at ${r2} min? Applies to uploads made after this change.`)) return;
        setBusy(true);
        try {
          await postJson("/api/settings", { reminderIntervalMinutes: r1, resolutionTimeoutMinutes: r2 });
          setMsg({ ok: true, text: "Saved. New uploads use these values." });
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: (err as Error).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="form-row">
        <label>
          Reminder after (minutes)
          <input className="input" type="number" min={1} value={r1} onChange={(e) => setR1(Number(e.target.value))} disabled={!canEdit} />
        </label>
        <label>
          Resolution deadline (minutes after upload)
          <input className="input" type="number" min={2} value={r2} onChange={(e) => setR2(Number(e.target.value))} disabled={!canEdit} />
        </label>
      </div>
      <p className="field-hint">The case requires every invitation to be accounted for within two hours (120 min). The 60-minute reminder is an implementation default; it must come before the deadline.</p>
      <div>
        <button className="button primary small" type="submit" disabled={!canEdit || busy}>
          Save timing
        </button>
      </div>
      {msg ? <div className={`notice ${msg.ok ? "ok" : "bad"}`}>{msg.text}</div> : null}
    </form>
  );
}
