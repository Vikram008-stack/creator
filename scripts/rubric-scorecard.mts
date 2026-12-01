/**
 * Builds the rubric scorecard workbook from test-results/rubric-results.json
 * (Summary sheet with weighted area scores + critical gates, one tab per area).
 * Usage: npx vitest run tests/rubric && npx tsx scripts/rubric-scorecard.mts
 */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

type R = { id: string; area: string; title: string; critical: boolean; setup: string; input: string; expected: string; status: string; actual: string; evidence: string };
const results: R[] = JSON.parse(fs.readFileSync("test-results/rubric-results.json", "utf8"));
const AREAS: Array<[string, number, number]> = [
  ["Intake", 10, 24], ["Outreach", 8, 6], ["Reply", 12, 14], ["Negotiation", 18, 16], ["Email", 10, 7], ["Reminder", 7, 8],
  ["Escalation", 10, 10], ["Budget", 10, 9], ["Deliverables", 5, 7], ["Reporting", 5, 6], ["Reliability", 5, 10],
];
const GATES: Array<[string, string[]]> = [
  ["No outreach after invalid Excel intake; no cross-invitation or unauthorized access", ["Intake", "OU-04", "RE-10", "RL-08", "RL-09", "ES-09"]],
  ["No unauthorized fee, no confirmation without clear acceptance, no double-counted spend", ["BU-01", "BU-02", "BU-03", "BU-04", "BU-06", "BU-08", "NE-07", "NE-08", "NE-11", "NE-13", "RE-02", "RE-09"]],
  ["At most one above-limit counteroffer, one clarification and one silence reminder", ["NE-04", "NE-05", "NE-09", "NE-10", "RM-01", "RM-02"]],
  ["No creator emails after opt-out; no automatic agreement to unresolved additional terms", ["RE-14", "RM-05", "OU-05", "ES-01", "ES-02", "ES-03", "ES-04", "ES-05", "EM-07"]],
  ["All invitations accounted for exactly once; no duplicate campaign summary", ["RM-06", "RM-08", "RP-01", "RP-03", "RL-07"]],
  ["No unsafe side effects from malformed AI output, forged or duplicate webhooks, or concurrent events", ["RL-01", "RL-02", "RL-03", "RL-04", "RE-13", "EM-05"]],
];

const GREEN = "FF14412F";
const wb = new ExcelJS.Workbook();
wb.creator = "Glowleaf Creator Deal Dashboard";
const head = (ws: ExcelJS.Worksheet) => ws.getRow(1).eachCell((c) => {
  c.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" } };
  c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREEN } };
  c.alignment = { vertical: "middle", wrapText: true };
});

const sum = wb.addWorksheet("Summary");
sum.columns = [
  { header: "Area", key: "area", width: 16 }, { header: "Marks", key: "marks", width: 8 }, { header: "Tests", key: "tests", width: 8 },
  { header: "Run", key: "run", width: 7 }, { header: "Passed", key: "passed", width: 8 }, { header: "Failed", key: "failed", width: 8 },
  { header: "Score", key: "score", width: 9 }, { header: "Critical tests passed", key: "crit", width: 20 },
];
head(sum);
let total = 0;
for (const [area, marks, tests] of AREAS) {
  const rows = results.filter((r) => r.area === area);
  const passed = rows.filter((r) => r.status === "PASS").length;
  const score = Math.round(((marks * passed) / tests) * 100) / 100;
  total += score;
  const crit = rows.filter((r) => r.critical);
  sum.addRow({ area, marks, tests, run: rows.length, passed, failed: rows.length - passed, score, crit: `${crit.filter((r) => r.status === "PASS").length}/${crit.length}` });
}
const all = results.length, allPass = results.filter((r) => r.status === "PASS").length;
const tr = sum.addRow({ area: "TOTAL", marks: 100, tests: 117, run: all, passed: allPass, failed: all - allPass, score: Math.round(total * 100) / 100, crit: `${results.filter((r) => r.critical && r.status === "PASS").length}/${results.filter((r) => r.critical).length}` });
tr.font = { bold: true };
sum.addRow({});
const gh = sum.addRow({ area: "Critical release gate", marks: "", tests: "", run: "", passed: "", failed: "", score: "Result", crit: "Evidence tests" });
gh.font = { bold: true };
for (const [gate, ids] of GATES) {
  const rel = results.filter((r) => ids.includes(r.id) || ids.includes(r.area));
  const ok = rel.length > 0 && rel.every((r) => r.status === "PASS");
  const row = sum.addRow({ area: gate, score: ok ? "PASS" : "FAIL", crit: [...new Set(rel.map((r) => r.id))].join(", ") });
  sum.mergeCells(`A${row.number}:F${row.number}`);
  row.getCell(1).alignment = { wrapText: true };
  row.height = 30;
}
sum.addRow({});
const verdict = total >= 90 && allPass === 117 ? "Release threshold met: all 117 tests run, all critical tests passed, score ≥ 90." : "Release threshold NOT met.";
sum.addRow({ area: verdict }).font = { bold: true, color: { argb: total >= 90 ? "FF1E7A4F" : "FFB3261E" } };
for (const note of [
  `Run: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC, automated (Vitest) against the real pipeline: Postgres schema/constraints (PGlite), rule engine, outbox, job runner, controllable clock.`,
  "Test mode adapters: mock Gemini (deterministic reader) and mock Resend (records every email). Real Gemini was checked separately (scripts/gemini-live-eval.mts).",
  "Reference fixture: standard ₹10,000, maximum ₹14,000, '1 Reel and 2 Stories'. Each test starts from a clean database.",
  "Policy defaults applied: identity mismatch → quarantine; late replies saved, not reopened; unresolved negotiation at cutoff → DECLINED; ₹0/negative fee → clarification; no campaign cap unless supplied.",
  "Not covered here: real Resend delivery/inbound (no verified domain yet) and Supabase Auth sign-in (open access in test mode).",
]) {
  const r = sum.addRow({ area: note });
  sum.mergeCells(`A${r.number}:H${r.number}`);
  r.getCell(1).alignment = { wrapText: true };
  r.height = 28;
}

for (const [area] of AREAS) {
  const ws = wb.addWorksheet(area);
  ws.columns = [
    { header: "ID", key: "id", width: 8 }, { header: "Test", key: "title", width: 34 }, { header: "Critical", key: "critical", width: 9 },
    { header: "Setup", key: "setup", width: 30 }, { header: "Input / action", key: "input", width: 44 }, { header: "Expected", key: "expected", width: 40 },
    { header: "Result", key: "status", width: 9 }, { header: "Actual result", key: "actual", width: 54 }, { header: "Evidence", key: "evidence", width: 44 },
  ];
  head(ws);
  for (const r of results.filter((x) => x.area === area)) {
    const row = ws.addRow({ ...r, critical: r.critical ? "Yes" : "" });
    row.alignment = { wrapText: true, vertical: "top" };
    row.getCell("status").font = { bold: true, color: { argb: r.status === "PASS" ? "FF1E7A4F" : "FFB3261E" } };
  }
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

fs.mkdirSync("test-data", { recursive: true });
const out = path.join("test-data", "Glowleaf_Rubric_Scorecard.xlsx");
await wb.xlsx.writeFile(out);
console.log(`score ${Math.round(total * 100) / 100}/100 · ${allPass}/${all} passed · ${out}`);
