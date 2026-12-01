"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Settings switch: hold every creator-reply decision for manager approval. */
export function ApprovalToggle({ on, canEdit }: { on: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(on);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function flip() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/settings/approval", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: !value }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setValue(j.approvalRequired);
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel-body form-col">
      <label style={{ flexDirection: "row", alignItems: "center", gap: 10, fontSize: 11, color: "#4b3554" }}>
        <input type="checkbox" checked={value} disabled={!canEdit || busy} onChange={flip} />
        Manager approves every decision before any email goes to a creator
      </label>
      <p className="field-hint" style={{ margin: 0 }}>
        {value
          ? "ON: replies are classified (confirm, counteroffer, clarify, decline, escalate) with a reason and an email preview, then emailed to the manager as one list. Nothing is sent until the manager replies APPROVE ALL / APPROVE INV-… or approves on the Escalations page."
          : "OFF: the rules act on each reply immediately and send the reply email automatically."}
      </p>
      {err ? <div className="notice bad">{err}</div> : null}
    </div>
  );
}
