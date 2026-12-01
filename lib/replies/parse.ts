import { readWorkbook, type RawCell } from "@/lib/validation/workbook";
import { isValidEmail } from "@/lib/validation/validate";

/**
 * Test-mode "creator replies" workbook: one row per inbound email, processed in file order.
 * Sheet "Replies" (or the first sheet). Columns: invite_id, reply_text, optional from_email
 * (blank = the invited creator's own address; another address tests quarantine).
 */
export interface ReplyRow {
  row: number;
  inviteId: string;
  text: string;
  fromEmail: string | null;
}

export interface ReplyParseResult {
  rows: ReplyRow[];
  errors: Array<{ row: number | null; field: string | null; message: string }>;
}

export const MAX_REPLY_ROWS = 200;

const txt = (c: RawCell | undefined) => (c ? c.text.trim() : "");

export async function parseRepliesWorkbook(fileName: string, data: Uint8Array): Promise<ReplyParseResult> {
  const read = await readWorkbook(fileName, data);
  const errors: ReplyParseResult["errors"] = read.errors.map((e) => ({ row: e.row, field: e.field, message: e.message }));
  if (errors.length) return { rows: [], errors };
  const sheet = read.sheets.get("replies") ?? [...read.sheets.values()][0];
  if (!sheet || !sheet.hasHeaderRow) return { rows: [], errors: [{ row: null, field: null, message: 'No "Replies" sheet with a header row was found.' }] };
  for (const col of ["invite_id", "reply_text"]) {
    if (!sheet.headers.includes(col)) errors.push({ row: 1, field: col, message: `Required column "${col}" is missing.` });
  }
  if (errors.length) return { rows: [], errors };
  if (sheet.rows.length === 0) return { rows: [], errors: [{ row: null, field: null, message: "The sheet has headers but no replies." }] };
  if (sheet.rows.length > MAX_REPLY_ROWS) return { rows: [], errors: [{ row: null, field: null, message: `At most ${MAX_REPLY_ROWS} replies per file.` }] };

  const rows: ReplyRow[] = [];
  for (const { rowNumber, cells } of sheet.rows) {
    const inviteId = txt(cells.invite_id);
    const text = txt(cells.reply_text);
    const from = txt(cells.from_email);
    if (!inviteId) errors.push({ row: rowNumber, field: "invite_id", message: "invite_id is blank." });
    if (!text) errors.push({ row: rowNumber, field: "reply_text", message: "reply_text is blank." });
    else if (text.length > 5000) errors.push({ row: rowNumber, field: "reply_text", message: "reply_text is longer than 5,000 characters." });
    if (from && !isValidEmail(from)) errors.push({ row: rowNumber, field: "from_email", message: `"${from}" is not a valid email address.` });
    if (inviteId && text && text.length <= 5000 && (!from || isValidEmail(from))) rows.push({ row: rowNumber, inviteId, text, fromEmail: from ? from.toLowerCase() : null });
  }
  return { rows, errors };
}
