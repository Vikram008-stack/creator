/** Exports every automated test case with its latest result to test-data/Glowleaf_Test_Cases.xlsx. */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

const v = JSON.parse(fs.readFileSync("test-results/vitest-results.json", "utf8")) as { testResults: Array<{ name: string; assertionResults: Array<{ ancestorTitles: string[]; title: string; status: string; duration?: number }> }> };
const rubric = JSON.parse(fs.readFileSync("test-results/rubric-results.json", "utf8")) as Array<Record<string, string | boolean>>;
const pw = fs.existsSync("test-results/playwright-results.json") ? JSON.parse(fs.readFileSync("test-results/playwright-results.json", "utf8")) : null;

const wb = new ExcelJS.Workbook();
const style = (ws: ExcelJS.Worksheet) => {
  ws.getRow(1).eachCell((c) => {
    c.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF14412F" } };
  });
  ws.views = [{ state: "frozen", ySplit: 1 }];
};
const color = (cell: ExcelJS.Cell, ok: boolean) => (cell.font = { bold: true, color: { argb: ok ? "FF1E7A4F" : "FFB3261E" } });

const groups: Array<[string, string, (f: string) => boolean]> = [
  ["File validation (24)", "24 supplied validation conditions + business rules", (f) => f.endsWith("validation.test.ts")],
  ["Acceptance T01-T40", "Mandatory acceptance tests from the build prompt", (f) => f.endsWith("acceptance.test.ts")],
  ["Rules & units", "Rule engine, state machine, money, budget, email guard, parsers", (f) => f.endsWith("rules.test.ts")],
  ["Demo & sample data", "8-creator demo flow and the shipped sample files", (f) => f.endsWith("demo-flow.test.ts") || f.endsWith("sample-data.test.ts")],
];

const sum = wb.addWorksheet("Summary");
sum.columns = [{ header: "Suite", key: "s", width: 30 }, { header: "What it covers", key: "w", width: 62 }, { header: "Tests", key: "n", width: 8 }, { header: "Passed", key: "p", width: 8 }, { header: "Failed", key: "f", width: 8 }];
style(sum);

const rubricWs = wb.addWorksheet("Rubric (117)");
rubricWs.columns = [
  { header: "ID", key: "id", width: 8 }, { header: "Area", key: "area", width: 13 }, { header: "Test case", key: "title", width: 40 }, { header: "Critical", key: "critical", width: 9 },
  { header: "Setup", key: "setup", width: 32 }, { header: "Input / action", key: "input", width: 46 }, { header: "Expected", key: "expected", width: 44 },
  { header: "Result", key: "status", width: 9 }, { header: "Actual result", key: "actual", width: 54 },
];
style(rubricWs);
for (const r of rubric) {
  const row = rubricWs.addRow({ ...r, critical: r.critical ? "Yes" : "" });
  row.alignment = { wrapText: true, vertical: "top" };
  color(row.getCell("status"), r.status === "PASS");
}
sum.addRow({ s: "Rubric (117)", w: "Glowleaf System Rubric V1.0 — 11 areas, reference fixture ₹10,000 / ₹14,000", n: rubric.length, p: rubric.filter((r) => r.status === "PASS").length, f: rubric.filter((r) => r.status !== "PASS").length });

for (const [name, what, match] of groups) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.columns = [{ header: "#", key: "i", width: 5 }, { header: "Group", key: "g", width: 40 }, { header: "Test case", key: "t", width: 90 }, { header: "Result", key: "r", width: 9 }];
  style(ws);
  let i = 0, pass = 0;
  for (const f of v.testResults.filter((x) => match(x.name))) {
    for (const a of f.assertionResults) {
      i += 1;
      const ok = a.status === "passed";
      if (ok) pass += 1;
      const row = ws.addRow({ i, g: a.ancestorTitles.join(" › "), t: a.title, r: ok ? "PASS" : "FAIL" });
      row.alignment = { wrapText: true, vertical: "top" };
      color(row.getCell("r"), ok);
    }
  }
  sum.addRow({ s: name, w: what, n: i, p: pass, f: i - pass });
}

if (pw) {
  const ws = wb.addWorksheet("Browser (Playwright)");
  ws.columns = [{ header: "#", key: "i", width: 5 }, { header: "End-to-end test", key: "t", width: 100 }, { header: "Result", key: "r", width: 9 }];
  style(ws);
  const specs: Array<{ title: string; ok: boolean }> = [];
  const walk = (s: { specs?: Array<{ title: string; ok: boolean }>; suites?: unknown[] }) => {
    for (const sp of s.specs ?? []) specs.push(sp);
    for (const c of (s.suites ?? []) as Array<typeof s>) walk(c);
  };
  for (const s of pw.suites) walk(s);
  specs.forEach((s, i) => color(ws.addRow({ i: i + 1, t: s.title, r: s.ok ? "PASS" : "FAIL" }).getCell("r"), s.ok));
  sum.addRow({ s: "Browser (Playwright)", w: "Production build in Chrome: sign-in gate, invalid upload, full flows, all pages", n: specs.length, p: specs.filter((s) => s.ok).length, f: specs.filter((s) => !s.ok).length });
}
const out = path.join("test-data", "Glowleaf_Test_Cases.xlsx");
await wb.xlsx.writeFile(out);
console.log("wrote", out);
