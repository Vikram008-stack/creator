import { toPaise, type Paise } from "@/lib/money";
import { hasControlChars, MAX_CELL_LENGTH, normaliseSheetName, readWorkbook, type RawCell, type RawSheet, type ReadResult, type ValidationError } from "./workbook";

export type { ValidationError } from "./workbook";

export const CREATOR_COLUMNS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
export const INVITATION_COLUMNS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;
const OPTIONAL_INVITATION_COLUMNS = ["product", "product_name", "campaign_budget"];

export interface ParsedCreator {
  row: number;
  creatorId: string;
  name: string;
  email: string;
  niche: string;
  standardFee: Paise;
  maxFee: Paise;
}

export interface ParsedInvitation {
  row: number;
  inviteId: string;
  creatorId: string;
  campaign: string;
  product: string | null;
  campaignBudget: Paise | null;
  deliverables: string;
  postDeadline: string; // YYYY-MM-DD
  managerEmail: string;
}

export interface ValidationContext {
  /** Today's date in IST, YYYY-MM-DD. */
  today: string;
  /** Stored roster: external creator id -> lower email. */
  existingCreatorsById?: Map<string, { email: string; doNotContact: boolean }>;
  /** Stored roster: lower email -> external creator id. */
  existingCreatorsByEmail?: Map<string, string>;
  /** Settings → "Allow the same email for several creators": duplicates become a warning. */
  allowSharedEmails?: boolean;
  /** Invite IDs that already exist in the system. */
  existingInviteIds?: Set<string>;
  /** Suppressed (opted-out) emails, lower-case. */
  suppressedEmails?: Set<string>;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationError[];
  creators: ParsedCreator[];
  invitations: ParsedInvitation[];
  /** Every invite_id readable from the Invitations sheet (valid or not), in file order. */
  inviteIdsSeen?: string[];
}

const EMAIL_RE = /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
export function isValidEmail(s: string): boolean {
  return s.length <= 254 && EMAIL_RE.test(s) && !s.includes("..") && !s.startsWith(".") && !s.split("@")[0].endsWith(".");
}
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_\-./]{0,49}$/;
const FORMULA_PREFIX = /^[=+@]/;

export async function validateWorkbookFile(fileName: string, data: Uint8Array, ctx: ValidationContext): Promise<ValidationResult> {
  const read = await readWorkbook(fileName, data);
  return validateRead(read, ctx);
}

