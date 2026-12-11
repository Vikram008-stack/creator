import { CheckCircle2, XCircle } from "lucide-react";
import type { Evaluation } from "@/services/approvals/evaluation";

const tone = (label: string) => (/CONFIRM/.test(label) ? "class-confirm" : /ESCALAT/.test(label) ? "class-escalate" : /DECLINE|OPT-OUT|HELD ASIDE/.test(label) ? "class-decline" : "class-other");

/** Evaluation of the replies under review: classification breakdown + rubric checks. */
export function EvaluationPanel({ ev }: { ev: Evaluation }) {
  const passed = ev.checks.filter((c) => c.pass).length;
  return (
    <section className="panel" style={{ marginBottom: 18 }}>
      <div className="panel-heading">
        <h3>
          Evaluation <span className="count-badge">{passed}/{ev.checks.length} checks passed</span>
        </h3>
        <span className="tiny muted">{ev.replies} replies in this review</span>
      </div>
      <div className="panel-body">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
          {ev.breakdown.length ? ev.breakdown.map((b) => (
            <span key={b.label} className={`class-pill ${tone(b.label)}`}>{b.count} × {b.label}</span>
          )) : <span className="tiny muted">No replies waiting for review.</span>}
        </div>
        <div className="eval-grid">
          {ev.checks.map((c) => (
            <div key={c.label} className={`eval-check ${c.pass ? "ok" : "bad"}`}>
              {c.pass ? <CheckCircle2 size={15} aria-hidden /> : <XCircle size={15} aria-hidden />}
              <div>
                <b>{c.label}</b>
                <small>{c.detail}</small>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
