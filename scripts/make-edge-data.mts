/**
 * 40-row tough test files in the exact input-template format (filled into
 * reference/Glowleaf_Input_Template.xlsx), written to test-data/ and public/samples/:
 *   glowleaf-40-roster.xlsx            valid, edge-valid data, INV-201..240
 *   glowleaf-40-creator-replies.xlsx   replies with level, scenario and expected outcome + Test plan
 *   glowleaf-40-roster-invalid.xlsx    40 rows with planted defects + "Expected errors" sheet (checked)
 */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { EDGE_CASES, edgeCreators, edgeInvitations, edgeReplyRows } from "../lib/demo/edge-data";
import { validateWorkbookFile } from "../lib/validation/validate";

const TEMPLATE = path.join("reference", "Glowleaf_Input_Template.xlsx");
const CREATOR_COLS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
const INVITE_COLS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

async function template() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(TEMPLATE);
  return wb;
}
function fill(ws: ExcelJS.Worksheet, cols: readonly string[], rows: Array<Record<string, unknown>>) {
  const styles = cols.map((_, i) => ({ ...ws.getRow(2).getCell(i + 1).style }));
  ws.spliceRows(2, ws.rowCount - 1);
  rows.forEach((r, idx) => {
    const row = ws.getRow(idx + 2);
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = (r[c] ?? null) as ExcelJS.CellValue;
      cell.style = styles[i];
      if (r[c] instanceof Date) cell.numFmt = "yyyy-mm-dd";
    });
    row.commit();
  });
}
function addSheet(wb: ExcelJS.Workbook, name: string, cols: Array<{ header: string; key: string; width: number }>, rows: Array<Record<string, unknown>>) {
  const head = wb.getWorksheet("Creators")?.getRow(1).getCell(1).style;
  const ws = wb.addWorksheet(name);
  ws.columns = cols;
  ws.getRow(1).eachCell((c) => {
    c.style = head ? { ...head } : { font: { bold: true } };
  });
  for (const r of rows) ws.addRow(r).eachCell((c) => (c.alignment = { wrapText: true, vertical: "top" }));
  ws.views = [{ state: "frozen", ySplit: 1 }];
  return ws;
}
const buf = async (wb: ExcelJS.Workbook) => new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);

// 1) Valid roster (template sheets only)
const rosterWb = await template();
fill(rosterWb.getWorksheet("Creators")!, CREATOR_COLS, edgeCreators());
fill(rosterWb.getWorksheet("Invitations")!, INVITE_COLS, edgeInvitations());
const roster = await buf(rosterWb);
const v = await validateWorkbookFile("glowleaf-40-roster.xlsx", roster, { today: new Date().toISOString().slice(0, 10) });
if (!v.valid) throw new Error(`Valid roster failed validation: ${v.errors.map((e) => e.error_code).join(", ")}`);

// 2) Replies workbook (template header style)
const repliesWb = await template();
repliesWb.removeWorksheet(repliesWb.getWorksheet("Creators")!.id);
repliesWb.removeWorksheet(repliesWb.getWorksheet("Invitations")!.id);
const tpl = await template();
const headStyle = tpl.getWorksheet("Creators")!.getRow(1).getCell(1).style;
const replies = repliesWb.addWorksheet("Replies");
replies.columns = [
  { header: "invite_id", key: "invite_id", width: 11 },
  { header: "reply_text", key: "reply_text", width: 80 },
  { header: "from_email", key: "from_email", width: 30 },
  { header: "level", key: "level", width: 11 },
  { header: "scenario", key: "scenario", width: 48 },
  { header: "expected_outcome", key: "expected", width: 60 },
];
replies.getRow(1).eachCell((c) => (c.style = { ...headStyle }));
for (const r of edgeReplyRows()) replies.addRow({ ...r, from_email: r.from_email || null }).eachCell((c) => (c.alignment = { wrapText: true, vertical: "top" }));
replies.views = [{ state: "frozen", ySplit: 1 }];
const plan = repliesWb.addWorksheet("Test plan");
plan.columns = [
  { header: "invite_id", key: "id", width: 11 }, { header: "level", key: "level", width: 11 }, { header: "creator", key: "creator", width: 22 },
  { header: "standard / max (₹)", key: "fees", width: 18 }, { header: "scenario", key: "scenario", width: 56 }, { header: "emails", key: "emails", width: 8 },
  { header: "expected final status", key: "status", width: 20 }, { header: "expected fee (₹)", key: "fee", width: 15 }, { header: "what to check", key: "expected", width: 64 },
];
plan.getRow(1).eachCell((c) => (c.style = { ...headStyle }));
for (const c of EDGE_CASES)
  plan.addRow({ id: `INV-${c.n}`, level: c.level, creator: c.name, fees: `${c.std.toLocaleString("en-IN")} / ${c.max.toLocaleString("en-IN")}`, scenario: c.scenario, emails: c.replies.length, status: c.expectedStatus, fee: c.expectedFee ?? "-", expected: c.expected }).eachCell((cell) => (cell.alignment = { wrapText: true, vertical: "top" }));
