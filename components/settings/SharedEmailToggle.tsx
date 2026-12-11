"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Settings switch: allow several creators to share one email address (testing with one inbox). */
export function SharedEmailToggle({ on, canEdit }: { on: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(on);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function flip() {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch("/api/settings/shared-emails", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: !value }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setValue(j.allowSharedCreatorEmails);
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
        Allow the same email for several creators
      </label>
      <p className="field-hint" style={{ margin: 0 }}>
        {value
          ? "ON: creators may share one email address (handy for testing with your own inbox). Duplicates show as a warning and the upload goes through. Note: an opt-out from that address stops emails to every creator using it."
          : "OFF (case rule #20): a roster where two creators share an email address is rejected and nobody is contacted."}
      </p>
      {err ? <div className="notice bad">{err}</div> : null}
    </div>
  );
}