export function validateRead(read: ReadResult, ctx: ValidationContext): ValidationResult {
  const errors: ValidationError[] = [...read.errors];
  const warnings: ValidationError[] = [];
  const creators: ParsedCreator[] = [];
  const invitations: ParsedInvitation[] = [];
  const fail = () => ({ valid: false, errors, warnings, creators, invitations });
  if (errors.some((e) => [16, 22, 23].includes(e.condition) && e.sheet === null)) return fail();

  const E = (sheet: string | null, row: number | null, field: string | null, code: string, message: string, condition: number) =>
    errors.push({ sheet, row, field, error_code: code, message, condition });

  const creatorSheet = read.sheets.get("creators");
  const inviteSheet = read.sheets.get("invitations");
  if (!creatorSheet) E("Creators", null, null, "MISSING_SHEET", 'Required sheet "Creators" is missing.', 1);
  if (!inviteSheet) E("Invitations", null, null, "MISSING_SHEET", 'Required sheet "Invitations" is missing.', 1);

  const creatorsOk = creatorSheet ? checkSheetShape(creatorSheet, "Creators", CREATOR_COLUMNS, E, warnings, []) : false;
  const invitesOk = inviteSheet ? checkSheetShape(inviteSheet, "Invitations", INVITATION_COLUMNS, E, warnings, OPTIONAL_INVITATION_COLUMNS) : false;

  // ---------- Creators ----------
  const creatorRowsById = new Map<string, ParsedCreator[]>();
  const creatorRowValid = new Map<number, boolean>();
  const invalidCreatorIds = new Set<string>();
  if (creatorSheet && creatorsOk) {
    const seenEmail = new Map<string, { id: string; row: number }>();
    const seenIdFold = new Map<string, string>();
    for (const { rowNumber: row, cells } of creatorSheet.rows) {
      const before = errors.length;
      const S = "Creators";
      const id = text(cells.creator_id);
      const name = text(cells.name);
      const email = text(cells.email);
      const niche = text(cells.niche);
      for (const f of CREATOR_COLUMNS) checkCellSafety(cells[f], S, row, f, E);

      if (!id) E(S, row, "creator_id", "MISSING_CREATOR_ID", "creator_id is blank; every creator needs an identifier.", 9);
      else if (!ID_RE.test(id)) E(S, row, "creator_id", "MALFORMED_DATA", `creator_id "${id}" contains invalid characters or is too long.`, 21);
      if (!name) E(S, row, "name", "MISSING_CREATOR_METADATA", "Creator name is blank.", 18);
      if (!niche) E(S, row, "niche", "MISSING_CREATOR_METADATA", "Creator niche is blank.", 18);
      if (!email) E(S, row, "email", "MISSING_CREATOR_EMAIL", "Creator email is blank.", 5);
      else if (cells.email?.kind === "number" || cells.email?.kind === "date" || cells.email?.kind === "boolean") E(S, row, "email", "INVALID_DATA_TYPE", `Email field contains a non-email value (${email}).`, 15);
      else if (!isValidEmail(email)) E(S, row, "email", "INVALID_CREATOR_EMAIL", `"${email}" is not a valid email address.`, 6);

      const std = parseFee(cells.standard_fee, S, row, "standard_fee", E);
      const max = parseFee(cells.max_fee, S, row, "max_fee", E);
      if (std !== null && max !== null && std > max) E(S, row, "max_fee", "INVALID_FEE_RANGE", "Standard fee exceeds maximum approved fee", 0);

      if (id) {
        const fold = id.toLowerCase();
        const prior = seenIdFold.get(fold);
        if (prior !== undefined && prior !== id) E(S, row, "creator_id", "CREATOR_ID_AMBIGUOUS", `creator_id "${id}" differs from "${prior}" only by letter case; creators cannot be matched uniquely.`, 10);
        else seenIdFold.set(fold, id);
        const existing = ctx.existingCreatorsById?.get(id);
        if (existing && email && isValidEmail(email) && existing.email !== email.toLowerCase()) {
          const owner = ctx.existingCreatorsByEmail?.get(email.toLowerCase());
          if (owner && owner !== id && !ctx.allowSharedEmails) E(S, row, "email", "REFERENTIAL_INTEGRITY", `Email ${email} already belongs to stored creator ${owner}.`, 24);
        }
      }
      if (email && isValidEmail(email)) {
        const lower = email.toLowerCase();
        const prev = seenEmail.get(lower);
        if (prev && prev.id !== id) {
          if (ctx.allowSharedEmails) warnings.push({ sheet: S, row, field: "email", error_code: "SHARED_CREATOR_EMAIL", message: `Email ${email} is also used by creator ${prev.id} (row ${prev.row}). Allowed by the setting "same email for several creators".`, condition: 0 });
          else E(S, row, "email", "DUPLICATE_CREATOR_EMAIL", `Email ${email} is also used by creator ${prev.id} (row ${prev.row}).`, 20);
        }
        else if (!prev) seenEmail.set(lower, { id, row });
        const owner = ctx.existingCreatorsByEmail?.get(lower);
        if (owner && id && owner !== id && !ctx.allowSharedEmails) E(S, row, "email", "REFERENTIAL_INTEGRITY", `Email ${email} belongs to a different stored creator (${owner}).`, 24);
      }

      const ok = errors.length === before;
      creatorRowValid.set(row, ok);
      if (!ok && id) invalidCreatorIds.add(id);
      if (id) {
        const pc: ParsedCreator = { row, creatorId: id, name, email: email.toLowerCase(), niche, standardFee: std ?? 0, maxFee: max ?? 0 };
        const list = creatorRowsById.get(id) ?? [];
        list.push(pc);
        creatorRowsById.set(id, list);
        if (ok) creators.push(pc);
      }
    }
    for (const [id, list] of creatorRowsById) {
      if (list.length > 1) {
        for (const dup of list.slice(1)) E("Creators", dup.row, "creator_id", "DUPLICATE_CREATOR", `Creator ${id} appears more than once (first at row ${list[0].row}).`, 4);
      }
    }
  }

  // ---------- Invitations ----------
  if (inviteSheet && invitesOk) {
    const S = "Invitations";
    const seenInvite = new Map<string, number>();
    const seenPair = new Map<string, number>();
    const campaignBudget = new Map<string, { budget: Paise | null; product: string | null; row: number }>();
    for (const { rowNumber: row, cells } of inviteSheet.rows) {
      const before = errors.length;
      const inviteId = text(cells.invite_id);
      const creatorId = text(cells.creator_id);
      const campaign = text(cells.campaign);
      const deliverables = text(cells.deliverables);
      const managerEmail = text(cells.manager_email);
      const product = text(cells.product) || text(cells.product_name) || null;
      for (const f of [...INVITATION_COLUMNS, "product", "product_name", "campaign_budget"]) checkCellSafety(cells[f], S, row, f, E);

      if (!inviteId) E(S, row, "invite_id", "BLANK_REQUIRED_FIELD", "invite_id is blank.", 14);
      else if (!ID_RE.test(inviteId)) E(S, row, "invite_id", "MALFORMED_DATA", `invite_id "${inviteId}" contains invalid characters or is too long.`, 21);
      if (!campaign) E(S, row, "campaign", "BLANK_REQUIRED_FIELD", "campaign is blank.", 14);
      if (!deliverables) E(S, row, "deliverables", "BLANK_REQUIRED_FIELD", "deliverables is blank.", 14);
      if (!managerEmail) E(S, row, "manager_email", "MISSING_MANAGER_EMAIL", "manager_email is blank; the invitation has no manager to report to.", 7);
      else if (cells.manager_email?.kind === "number" || cells.manager_email?.kind === "date") E(S, row, "manager_email", "INVALID_DATA_TYPE", `manager_email contains a non-email value (${managerEmail}).`, 15);
      else if (!isValidEmail(managerEmail)) E(S, row, "manager_email", "INVALID_MANAGER_EMAIL", `"${managerEmail}" is not a valid email address.`, 8);

      const deadline = parseDate(cells.post_deadline, S, row, E);
      if (deadline && deadline < ctx.today) E(S, row, "post_deadline", "EXPIRED_DEADLINE", `Posting deadline ${deadline} has already passed.`, 0);

      let budget: Paise | null = null;
      if (cells.campaign_budget && cells.campaign_budget.kind !== "empty") budget = parseFee(cells.campaign_budget, S, row, "campaign_budget", E);
      if (campaign) {
        const prev = campaignBudget.get(campaign);
        if (prev && (prev.budget !== budget || (prev.product ?? null) !== (product ?? null))) {
          E(S, row, "campaign_budget", "CROSS_SHEET_INCONSISTENCY", `Campaign "${campaign}" has a different budget or product than row ${prev.row}.`, 24);
        } else if (!prev) campaignBudget.set(campaign, { budget, product, row });
      }

      // Creator reference (cross-sheet).
      if (!creatorId) E(S, row, "creator_id", "MISSING_CREATOR_ID", "creator_id is blank; the invitation cannot be matched to a creator.", 9);
      else if (creatorSheet && creatorsOk) {
        const exact = creatorRowsById.get(creatorId) ?? [];
        const folded = [...creatorRowsById.keys()].filter((k) => k.toLowerCase() === creatorId.toLowerCase());
        if (exact.length > 1) E(S, row, "creator_id", "MULTIPLE_CREATORS_MATCH", `creator_id ${creatorId} matches ${exact.length} creator rows; the invitation is ambiguous.`, 19);
        else if (exact.length === 0 && folded.length > 0) E(S, row, "creator_id", "CREATOR_NOT_UNIQUELY_MATCHED", `creator_id "${creatorId}" does not exactly match any creator (closest: ${folded.join(", ")}).`, 10);
        else if (exact.length === 0) E(S, row, "creator_id", "CREATOR_NOT_FOUND", `Creator ${creatorId} is not on the Creators sheet.`, 3);
        else if (invalidCreatorIds.has(creatorId)) E(S, row, "creator_id", "INVITATION_WITHOUT_CREATOR", `Creator ${creatorId} has errors on the Creators sheet, so this invitation cannot be linked to a valid creator record.`, 17);
        else if (folded.length > 1) E(S, row, "creator_id", "CREATOR_NOT_UNIQUELY_MATCHED", `creator_id "${creatorId}" matches several creators that differ only by letter case.`, 10);
      }

      if (inviteId) {
        const prev = seenInvite.get(inviteId.toLowerCase());
        if (prev) E(S, row, "invite_id", "DUPLICATE_INVITATION", `invite_id ${inviteId} is duplicated (first at row ${prev}).`, 11);
        else seenInvite.set(inviteId.toLowerCase(), row);
        if (ctx.existingInviteIds?.has(inviteId)) E(S, row, "invite_id", "INVITE_ALREADY_EXISTS", `Invitation ${inviteId} was already processed in an earlier upload; it will not be sent again.`, 0);
      }
      if (creatorId && campaign) {
        const key = `${creatorId.toLowerCase()}|${campaign.toLowerCase()}`;
        const prev = seenPair.get(key);
        if (prev) E(S, row, "creator_id", "DUPLICATE_INVITATION", `Creator ${creatorId} is invited to "${campaign}" more than once (first at row ${prev}).`, 11);
        else seenPair.set(key, row);
      }

      if (errors.length === before && deadline) {
        invitations.push({ row, inviteId, creatorId, campaign, product, campaignBudget: budget, deliverables, postDeadline: deadline, managerEmail: managerEmail.toLowerCase() });
        const c = creatorRowsById.get(creatorId)?.[0];
        if (c && (ctx.suppressedEmails?.has(c.email) || ctx.existingCreatorsById?.get(creatorId)?.doNotContact)) {
          warnings.push({ sheet: S, row, field: "creator_id", error_code: "CREATOR_OPTED_OUT", message: `Creator ${creatorId} has opted out of emails; invitation ${inviteId} will be recorded as DECLINED (OPT_OUT) without contacting them.`, condition: 0 });
        }
      }
    }
  }

  // Only creators actually referenced need to be valid, but a roster error is still an error:
  // the whole upload is rejected so the manager fixes the file once.
  const inviteIdsSeen = [...new Set((inviteSheet?.rows ?? []).map((r) => text(r.cells.invite_id)).filter(Boolean))];
  const valid = errors.length === 0;
  if (!valid) return { valid, errors: dedupe(errors), warnings, creators, invitations, inviteIdsSeen };
  return { valid, errors, warnings, creators, invitations, inviteIdsSeen };
}