plan.views = [{ state: "frozen", ySplit: 1 }];
const how = repliesWb.addWorksheet("How to use");
how.getColumn(1).width = 120;
[
  "1. Upload glowleaf-40-roster.xlsx (yellow upload icon next to Overview, or '1 · Upload campaign roster').",
  "2. Click '2 · Upload creator replies' and choose this file, then 'Deliver'. Rows run top to bottom: every creator's 1st email, then the 2nd emails.",
  "3. Final statuses settle at 120 minutes after the roster upload (cron runs every minute): silent creators get one reminder at 60 min, then NO_RESPONSE; open negotiations close as DECLINED.",
  "4. Compare with the 'Test plan' sheet (expected final status + fee). Levels: 1 Easy (10), 2 Medium (10), 3 Hard (10), 4 Extreme (10).",
  "5. Two managers: INV-201..230 report to manager@glowleaf.test, INV-231..240 to brand.manager@glowleaf.test → two separate summaries.",
  "6. Live replies are read by Gemini; a hard case may occasionally differ from the plan. The rules never confirm without a clear yes and never exceed the maximum.",
].forEach((l) => (how.addRow([l]).getCell(1).alignment = { wrapText: true }));
const repliesBuf = await buf(repliesWb);

// 3) Invalid roster: 40 + 40 rows, planted defects, verified against the validator
const C = (i: number) => `C${301 + i}`;
const creators: Array<Record<string, unknown>> = Array.from({ length: 40 }, (_, i) => ({ creator_id: C(i), name: `Test Creator ${301 + i}`, email: `creator${301 + i}@creators.example`, niche: "Skincare", standard_fee: 10000, max_fee: 14000 }));
const invites: Array<Record<string, unknown>> = Array.from({ length: 40 }, (_, i) => ({ invite_id: `INV-${301 + i}`, creator_id: C(i), campaign: "Edge Case Validation", deliverables: "1 Reel and 2 Stories", post_deadline: "2027-06-30", manager_email: "manager@glowleaf.test" }));
const planted: Array<{ sheet: string; row: number; field: string; defect: string; code: string }> = [];
const cr = (i: number, field: string, value: unknown, defect: string, code: string) => {
  creators[i][field] = value;
  planted.push({ sheet: "Creators", row: i + 2, field, defect, code });
};
const iv = (i: number, field: string, value: unknown, defect: string, code: string) => {
  invites[i][field] = value;
  planted.push({ sheet: "Invitations", row: i + 2, field, defect, code });
};
cr(1, "email", "", "Creator email blank", "MISSING_CREATOR_EMAIL");
cr(2, "email", "anu..sharma@creators.example", "Email with double dot", "INVALID_CREATOR_EMAIL");
cr(3, "email", "no-at-sign.creators.example", "Email without @", "INVALID_CREATOR_EMAIL");
cr(4, "standard_fee", 20000, "Standard fee above max (20,000 > 14,000)", "INVALID_FEE_RANGE");
cr(5, "standard_fee", -500, "Negative fee", "NEGATIVE_FEE");
cr(6, "max_fee", "fifteen k", "Fee written as text", "INVALID_DATA_TYPE");
cr(7, "standard_fee", "12000.555", "Fee with three decimals", "INVALID_DATA_TYPE");
cr(8, "name", "", "Name blank", "MISSING_CREATOR_METADATA");
cr(9, "niche", "", "Niche blank", "MISSING_CREATOR_METADATA");
cr(10, "creator_id", "", "creator_id blank", "MISSING_CREATOR_ID");
cr(11, "creator_id", C(0), "Same creator_id as row 2 (C301)", "DUPLICATE_CREATOR");
cr(12, "creator_id", "c303", "ID differs from C303 only by case", "CREATOR_ID_AMBIGUOUS");
cr(13, "email", "CREATOR301@CREATORS.EXAMPLE", "Same email as C301 in upper case", "DUPLICATE_CREATOR_EMAIL");
cr(14, "name", { formula: "CONCAT(\"A\",\"B\")", result: "AB" }, "Formula cell", "UNSAFE_CONTENT");
cr(15, "name", "=cmd|' /C calc'!A0", "Formula-injection text", "UNSAFE_CONTENT");
cr(16, "niche", "+SUM(A1:A9)", "Text starting with +", "UNSAFE_CONTENT");
cr(17, "email", 12345, "Number in the email column", "INVALID_DATA_TYPE");
cr(18, "name", "A".repeat(1200), "1,200-character name", "MALFORMED_DATA");
cr(19, "creator_id", "C 320#", "creator_id with space and #", "MALFORMED_DATA");
cr(20, "max_fee", null, "Max fee blank", "MISSING_CREATOR_METADATA");
iv(21, "creator_id", "C999", "Creator not on the Creators sheet", "CREATOR_NOT_FOUND");
iv(22, "manager_email", "", "Manager email blank", "MISSING_MANAGER_EMAIL");
iv(23, "manager_email", "manager@@glowleaf.test", "Manager email with @@", "INVALID_MANAGER_EMAIL");
iv(24, "post_deadline", "2020-01-01", "Posting deadline in the past", "EXPIRED_DEADLINE");
iv(25, "post_deadline", "31/02/2027", "Impossible date (31 Feb)", "INVALID_DATA_TYPE");
iv(26, "deliverables", "", "Deliverables blank", "BLANK_REQUIRED_FIELD");
iv(27, "campaign", "", "Campaign blank", "BLANK_REQUIRED_FIELD");
iv(28, "invite_id", "", "invite_id blank", "BLANK_REQUIRED_FIELD");
invites[29].invite_id = "INV-340"; // duplicate is reported where it repeats (row 41)
planted.push({ sheet: "Invitations", row: 41, field: "invite_id", defect: "INV-340 already used on row 31 (row 31 was changed to INV-340)", code: "DUPLICATE_INVITATION" });
iv(30, "invite_id", "INV 331!", "invite_id with space and !", "MALFORMED_DATA");
iv(31, "creator_id", "c333", "creator_id case mismatch (c333 vs C333)", "CREATOR_NOT_UNIQUELY_MATCHED");
invites[32].creator_id = C(33); // row 34 now invites C334, so row 35 (also C334) is the repeat
planted.push({ sheet: "Invitations", row: 35, field: "creator_id", defect: "C334 invited to the same campaign twice (rows 34 and 35)", code: "DUPLICATE_INVITATION" });
iv(34, "manager_email", 98765, "Number in the manager email column", "INVALID_DATA_TYPE");
iv(35, "post_deadline", "next Friday", "Date written in words", "INVALID_DATA_TYPE");
iv(36, "campaign", "@SUM(1+1)", "Text starting with @", "UNSAFE_CONTENT");
iv(37, "post_deadline", null, "Posting deadline blank", "BLANK_REQUIRED_FIELD");
iv(38, "creator_id", "", "creator_id blank on the invitation", "MISSING_CREATOR_ID");
iv(1, "deliverables", "1 Reel and 2 Stories", "Points at C302 whose email is blank (cascade)", "INVITATION_WITHOUT_CREATOR");
iv(0, "creator_id", C(0), "C301 appears twice on Creators (cascade)", "MULTIPLE_CREATORS_MATCH");

