import ExcelJS from "exceljs";
import { DEMO_CREATORS } from "./script";

export { DEMO_CREATORS, DEMO_REPLIES } from "./script";

/** Builds .xlsx workbooks in the exact template format (used by the demo, fixtures and tests). */
export interface WbCreator {
  creator_id: unknown;
  name: unknown;
  email: unknown;
  niche: unknown;
  standard_fee: unknown;
  max_fee: unknown;
}
export interface WbInvitation {
  invite_id: unknown;
  creator_id: unknown;
  campaign: unknown;
  deliverables: unknown;
  post_deadline: unknown;
  manager_email: unknown;
  product?: unknown;
}

export async function buildWorkbook(opts: {
  creators?: WbCreator[] | null;
  invitations?: WbInvitation[] | null;
  creatorHeaders?: string[];
  invitationHeaders?: string[];
  creatorSheetName?: string;
  invitationSheetName?: string;
  extraSheets?: string[];
}): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const addSheet = (name: string, headers: string[], rows: Array<Record<string, unknown>> | null) => {
    const ws = wb.addWorksheet(name);
    if (rows === null) return; // completely empty sheet
    if (headers.length) ws.addRow(headers);
    for (const r of rows) ws.addRow(headers.map((h) => (r[h] === undefined ? null : r[h])));
  };
  const cHeaders = opts.creatorHeaders ?? ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
  const iHeaders = opts.invitationHeaders ?? ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];
  if (opts.creators !== undefined) addSheet(opts.creatorSheetName ?? "Creators", cHeaders, opts.creators as Array<Record<string, unknown>> | null);
  if (opts.invitations !== undefined) addSheet(opts.invitationSheetName ?? "Invitations", iHeaders, opts.invitations as Array<Record<string, unknown>> | null);
  for (const s of opts.extraSheets ?? []) wb.addWorksheet(s);
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

export function demoInvitations(startNumber: number, managerEmail: string, postDeadline: string) {
  return DEMO_CREATORS.map((c, i) => ({
    invite_id: `INV-${String(startNumber + i).padStart(3, "0")}`,
    creator_id: c.creator_id,
    campaign: "Glow Serum Launch",
    deliverables: "1 Reel and 2 Stories",
    post_deadline: postDeadline,
    manager_email: managerEmail,
    product: "Vitamin C Glow Serum",
  }));
}

export async function buildDemoWorkbook(startNumber: number, managerEmail: string, postDeadline: string): Promise<Uint8Array> {
  return buildWorkbook({
    creators: DEMO_CREATORS.map((c) => ({ creator_id: c.creator_id, name: c.name, email: c.email, niche: c.niche, standard_fee: c.standard_fee, max_fee: c.max_fee })),
    invitations: demoInvitations(startNumber, managerEmail, postDeadline),
    invitationHeaders: ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email", "product"],
  });
}
