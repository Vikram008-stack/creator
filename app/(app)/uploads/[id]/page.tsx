import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePageSession, scopeOf } from "@/lib/auth/session";
import { getUpload, listInvitations, budgetFor } from "@/services/dashboard/queries";
import { fmtDateTime, humanize } from "@/lib/format";
import { formatINR } from "@/lib/money";
import { KV, PageHeading, Panel, StatusBadge } from "@/components/ui/bits";
import { OUTREACH_ACCOUNTED } from "@/lib/rules/state-machine";

export const dynamic = "force-dynamic";

export default async function UploadDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requirePageSession();
  const scope = scopeOf(s);
  const db = await getDb();
  const d = await getUpload(db, scope, id);
  if (!d) notFound();
  const u = d.upload;
  const invs = await listInvitations(db, scope, { uploadId: id });
  const errors = u.validation_errors as Array<{ sheet: string | null; row: number | null; field: string | null; error_code: string; message: string }>;
  const b = await budgetFor(invs);
  const accounted = invs.filter((i) => OUTREACH_ACCOUNTED.has(i.status)).length;
  return (
    <>
      <PageHeading eyebrow="Upload" title={u.file_name as string} subtitle={`Uploaded ${fmtDateTime(u.uploaded_at as Date)} by ${u.uploaded_by}`} action={<span className="status status-awaiting-reply"><span />{humanize(u.status as string)}</span>} />
      <Panel title="Outreach window">
        <div className="kv-grid">
          <KV label="Invitations">{invs.length}</KV>
          <KV label="Accounted for">{accounted} / {invs.length}</KV>
          <KV label="Deadline">{fmtDateTime(u.outreach_deadline_at as Date)}</KV>
          <KV label="Summary">{u.summary_completed_at ? `Sent ${fmtDateTime(u.summary_completed_at as Date)}` : "Not yet (sent once all are accounted for)"}</KV>
          <KV label="Confirmed spend">{formatINR(b.confirmedSpend)}</KV>
          <KV label="Approved allocation">{formatINR(b.maxApprovedBudget)}</KV>
          <KV label="Budget compliance">{b.compliant ? "PASS" : "FAIL"}</KV>
          <KV label="File hash">{(u.file_hash as string).slice(0, 16)}…</KV>
        </div>
      </Panel>
      <div style={{ height: 18 }} />
      {errors.length ? (
        <Panel title="Validation errors" count={errors.length} subtitle="The upload was rejected; no creator was contacted.">
          <div className="table-scroll"><table className="err-table"><thead><tr><th>Sheet</th><th>Row</th><th>Field</th><th>Code</th><th>Message</th></tr></thead>
            <tbody>{errors.map((e, i) => <tr key={i}><td>{e.sheet ?? "File"}</td><td>{e.row ?? "-"}</td><td>{e.field ?? "-"}</td><td className="mono">{e.error_code}</td><td>{e.message}</td></tr>)}</tbody></table></div>
        </Panel>
      ) : null}
      {d.summaries.map((sm) => (
        <Panel key={sm.id as string} title="Creator outreach summary (snapshot as sent)" subtitle={`To ${sm.manager_email} · ${fmtDateTime(sm.created_at as Date)}`}>
          <div className="panel-body summary-preview"><pre>{sm.body_text as string}</pre></div>
        </Panel>
      ))}
      {invs.length ? (
        <>
          <div style={{ height: 18 }} />
          <Panel title="Invitations in this upload" count={invs.length}>
            <div className="table-scroll"><table><thead><tr><th>Invite</th><th>Creator</th><th>Status</th><th>Confirmed fee</th></tr></thead>
              <tbody>{invs.map((i) => <tr key={i.id}><td><Link className="invite-id" href={`/invitations/${i.id}`}>{i.inviteId}</Link></td><td>{i.creatorName}</td><td><StatusBadge status={i.status} reason={i.statusReason} /></td><td className="fee">{i.status === "CONFIRMED" ? formatINR(i.confirmedFee) : "-"}</td></tr>)}</tbody></table></div>
          </Panel>
        </>
      ) : null}
    </>
  );
}