function checkSheetShape(
  sheet: RawSheet,
  label: string,
  required: readonly string[],
  E: (s: string | null, r: number | null, f: string | null, c: string, m: string, n: number) => void,
  warnings: ValidationError[],
  optional: string[],
): boolean {
  if (!sheet.hasHeaderRow && sheet.totalRows === 0) {
    E(label, null, null, "EMPTY_SHEET", `Sheet "${label}" exists but contains no data.`, 12);
    return false;
  }
  if (!sheet.hasHeaderRow) {
    E(label, 1, null, "MISSING_COLUMN", `Sheet "${label}" has no header row.`, 2);
    return false;
  }
  const present = new Set(sheet.headers.filter(Boolean));
  const counts = new Map<string, number>();
  sheet.headers.filter(Boolean).forEach((h) => counts.set(h, (counts.get(h) ?? 0) + 1));
  let ok = true;
  for (const [h, n] of counts) {
    if (n > 1 && (required.includes(h) || optional.includes(h))) {
      E(label, 1, h, "MALFORMED_DATA", `Column "${h}" appears ${n} times in the header row.`, 21);
      ok = false;
    }
  }
  for (const col of required) {
    if (!present.has(col)) {
      E(label, 1, col, "MISSING_COLUMN", `Required column "${col}" is missing from sheet "${label}".`, 2);
      ok = false;
    }
  }
  for (const h of present) {
    if (!required.includes(h) && !optional.includes(h)) warnings.push({ sheet: label, row: 1, field: h, error_code: "UNKNOWN_COLUMN_IGNORED", message: `Column "${h}" is not used and was ignored.`, condition: 0 });
  }
  if (ok && sheet.totalRows === 0) {
    E(label, null, null, "HEADERS_ONLY", `Sheet "${label}" contains only headers; no records found.`, 13);
    ok = false;
  }
  return ok;
}

