import { Mail, ShieldAlert } from "lucide-react";

export interface PreviewMail {
  audience: "CREATOR" | "MANAGER";
  kind: string;
  to: string;
  subject: string;
  text: string;
}

/** The emails a held decision will send once approved: who gets it, subject and full body. */
export function EmailPreviews({ previews, open = false }: { previews: PreviewMail[]; open?: boolean }) {
  if (!previews.length) return <p className="tiny muted" style={{ margin: "6px 0 0" }}>No email is sent for this decision.</p>;
  return (
    <div className="mail-previews">
      {previews.map((p, i) => (
        <details key={i} className="mail-preview" open={open}>
          <summary>
            {p.audience === "MANAGER" ? <ShieldAlert size={12} aria-hidden /> : <Mail size={12} aria-hidden />}
            <b>{p.audience === "MANAGER" ? "Escalation email to manager" : "Email to creator"}</b>
            <span className="mail-to">{p.to}</span>
          </summary>
          <div className="mail-head">
            <div><small>To</small> {p.to}</div>
            <div><small>Subject</small> {p.subject}</div>
          </div>
          <pre className="mail-body">{p.text}</pre>
        </details>
      ))}
    </div>
  );
}
