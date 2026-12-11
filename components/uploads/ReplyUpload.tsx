"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Info, Loader2, Upload } from "lucide-react";
import type { PreviewMail } from "@/components/approvals/EmailPreviews";

interface Row {
  row: number;
  inviteId: string;
  text: string;
  fromEmail: string | null;
  invitationId: string;
  creatorName: string;
  status: string;
}
interface Approval {
  classification: string;
  decision: string;
  rule: string;
  reason: string;
  from: string;
  to: string;
  previews: PreviewMail[];
}
interface Outcome {
  text: string;
  approval?: Approval;
}
interface ParseResult {
  rows: Row[];
  errors: Array<{ row: number | null; field: string | null; message: string }>;
}

/**
 * TEST MODE: upload a workbook of creator email replies. Each row is delivered as a simulated
 * Resend webhook (one request per reply) and goes through dedupe → routing → sender check →
 * Gemini → rule engine, exactly like a real email.
 */
export function ReplyUpload() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [results, setResults] = useState<Record<number, Outcome>>({});
  const [busy, setBusy] = useState<"parse" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function choose(f: File | null) {
    setFile(f);
    setParsed(null);
    setResults({});
    setError(null);
    setDone(false);
    if (!f) return;
    setBusy("parse");
    try {
      const fd = new FormData();
      fd.append("file", f);
      const r = await fetch("/api/test/replies/parse", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setParsed(j as ParseResult);
      setBusy(null);
      // No extra click: every reply is delivered straight away. Review happens on the dashboard.
      if ((j as ParseResult).rows.length) await processAll(j as ParseResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy((b) => (b === "parse" ? null : b));
    }
  }

  async function processAll(list: ParseResult | null = parsed) {
    if (!list) return;
    setBusy("send");
    for (const r of list.rows) {
      setResults((m) => ({ ...m, [r.row]: { text: "processing…" } }));
      try {
        const res = await fetch("/api/test/simulate-reply", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ invitationId: r.invitationId, text: r.text, from: r.fromEmail ?? undefined }),
        });
        const j = await res.json();
        setResults((m) => ({ ...m, [r.row]: res.ok ? { text: j.result as string, approval: j.approval as Approval | undefined } : { text: `error: ${j.error}` } }));
      } catch (e) {
        setResults((m) => ({ ...m, [r.row]: { text: `error: ${(e as Error).message}` } }));
      }
    }
    setBusy(null);
    setDone(true);
    router.refresh();
  }

  const short = (o: Outcome | undefined): { text: string; tone: string } | null => {
    if (!o) return null;
    if (o.text === "processing…") return { text: "Delivering…", tone: "status-awaiting-reply" };
    if (/^error/i.test(o.text)) return { text: o.text, tone: "status-declined" };
    if (/quarantin/i.test(o.text)) return { text: "Held aside: not the invited creator", tone: "status-declined" };
    if (o.approval) return { text: "Received · awaiting your review", tone: "status-negotiating" };
    if (/ESCALAT/.test(o.text)) return { text: "Received · escalated to the manager", tone: "status-escalated" };
    return { text: "Received", tone: "status-confirmed" };
  };

  return (
    <div className="stack">
      <div className="upload-rules">
        <Info size={16} />
        <p>
          Each row is one creator email. It is delivered like a real reply (webhook → sender check → Gemini → rules), so escalations, counteroffers and confirmations happen
          exactly as they would by email. Upload the matching roster first. Blank <b>from_email</b> = the invited creator; any other address is quarantined.
        </p>
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <a className="button secondary small" href="/samples/glowleaf-sample-roster.xlsx" download>
          <Download size={13} />
          Sample roster (12 creators)
        </a>
        <a className="button secondary small" href="/samples/glowleaf-sample-creator-replies.xlsx" download>
          <Download size={13} />
          Sample creator replies (15 emails)
        </a>
      </div>
      <div
        className={`dropzone ${drag ? "dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void choose(e.dataTransfer.files?.[0] ?? null);
        }}
      >
        <span className="upload-icon">
          <FileSpreadsheet size={24} />
        </span>
        <h3>{file ? file.name : "Drop the creator replies workbook here"}</h3>
        <p>Sheet “Replies” with columns invite_id, reply_text and optional from_email · rows are processed top to bottom</p>
        <input ref={input} type="file" accept=".xlsx" className="sr-only" aria-label="Choose replies workbook" onChange={(e) => void choose(e.target.files?.[0] ?? null)} />
        <button type="button" className="button secondary" onClick={() => input.current?.click()} disabled={!!busy}>
          <Upload size={14} />
          {file ? "Choose a different file" : "Browse files"}
        </button>
      </div>

      {busy === "parse" ? (
        <div className="notice info" role="status">
          Reading replies…
        </div>
      ) : null}
      {error ? (
        <div className="notice bad" role="alert">
          {error}
        </div>
      ) : null}
      {parsed?.errors.length ? (
        <div className="validation-errors" role="alert">
          <h4>
            <AlertTriangle size={15} />
            {parsed.errors.length} row{parsed.errors.length === 1 ? "" : "s"} skipped
          </h4>
          <ul>
            {parsed.errors.map((e, i) => (
              <li key={i}>
                {e.row ? `Row ${e.row}` : "File"}
                {e.field ? ` / ${e.field}` : ""}: {e.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {parsed?.rows.length ? (
        <section className="panel">
          <div className="panel-heading">
            <h3>
              Replies to deliver <span className="count-badge">{parsed.rows.length}</span>
            </h3>
            <span className="tiny muted">
              {busy === "send" ? <><Loader2 size={13} className="animate-spin" /> Delivering {Object.values(results).filter((o) => o.text !== "processing…").length}/{parsed.rows.length}…</> : done ? "All delivered" : ""}
            </span>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Invite</th>
                  <th>Creator</th>
                  <th>Reply</th>
                  <th>From</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {parsed.rows.map((r) => (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td className="invite-id">{r.inviteId}</td>
                    <td>{r.creatorName}</td>
                    <td style={{ whiteSpace: "normal", minWidth: 260 }}>{r.text}</td>
                    <td>{r.fromEmail ?? "creator"}</td>
                    <td style={{ whiteSpace: "normal" }}>
                      {short(results[r.row]) ? <span className={`status ${short(results[r.row])!.tone}`}><span />{short(results[r.row])!.text}</span> : <span className="muted tiny">waiting</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
      {done ? (
        <div className="validation-success" role="status">
          <CheckCircle2 size={20} />
          <div>
            <b>All {parsed?.rows.length ?? 0} replies delivered. Nothing has been sent to any creator.</b>
            <p>Each reply has been classified with a reason. Review the evaluation and approve on the dashboard; escalations have gone to the manager&apos;s email.</p>
            <a className="button primary small" href="/escalations?view=approvals" style={{ marginTop: 8 }}>Review on dashboard →</a>
          </div>
        </div>
      ) : null}
    </div>
  );
}