const text = (c: RawCell | undefined) => (c ? c.text.trim() : "");

function checkCellSafety(c: RawCell | undefined, sheet: string, row: number, field: string, E: (s: string | null, r: number | null, f: string | null, c: string, m: string, n: number) => void) {
  if (!c || c.kind === "empty") return;
  if (c.kind === "formula") E(sheet, row, field, "UNSAFE_CONTENT", "Cell contains a formula; enter plain values only.", 21);
  else if (c.kind === "error") E(sheet, row, field, "MALFORMED_DATA", `Cell contains an Excel error value (${c.text}).`, 21);
  else if (hasControlChars(c.text)) E(sheet, row, field, "MALFORMED_DATA", "Cell contains invalid (control) characters.", 21);
  else if (c.text.length > MAX_CELL_LENGTH) E(sheet, row, field, "MALFORMED_DATA", `Cell is longer than ${MAX_CELL_LENGTH} characters.`, 21);
  else if (c.kind === "string" && FORMULA_PREFIX.test(c.text)) E(sheet, row, field, "UNSAFE_CONTENT", "Cell starts with =, + or @ (possible formula injection).", 21);
}

function parseFee(c: RawCell | undefined, sheet: string, row: number, field: string, E: (s: string | null, r: number | null, f: string | null, c: string, m: string, n: number) => void): Paise | null {
  if (!c || c.kind === "empty") {
    E(sheet, row, field, sheet === "Creators" ? "MISSING_CREATOR_METADATA" : "BLANK_REQUIRED_FIELD", `${field} is blank.`, sheet === "Creators" ? 18 : 14);
    return null;
  }
  if (c.kind === "formula" || c.kind === "error") return null; // already reported
  let p: Paise | null = null;
  if (c.kind === "number" && c.number !== undefined) {
    try {
      p = toPaise(c.number);
    } catch {
      p = null;
    }
  } else if (c.kind === "string") {
    const s = c.text.replace(/,/g, "").trim();
    if (/^-?\d+(\.\d{1,2})?$/.test(s)) p = toPaise(s);
  }
  if (p === null) {
    E(sheet, row, field, "INVALID_DATA_TYPE", `${field} must be a number in INR (got "${c.text}").`, 15);
    return null;
  }
  if (p < 0) {
    E(sheet, row, field, "NEGATIVE_FEE", `${field} cannot be negative.`, 0);
    return null;
  }
  return p;
}

