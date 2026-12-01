/** "email testtest.xlsx": 25 creator email replies (complete scenarios) for glowleaf-40-roster.xlsx. */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { EDGE_CASES, edgeReplyRows } from "../lib/demo/edge-data";
import { parseRepliesWorkbook } from "../lib/replies/parse";

// Whole scenarios only (every email of an invitation), round-robin across the four levels,
// until exactly 25 emails, so every difficulty level is represented.
const picked = new Set<string>();
let count = 0;
const queues = ["1 Easy", "2 Medium", "3 Hard", "4 Extreme"].map((l) => EDGE_CASES.filter((c) => c.level === l && c.replies.length > 0));
for (let progress = true; progress && count < 25; ) {
  progress = false;
  for (const q of queues) {
    const idx = q.findIndex((c) => count + c.replies.length <= 25);
    if (idx < 0) continue;
    const [c] = q.splice(idx, 1);
    picked.add(`INV-${c.n}`);
    count += c.replies.length;
    progress = true;
    if (count === 25) break;
  }
}
const rows = edgeReplyRows().filter((r) => picked.has(r.invite_id));
const inviteList = [...picked].sort();
if (rows.length !== 25) throw new Error(`expected 25 rows, got ${rows.length}`);

const tpl = new ExcelJS.Workbook();
await tpl.xlsx.readFile(path.join("reference", "Glowleaf_Input_Template.xlsx"));
const head = tpl.getWorksheet("Creators")!.getRow(1).getCell(1).style;
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Replies");
ws.columns = [
  { header: "invite_id", key: "invite_id", width: 11 },
  { header: "reply_text", key: "reply_text", width: 80 },
  { header: "from_email", key: "from_email", width: 30 },
  { header: "level", key: "level", width: 11 },
  { header: "scenario", key: "scenario", width: 48 },
  { header: "expected_outcome", key: "expected", width: 60 },
];
ws.getRow(1).eachCell((c) => (c.style = { ...head }));
for (const r of rows) ws.addRow({ ...r, from_email: r.from_email || null }).eachCell((c) => (c.alignment = { wrapText: true, vertical: "top" }));
ws.views = [{ state: "frozen", ySplit: 1 }];

const plan = wb.addWorksheet("Test plan");
plan.columns = [
  { header: "invite_id", key: "id", width: 11 }, { header: "level", key: "level", width: 11 }, { header: "creator", key: "creator", width: 22 },
  { header: "standard / max (₹)", key: "fees", width: 18 }, { header: "emails", key: "emails", width: 8 }, { header: "scenario", key: "scenario", width: 56 },
  { header: "expected final status", key: "status", width: 20 }, { header: "expected fee (₹)", key: "fee", width: 15 }, { header: "what to check", key: "expected", width: 64 },
];
plan.getRow(1).eachCell((c) => (c.style = { ...head }));
for (const c of EDGE_CASES.filter((x) => picked.has(`INV-${x.n}`)))
  plan.addRow({ id: `INV-${c.n}`, level: c.level, creator: c.name, fees: `${c.std.toLocaleString("en-IN")} / ${c.max.toLocaleString("en-IN")}`, emails: c.replies.length, scenario: c.scenario, status: c.expectedStatus, fee: c.expectedFee ?? "-", expected: c.expected }).eachCell((cell) => (cell.alignment = { wrapText: true, vertical: "top" }));

const how = wb.addWorksheet("How to use");
how.getColumn(1).width = 118;
[
  "Use with glowleaf-40-roster.xlsx (same folder). These 25 emails cover " + picked.size + " invitations: " + inviteList.join(", ") + ".",
  "1. Upload glowleaf-40-roster.xlsx (yellow upload icon next to Overview).",
  "2. Click '2 · Upload creator replies', choose 'email testtest.xlsx', then 'Deliver 25 replies'.",
  "3. Rows run top to bottom (each creator's 1st email, then 2nd emails). Final statuses settle 120 minutes after the roster upload.",
  "4. Compare with the 'Test plan' sheet. Invitations of the roster not in this file get one reminder and end as NO_RESPONSE.",
  "5. Use either this file or glowleaf-40-creator-replies.xlsx on one roster upload, not both (they share invitations).",
].forEach((l) => (how.addRow([l]).getCell(1).alignment = { wrapText: true }));

const out = path.join("test-data", "email testtest.xlsx");
await wb.xlsx.writeFile(out);
const check = await parseRepliesWorkbook("email testtest.xlsx", new Uint8Array(fs.readFileSync(out)));
if (check.errors.length || check.rows.length !== 25) throw new Error(`parse check failed: ${JSON.stringify(check.errors)}`);
const levels = ["1 Easy", "2 Medium", "3 Hard", "4 Extreme"].map((l) => `${l}: ${EDGE_CASES.filter((c) => picked.has(`INV-${c.n}`) && c.level === l).length}`);
console.log(`wrote ${out}: 25 emails, ${picked.size} invitations (${inviteList.join(", ")}) · ${levels.join(" · ")} · upload parser OK`);
