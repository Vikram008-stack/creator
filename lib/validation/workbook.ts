import ExcelJS from "exceljs";

/**
 * Workbook reading. Turns an .xlsx buffer into plain string cells per sheet, recording
 * structural problems (unreadable, encrypted, formulas, too large) as validation errors.
 * No Gemini, no network: deterministic.
 */

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS_PER_SHEET = 2000;
export const MAX_CELL_LENGTH = 1000;

export interface ValidationError {
  sheet: string | null;
  row: number | null;
  field: string | null;
  error_code: string;
  message: string;
  condition: number; // 1..24 test-condition number, 0 = additional business rule
}

export interface RawCell {
  text: string; // trimmed string form
  kind: "empty" | "string" | "number" | "date" | "boolean" | "formula" | "error" | "other";
  number?: number;
  date?: Date;
}

export interface RawSheet {
  name: string;
  headers: string[]; // normalised lower-case header names (index = column - 1)
  rawHeaders: string[];
  rows: Array<{ rowNumber: number; cells: Record<string, RawCell> }>;
  totalRows: number; // non-empty data rows
  hasHeaderRow: boolean;
}

export interface ReadResult {
  sheets: Map<string, RawSheet>; // keyed by normalised sheet name
  errors: ValidationError[];
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

const startsWith = (buf: Uint8Array, magic: number[]) => magic.every((b, i) => buf[i] === b);

export const normaliseHeader = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, "_");
export const normaliseSheetName = (h: string) => h.trim().toLowerCase();

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F�]/;

export async function readWorkbook(fileName: string, data: Uint8Array): Promise<ReadResult> {
  const errors: ValidationError[] = [];
  const sheets = new Map<string, RawSheet>();
  const err = (e: Omit<ValidationError, "sheet" | "row" | "field"> & Partial<ValidationError>) =>
    errors.push({ sheet: null, row: null, field: null, ...e });

  if (data.byteLength === 0) {
    err({ error_code: "EMPTY_FILE", message: "The uploaded file is empty (0 bytes).", condition: 16 });
    return { sheets, errors };
  }
  if (data.byteLength > MAX_FILE_BYTES) {
    err({ error_code: "FILE_TOO_LARGE", message: `File is ${(data.byteLength / 1048576).toFixed(1)} MB; the limit is ${MAX_FILE_BYTES / 1048576} MB.`, condition: 22 });
    return { sheets, errors };
  }
  const lower = fileName.toLowerCase();
  if (startsWith(data, OLE_MAGIC)) {
    // Legacy .xls or a password-protected (encrypted) .xlsx: both are OLE compound files.
    if (lower.endsWith(".xlsx")) {
      err({ error_code: "FILE_ACCESS_DENIED", message: "The workbook is password-protected or encrypted and cannot be read. Remove the protection and upload again.", condition: 23 });
    } else {
      err({ error_code: "UNSUPPORTED_FORMAT", message: "Legacy .xls files are not supported. Save the file as .xlsx (Excel Workbook) and upload again.", condition: 16 });
    }
    return { sheets, errors };
  }
  if (!lower.endsWith(".xlsx")) {
    err({ error_code: "UNSUPPORTED_FORMAT", message: `Unsupported file type "${fileName}". Upload the .xlsx template.`, condition: 16 });
    return { sheets, errors };
  }
  if (!startsWith(data, ZIP_MAGIC)) {
    err({ error_code: "CORRUPTED_FILE", message: "The file is not a valid .xlsx workbook (it may be damaged or renamed).", condition: 16 });
    return { sheets, errors };
  }

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(data) as unknown as ArrayBuffer);
  } catch (e) {
    err({ error_code: "CORRUPTED_FILE", message: `The workbook could not be parsed (${(e as Error).message.slice(0, 120)}).`, condition: 16 });
    return { sheets, errors };
  }

  for (const ws of wb.worksheets) {
    const key = normaliseSheetName(ws.name);
    if (sheets.has(key)) {
      err({ sheet: ws.name, error_code: "DUPLICATE_SHEET", message: `More than one sheet is named "${ws.name}".`, condition: 21 });
      continue;
    }
    if (ws.rowCount - 1 > MAX_ROWS_PER_SHEET) {
      err({ sheet: ws.name, error_code: "TOO_MANY_ROWS", message: `Sheet has ${ws.rowCount - 1} data rows; the limit is ${MAX_ROWS_PER_SHEET}.`, condition: 22 });
      sheets.set(key, { name: ws.name, headers: [], rawHeaders: [], rows: [], totalRows: ws.rowCount - 1, hasHeaderRow: true });
      continue;
    }
    const headerRow = ws.getRow(1);
    const rawHeaders: string[] = [];
    headerRow.eachCell({ includeEmpty: true }, (cell, col) => {
      rawHeaders[col - 1] = cellToRaw(cell).text;
    });
    const hasHeaderRow = rawHeaders.some((h) => h && h.trim() !== "");
    const headers = rawHeaders.map((h) => (h ? normaliseHeader(h) : ""));
    const rows: RawSheet["rows"] = [];
    for (let r = 2; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const cells: Record<string, RawCell> = {};
      let any = false;
      headers.forEach((h, idx) => {
        if (!h) return;
        const c = cellToRaw(row.getCell(idx + 1));
        cells[h] = c;
        if (c.kind !== "empty") any = true;
      });
      if (any) rows.push({ rowNumber: r, cells });
    }
    sheets.set(key, { name: ws.name, headers, rawHeaders, rows, totalRows: rows.length, hasHeaderRow });
  }
  return { sheets, errors };
}

function cellToRaw(cell: ExcelJS.Cell): RawCell {
  const v = cell.value as unknown;
  if (v === null || v === undefined) return { text: "", kind: "empty" };
  if (typeof v === "number") return { text: String(v), kind: "number", number: v };
  if (typeof v === "boolean") return { text: String(v), kind: "boolean" };
  if (v instanceof Date) return { text: v.toISOString(), kind: "date", date: v };
  if (typeof v === "string") {
    const t = v.trim();
    return { text: t, kind: t === "" ? "empty" : "string" };
  }
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("formula" in o || "sharedFormula" in o) return { text: String(o.result ?? ""), kind: "formula" };
    if ("error" in o) return { text: String(o.error), kind: "error" };
    if ("richText" in o && Array.isArray(o.richText)) {
      const t = (o.richText as Array<{ text: string }>).map((p) => p.text).join("").trim();
      return { text: t, kind: t ? "string" : "empty" };
    }
    if ("text" in o) {
      // Hyperlink cells (Excel turns typed emails into mailto links).
      const raw = o.text as unknown;
      const t = (typeof raw === "string" ? raw : Array.isArray((raw as { richText?: unknown })?.richText) ? ((raw as { richText: Array<{ text: string }> }).richText.map((p) => p.text).join("")) : String(raw ?? "")).trim();
      return { text: t, kind: t ? "string" : "empty" };
    }
  }
  return { text: String(v), kind: "other" };
}

/** Control characters, or Excel's escaped form of them (e.g. _x0007_), make a cell unprocessable. */
export function hasControlChars(s: string): boolean {
  return CONTROL_CHARS.test(s) || /_x00[01][0-9a-f]_/i.test(s);
}