function parseDate(c: RawCell | undefined, sheet: string, row: number, E: (s: string | null, r: number | null, f: string | null, c: string, m: string, n: number) => void): string | null {
  if (!c || c.kind === "empty") {
    E(sheet, row, "post_deadline", "BLANK_REQUIRED_FIELD", "post_deadline is blank.", 14);
    return null;
  }
  let iso: string | null = null;
  if (c.kind === "date" && c.date && !Number.isNaN(c.date.getTime())) {
    iso = c.date.toISOString().slice(0, 10);
  } else if (c.kind === "number" && c.number !== undefined && Number.isInteger(c.number) && c.number > 30000 && c.number < 80000) {
    // Excel serial date without a date format.
    iso = new Date(Date.UTC(1899, 11, 30) + c.number * 86400000).toISOString().slice(0, 10);
  } else if (c.kind === "string") {
    const t = c.text.trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) iso = checkYmd(+m[1], +m[2], +m[3]);
    else if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) iso = checkYmd(+m[3], +m[2], +m[1]); // DD/MM/YYYY (India)
  }
  if (!iso) {
    E(sheet, row, "post_deadline", "INVALID_DATA_TYPE", `post_deadline "${c.text}" is not a valid date (use YYYY-MM-DD).`, 15);
    return null;
  }
  return iso;
}

function checkYmd(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function dedupe(errors: ValidationError[]): ValidationError[] {
  const seen = new Set<string>();
  return errors.filter((e) => {
    const k = `${e.sheet}|${e.row}|${e.field}|${e.error_code}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export { normaliseSheetName };