const invalidWb = await template();
fill(invalidWb.getWorksheet("Creators")!, CREATOR_COLS, creators);
fill(invalidWb.getWorksheet("Invitations")!, INVITE_COLS, invites);
const invalidRaw = await buf(invalidWb);
const res = await validateWorkbookFile("glowleaf-40-roster-invalid.xlsx", invalidRaw, { today: new Date().toISOString().slice(0, 10) });
const missing = planted.filter((p) => !res.errors.some((e) => e.sheet === p.sheet && e.row === p.row && e.error_code === p.code));
if (res.valid || missing.length) throw new Error(`Planted defects not detected: ${JSON.stringify(missing)}`);
addSheet(invalidWb, "Expected errors", [
  { header: "sheet", key: "sheet", width: 12 }, { header: "row", key: "row", width: 6 }, { header: "field", key: "field", width: 16 },
  { header: "planted defect", key: "defect", width: 48 }, { header: "expected error_code", key: "code", width: 30 },
], planted.sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row));
addSheet(invalidWb, "All errors reported", [
  { header: "sheet", key: "sheet", width: 12 }, { header: "row", key: "row", width: 6 }, { header: "field", key: "field", width: 16 },
  { header: "error_code", key: "error_code", width: 30 }, { header: "message", key: "message", width: 90 },
], res.errors.map((e) => ({ ...e })));
const invalid = await buf(invalidWb);

for (const dir of ["test-data", path.join("public", "samples")]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "glowleaf-40-roster.xlsx"), roster);
  fs.writeFileSync(path.join(dir, "glowleaf-40-creator-replies.xlsx"), repliesBuf);
  fs.writeFileSync(path.join(dir, "glowleaf-40-roster-invalid.xlsx"), invalid);
}
console.log(`valid roster: ${v.creators.length} creators / ${v.invitations.length} invitations`);
console.log(`replies: ${edgeReplyRows().length} emails across 40 invitations`);
console.log(`invalid roster: ${planted.length} planted defects, all detected; ${res.errors.length} errors reported in total`);
