"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";

/** Settings: delete all campaign data after typing RESET. */
export function ResetData({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [optOuts, setOptOuts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function reset() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/admin/reset", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: text.trim(), clearOptOuts: optOuts }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      const n = (k: string) => j.removed?.[k] ?? 0;
      setMsg({ ok: true, text: `Done. Removed ${n("uploads")} uploads, ${n("invitations")} invitations, ${n("creators")} creators, ${n("email_messages")} emails, ${n("escalations")} escalations${j.workbooks ? ` and ${j.workbooks} stored workbooks` : ""}.${j.optOutsCleared ? " Opt-out list cleared." : " Opt-outs kept."}` });
      setText("");
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel-body form-col">
      <p className="tiny" style={{ margin: 0, color: "#4b3554" }}>
        Deletes <b>all campaign data</b>: uploads, creators, invitations, emails, negotiations, escalations, approvals, deliverables, summaries and the activity history. Your Gmail
        connection and settings are kept. Emails already sent cannot be recalled. <b>This cannot be undone.</b>
      </p>
      <label style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <input type="checkbox" checked={optOuts} onChange={(e) => setOptOuts(e.target.checked)} disabled={!canEdit || busy} />
        Also clear the opt-out list (only for test addresses; real opt-outs should stay)
      </label>
      <label>
        Type RESET to confirm
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="RESET" disabled={!canEdit || busy} aria-label="Type RESET to confirm" style={{ border: "1px solid #e3d6ea", borderRadius: 8, padding: "8px 10px", fontSize: 12, maxWidth: 220 }} />
      </label>
      <div>
        <button className="button small" style={{ background: "#b4233c", color: "#fff" }} disabled={!canEdit || busy || text.trim() !== "RESET"} onClick={reset}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
          Reset all data
        </button>
      </div>
      {msg ? <div className={`notice ${msg.ok ? "ok" : "bad"}`}>{msg.text}</div> : null}
    </div>
  );
}
