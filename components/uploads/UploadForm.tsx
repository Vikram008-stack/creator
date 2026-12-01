"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Info, Loader2, Rocket, Upload } from "lucide-react";

interface VError {
  sheet: string | null;
  row: number | null;
  field: string | null;
  error_code: string;
  message: string;
  condition?: number;
}
interface Preview {
  valid: boolean;
  errors: VError[];
  warnings: VError[];
  creators: Array<{ row: number; creatorId: string; name: string; email: string; niche: string; standardFee: number; maxFee: number }>;
  invitations: Array<{ row: number; inviteId: string; creatorId: string; campaign: string; product: string | null; deliverables: string; postDeadline: string; managerEmail: string }>;
}
interface Outcome {
  uploadId: string;
  status: "INVALID" | "DUPLICATE" | "LAUNCHED";
  errors: VError[];
  invitations: number;
  campaigns: string[];
}

const inr = (p: number) => `₹${Math.floor(p / 100).toLocaleString("en-IN")}`;

export function UploadForm({ testMode, managerEmail }: { testMode: boolean; managerEmail: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<"validate" | "launch" | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  const step = outcome ? 3 : preview ? 2 : file ? 1 : 0;

  async function post<T>(url: string, f: File): Promise<T> {
    const fd = new FormData();
    fd.append("file", f);
    const r = await fetch(url, { method: "POST", body: fd });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j as T;
  }

  async function choose(f: File | null) {
    setFile(f);
    setPreview(null);
    setOutcome(null);
    setError(null);
    if (!f) return;
    setBusy("validate");
    try {
      setPreview(await post<Preview>("/api/uploads/validate", f));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function launch() {
    if (!file) return;
    setBusy("launch");
    setError(null);
    try {
      const o = await post<Outcome>("/api/uploads", file);
      setOutcome(o);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const errors = outcome && outcome.status !== "LAUNCHED" ? outcome.errors : preview?.errors ?? [];

  return (
    <div className="stack">
      <div className="upload-steps" aria-label="Upload progress">
        {["Choose file", "Validate", "Review", "Launch"].map((label, i) => (
          <span key={label} style={{ display: "contents" }}>
            <span className={i < step ? "done" : i === step ? "current" : ""}>
              <b>{i < step ? "✓" : i + 1}</b>
              {label}
            </span>
            {i < 3 ? <i /> : null}
          </span>
        ))}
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
        <h3>{file ? file.name : "Drop the campaign workbook here"}</h3>
        <p>{file ? `${(file.size / 1024).toFixed(1)} KB · .xlsx` : "Excel .xlsx with a Creators sheet and an Invitations sheet · max 5 MB"}</p>
        <input
          ref={input}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          aria-label="Choose workbook"
          onChange={(e) => void choose(e.target.files?.[0] ?? null)}
        />
        <button type="button" className="button secondary" onClick={() => input.current?.click()} disabled={!!busy}>
          <Upload size={14} />
          {file ? "Choose a different file" : "Browse files"}
        </button>
      </div>

      <a className="template-link" href="/Glowleaf_Input_Template.xlsx" download>
        <Download size={16} />
        <span>
          Need the format? <strong>Download the Glowleaf input template</strong>
        </span>
      </a>

      <div className="upload-rules">
        <Info size={16} />
        <p>
          The whole file is validated first. If anything is wrong, <b>nothing is sent to any creator</b> and one consolidated report goes to {managerEmail}.{" "}
          {testMode ? "TEST MODE: creator emails are simulated, never delivered." : "LIVE: valid files start outreach immediately."}
        </p>
      </div>

      {busy === "validate" ? (
        <div className="notice info" role="status">
          <Loader2 size={14} className="animate-spin" style={{ display: "inline", marginRight: 6 }} />
          Validating every sheet, row and field…
        </div>
      ) : null}
      {error ? (
        <div className="notice bad" role="alert">
          {error}
        </div>
      ) : null}

      {errors.length > 0 ? (
        <div className="validation-errors" role="alert">
          <h4>
            <AlertTriangle size={15} />
            {errors.length} problem{errors.length === 1 ? "" : "s"} found — no creator will be contacted
          </h4>
          <div className="table-scroll">
            <table className="err-table">
              <thead>
                <tr>
                  <th>Sheet</th>
                  <th>Row</th>
                  <th>Field</th>
                  <th>Code</th>
                  <th>What&apos;s wrong</th>
                </tr>
              </thead>
              <tbody>
                {errors.map((e, i) => (
                  <tr key={i}>
                    <td>{e.sheet ?? "File"}</td>
                    <td>{e.row ?? "-"}</td>
                    <td>{e.field ?? "-"}</td>
                    <td className="mono">{e.error_code}</td>
                    <td>{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {outcome ? <p style={{ marginTop: 8 }}>A single validation email was sent to {managerEmail}. Fix the file and upload it again.</p> : <p style={{ marginTop: 8 }}>Fix the file and choose it again. Launching is disabled.</p>}
        </div>
      ) : null}

      {preview?.valid && !outcome ? (
        <>
          <div className="validation-success">
            <CheckCircle2 size={20} />
            <div>
              <b>All checks passed.</b>
              <p>
                {preview.creators.length} creators · {preview.invitations.length} invitations · {new Set(preview.invitations.map((i) => i.campaign)).size} campaign(s)
              </p>
            </div>
          </div>
          {preview.warnings.length ? (
            <div className="notice warn">
              {preview.warnings.map((w, i) => (
                <div key={i}>
                  {w.sheet ? `${w.sheet}${w.row ? ` row ${w.row}` : ""}: ` : ""}
                  {w.message}
                </div>
              ))}
            </div>
          ) : null}
          <section className="panel">
            <div className="panel-heading">
              <h3>
                Creator preview <span className="count-badge">{preview.creators.length}</span>
              </h3>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Niche</th>
                    <th>Standard fee</th>
                    <th>Max fee</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.creators.map((c) => (
                    <tr key={c.creatorId}>
                      <td className="invite-id">{c.creatorId}</td>
                      <td>{c.name}</td>
                      <td>{c.email}</td>
                      <td>{c.niche}</td>
                      <td className="fee">{inr(c.standardFee)}</td>
                      <td className="fee">{inr(c.maxFee)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="panel">
            <div className="panel-heading">
              <h3>
                Invitation preview <span className="count-badge">{preview.invitations.length}</span>
              </h3>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Invite</th>
                    <th>Creator</th>
                    <th>Campaign</th>
                    <th>Deliverables</th>
                    <th>Deadline</th>
                    <th>Manager</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.invitations.map((i) => (
                    <tr key={i.inviteId}>
                      <td className="invite-id">{i.inviteId}</td>
                      <td>{i.creatorId}</td>
                      <td>
                        {i.campaign}
                        {i.product ? <span className="max-fee">{i.product}</span> : null}
                      </td>
                      <td>{i.deliverables}</td>
                      <td>{i.postDeadline}</td>
                      <td>{i.managerEmail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <div className="modal-footer" style={{ marginTop: 0 }}>
            <span>Outreach starts at T+0 · one reminder · every invitation resolved by the deadline</span>
            <button type="button" className="button primary" onClick={launch} disabled={busy !== null}>
              {busy === "launch" ? <Loader2 size={14} className="animate-spin" /> : <Rocket size={14} />}
              Upload &amp; launch outreach
            </button>
          </div>
        </>
      ) : null}

      {outcome?.status === "LAUNCHED" ? (
        <div className="validation-success" role="status">
          <CheckCircle2 size={20} />
          <div>
            <b>Outreach launched for {outcome.invitations} invitations.</b>
            <p>
              Campaign(s): {outcome.campaigns.join(", ")}. <a className="text-button" href={`/uploads/${outcome.uploadId}`}>Track this upload →</a>
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
