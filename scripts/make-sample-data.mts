/**
 * Writes the test data files in the exact Glowleaf input-template format (same sheets, columns,
 * header styling — built by filling reference/Glowleaf_Input_Template.xlsx):
 *   glowleaf-sample-roster.xlsx           12 creators / 12 invitations (valid)
 *   glowleaf-sample-roster-invalid.xlsx   same layout with deliberate errors (validation demo)
 *   glowleaf-sample-creator-replies.xlsx  15 creator email replies (template header style)
 * Output: public/samples (downloadable in the app) and test-data/.
 */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { SAMPLE_CREATORS, SAMPLE_INVITATIONS, SAMPLE_REPLIES } from "../lib/demo/sample-data";

const TEMPLATE = path.join("reference", "Glowleaf_Input_Template.xlsx");
const CREATOR_COLS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
const INVITE_COLS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

async function fromTemplate(creators: Array<Record<string, unknown>>, invitations: Array<Record<string, unknown>>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(TEMPLATE);
  const fill = (ws: ExcelJS.Worksheet, cols: readonly string[], rows: Array<Record<string, unknown>>) => {
    const styleRow = ws.getRow(2);
    const styles = cols.map((_, i) => ({ ...styleRow.getCell(i + 1).style }));
    ws.spliceRows(2, ws.rowCount - 1);
    rows.forEach((r, idx) => {
      const row = ws.getRow(idx + 2);
      cols.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        cell.value = (r[c] ?? null) as ExcelJS.CellValue;
        cell.style = styles[i];
      });
      row.commit();
    });
  };
  fill(wb.getWorksheet("Creators")!, CREATOR_COLS, creators);
  fill(wb.getWorksheet("Invitations")!, INVITE_COLS, invitations);
  return new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

const rosterInvites = SAMPLE_INVITATIONS.map((i) => ({ invite_id: i.invite_id, creator_id: i.creator_id, campaign: i.campaign, deliverables: i.deliverables, post_deadline: i.post_deadline, manager_email: i.manager_email }));
const roster = await fromTemplate(SAMPLE_CREATORS, rosterInvites);

// Deliberately broken copy: each row shows a different validation failure.
const badCreators = SAMPLE_CREATORS.slice(0, 6).map((c) => ({ ...c }));
badCreators[1].email = ""; // missing creator email
badCreators[2].email = "vikram.rao@"; // invalid email
badCreators[3].standard_fee = 20000; // standard > max
(badCreators[4] as Record<string, unknown>).standard_fee = "ten thousand"; // invalid data type
badCreators[5].email = badCreators[0].email; // duplicate email
const badInvites: Array<Record<string, unknown>> = rosterInvites.slice(0, 6).map((i) => ({ ...i }));
badInvites[0].manager_email = ""; // missing manager email
badInvites.push({ ...rosterInvites[0], invite_id: "INV-199", creator_id: "C999" }); // creator not on the list
badInvites.push({ ...rosterInvites[1], invite_id: "INV-102" }); // duplicate invite id
const invalid = await fromTemplate(badCreators, badInvites);

// Replies workbook in the same header style as the template.
const tpl = new ExcelJS.Workbook();
await tpl.xlsx.readFile(TEMPLATE);
const head = tpl.getWorksheet("Creators")!.getRow(1).getCell(1);
const body = tpl.getWorksheet("Creators")!.getRow(2).getCell(2);
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Replies");
ws.columns = [
  { header: "invite_id", key: "invite_id", width: 12 },
  { header: "reply_text", key: "reply_text", width: 90 },
  { header: "from_email", key: "from_email", width: 28 },
  { header: "expected_outcome", key: "expected_outcome", width: 54 },
];
ws.getRow(1).eachCell((c) => (c.style = { ...head.style }));
for (const [invite_id, reply_text, from_email, expected_outcome] of SAMPLE_REPLIES) {
  const r = ws.addRow({ invite_id, reply_text, from_email: from_email || null, expected_outcome });
  r.eachCell((c) => (c.style = { ...body.style, alignment: { wrapText: true, vertical: "top" } }));
}
const guide = wb.addWorksheet("How to use");
guide.getColumn(1).width = 118;
[
  "1. Upload glowleaf-sample-roster.xlsx with the yellow upload icon next to Overview (or '1 · Upload campaign roster').",
  "2. Click '2 · Upload creator replies' (Overview) or 'Upload creator replies' (Escalations) and choose this file, then Deliver.",
  "3. Rows are processed top to bottom, like emails arriving one after another.",
  "4. from_email blank = the invited creator. Any other address is quarantined and never acted on.",
  "5. expected_outcome is for you to compare; the app decides from reply_text only (Gemini reads, fixed rules decide).",
  "6. INV-112 never replies from the real address: it gets one reminder after 60 min and NO_RESPONSE at 120 min (cron runs every minute).",
  "7. Columns required: invite_id, reply_text. Optional: from_email. Max 200 rows.",
].forEach((l) => (guide.addRow([l]).getCell(1).font = { name: "Arial", size: 11 }));
const replies = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);

for (const dir of [path.join("public", "samples"), "test-data"]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "glowleaf-sample-roster.xlsx"), roster);
  fs.writeFileSync(path.join(dir, "glowleaf-sample-roster-invalid.xlsx"), invalid);
  fs.writeFileSync(path.join(dir, "glowleaf-sample-creator-replies.xlsx"), replies);
  console.log("wrote", dir);
}
