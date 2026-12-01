import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { buildWorkbook } from "@/lib/demo/workbook";
import { validateWorkbookFile, type ValidationContext } from "@/lib/validation/validate";
import { creator, invitation, futureDate } from "../support/harness";

const ctx = (extra: Partial<ValidationContext> = {}): ValidationContext => ({ today: new Date().toISOString().slice(0, 10), ...extra });
const C1 = creator("C001");
const C2 = creator("C002", 8000, 11000);
const I1 = invitation("INV-001", "C001");
const I2 = invitation("INV-002", "C002");

async function check(wb: Uint8Array, c: ValidationContext = ctx(), name = "roster.xlsx") {
  return validateWorkbookFile(name, wb, c);
}
const codes = (r: { errors: Array<{ error_code: string }> }) => r.errors.map((e) => e.error_code);

describe("file validation: the 24 supplied conditions", () => {
  it("baseline: the template-shaped workbook is valid", async () => {
    const r = await check(await buildWorkbook({ creators: [C1, C2], invitations: [I1, I2] }));
    expect(r.errors).toEqual([]);
    expect(r.valid).toBe(true);
    expect(r.invitations).toHaveLength(2);
  });

  it("#1 missing required sheet", async () => {
    const r = await check(await buildWorkbook({ creators: [C1] }));
    expect(r.valid).toBe(false);
    expect(r.errors).toContainEqual(expect.objectContaining({ sheet: "Invitations", error_code: "MISSING_SHEET", condition: 1 }));
  });

  it("#2 missing required column (creator email column)", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [I1], creatorHeaders: ["creator_id", "name", "niche", "standard_fee", "max_fee"] }));
    expect(r.errors).toContainEqual(expect.objectContaining({ sheet: "Creators", field: "email", error_code: "MISSING_COLUMN" }));
  });

  it("#2 missing manager_email column", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [I1], invitationHeaders: ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline"] }));
    expect(r.errors).toContainEqual(expect.objectContaining({ sheet: "Invitations", field: "manager_email", error_code: "MISSING_COLUMN" }));
  });

  it("#3 invitation references a nonexistent creator", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [I1, invitation("INV-009", "C999")] }));
    expect(r.errors).toContainEqual(expect.objectContaining({ sheet: "Invitations", row: 3, field: "creator_id", error_code: "CREATOR_NOT_FOUND", condition: 3 }));
  });

  it("#4 duplicate creator records", async () => {
    const r = await check(await buildWorkbook({ creators: [C1, { ...C1 }], invitations: [I1] }));
    expect(codes(r)).toContain("DUPLICATE_CREATOR");
  });

  it("#5 missing creator email", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, email: "" }], invitations: [I1] }));
    expect(r.errors).toContainEqual(expect.objectContaining({ sheet: "Creators", row: 2, field: "email", error_code: "MISSING_CREATOR_EMAIL" }));
  });

  it("#6 invalid creator email", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, email: "riya.kapoor@" }], invitations: [I1] }));
    expect(codes(r)).toContain("INVALID_CREATOR_EMAIL");
  });

  it("#7 missing manager email", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [{ ...I1, manager_email: null }] }));
    expect(r.errors).toContainEqual(expect.objectContaining({ field: "manager_email", error_code: "MISSING_MANAGER_EMAIL" }));
  });

  it("#8 invalid manager email", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [{ ...I1, manager_email: "manager at glowleaf" }] }));
    expect(codes(r)).toContain("INVALID_MANAGER_EMAIL");
  });

  it("#9 missing creator identifier", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, creator_id: "" }], invitations: [{ ...I1, creator_id: "" }] }));
    expect(r.errors.filter((e) => e.error_code === "MISSING_CREATOR_ID").map((e) => e.sheet).sort()).toEqual(["Creators", "Invitations"]);
  });

  it("#10 creator cannot be uniquely matched (case-only difference)", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [{ ...I1, creator_id: "c001" }] }));
    expect(codes(r)).toContain("CREATOR_NOT_UNIQUELY_MATCHED");
  });

  it("#11 duplicate invitation records (same invite_id and same creator+campaign)", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [I1, { ...I1 }] }));
    expect(codes(r).filter((c) => c === "DUPLICATE_INVITATION").length).toBeGreaterThanOrEqual(1);
  });

  it("#12 empty sheet", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: null }));
    expect(r.errors).toContainEqual(expect.objectContaining({ sheet: "Invitations", error_code: "EMPTY_SHEET" }));
  });

  it("#13 file contains only headers", async () => {
    const r = await check(await buildWorkbook({ creators: [], invitations: [] }));
    expect(r.errors.filter((e) => e.error_code === "HEADERS_ONLY")).toHaveLength(2);
  });

  it("#14 mandatory field is blank", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [{ ...I1, deliverables: "" }] }));
    expect(r.errors).toContainEqual(expect.objectContaining({ field: "deliverables", error_code: "BLANK_REQUIRED_FIELD" }));
  });

  it("#15 invalid data type (text fee, numeric email, bad date)", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, standard_fee: "ten thousand" }, { ...C2, email: 12345 }], invitations: [{ ...I1, post_deadline: "next Friday" }, I2] }));
    expect(r.errors.filter((e) => e.error_code === "INVALID_DATA_TYPE").map((e) => e.field).sort()).toEqual(["email", "post_deadline", "standard_fee"]);
  });

  it("#16 corrupted, unsupported or unreadable file", async () => {
    expect(codes(await check(new Uint8Array([1, 2, 3, 4, 5]), ctx(), "roster.xlsx"))).toContain("CORRUPTED_FILE");
    expect(codes(await check(new TextEncoder().encode("a,b\n1,2"), ctx(), "roster.csv"))).toContain("UNSUPPORTED_FORMAT");
    const truncated = (await buildWorkbook({ creators: [C1], invitations: [I1] })).slice(0, 300);
    expect(codes(await check(truncated))).toContain("CORRUPTED_FILE");
    expect(codes(await check(new Uint8Array(0)))).toContain("EMPTY_FILE");
  });

  it("#17 invitation without a corresponding (valid) creator", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, email: "" }], invitations: [I1] }));
    expect(r.errors).toContainEqual(expect.objectContaining({ sheet: "Invitations", error_code: "INVITATION_WITHOUT_CREATOR", condition: 17 }));
  });

  it("#18 missing required creator metadata", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, niche: "", max_fee: null }], invitations: [I1] }));
    expect(r.errors.filter((e) => e.error_code === "MISSING_CREATOR_METADATA").map((e) => e.field).sort()).toEqual(["max_fee", "niche"]);
  });

  it("#19 multiple creators match the same invitation", async () => {
    const r = await check(await buildWorkbook({ creators: [C1, { ...C1, email: "other@creators.example" }], invitations: [I1] }));
    expect(codes(r)).toContain("MULTIPLE_CREATORS_MATCH");
  });

  it("#20 duplicate creator email addresses", async () => {
    const r = await check(await buildWorkbook({ creators: [C1, { ...C2, email: C1.email }], invitations: [I1, I2] }));
    expect(codes(r)).toContain("DUPLICATE_CREATOR_EMAIL");
  });

  it("#21 malformed data / unsafe content (formula, control characters, injection prefix)", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, name: { error: "#REF!" } }, { ...C2, niche: { formula: "1+1", result: 2 } }], invitations: [{ ...I1, campaign: "=HYPERLINK(\"http://x\")" }, I2] }));
    expect(codes(r)).toEqual(expect.arrayContaining(["MALFORMED_DATA", "UNSAFE_CONTENT"]));
    // Control characters (and Excel's _x0007_ escape of them) are malformed too.
    const { hasControlChars } = await import("@/lib/validation/workbook");
    expect(hasControlChars("Riya\u0007Kapoor")).toBe(true);
    expect(hasControlChars("Riya_x0007_Kapoor")).toBe(true);
    expect(hasControlChars("Riya Kapoor")).toBe(false);
  });

  it("#22 file exceeds supported size or row limits", async () => {
    const big = new Uint8Array(6 * 1024 * 1024);
    big.set([0x50, 0x4b, 0x03, 0x04]);
    expect(codes(await check(big))).toContain("FILE_TOO_LARGE");
    const many = Array.from({ length: 2005 }, (_, i) => creator(`C${i + 1000}`));
    expect(codes(await check(await buildWorkbook({ creators: many, invitations: [invitation("INV-1", "C1000")] })))).toContain("TOO_MANY_ROWS");
  });

  it("#23 file permission or access errors (password-protected workbook)", async () => {
    const ole = new Uint8Array(512);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(codes(await check(ole, ctx(), "protected.xlsx"))).toContain("FILE_ACCESS_DENIED");
    expect(codes(await check(ole, ctx(), "legacy.xls"))).toContain("UNSUPPORTED_FORMAT");
  });

  it("#24 cross-sheet consistency / referential integrity", async () => {
    const r1 = await check(
      await buildWorkbook({ creators: [C1], invitations: [I1] }),
      ctx({ existingCreatorsById: new Map([["C777", { email: C1.email as string, doNotContact: false }]]), existingCreatorsByEmail: new Map([[C1.email as string, "C777"]]) }),
    );
    expect(codes(r1)).toContain("REFERENTIAL_INTEGRITY");
    const r2 = await check(
      await buildWorkbook({ creators: [C1, C2], invitations: [{ ...I1, campaign_budget: 20000 } as never, { ...I2, campaign_budget: 30000 } as never], invitationHeaders: ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email", "campaign_budget"] }),
    );
    expect(codes(r2)).toContain("CROSS_SHEET_INCONSISTENCY");
  });
});

describe("file validation: additional business rules", () => {
  it("rejects negative fees and standard > max", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, standard_fee: -5 }, { ...C2, standard_fee: 20000, max_fee: 15000 }], invitations: [I1, I2] }));
    expect(codes(r)).toEqual(expect.arrayContaining(["NEGATIVE_FEE", "INVALID_FEE_RANGE"]));
    expect(r.errors.find((e) => e.error_code === "INVALID_FEE_RANGE")).toMatchObject({ sheet: "Creators", row: 3, field: "max_fee", message: "Standard fee exceeds maximum approved fee" });
  });

  it("flags an expired posting deadline and an invalid calendar date", async () => {
    const r = await check(await buildWorkbook({ creators: [C1, C2], invitations: [{ ...I1, post_deadline: "2020-01-15" }, { ...I2, post_deadline: "2026-02-30" }] }));
    expect(codes(r)).toEqual(expect.arrayContaining(["EXPIRED_DEADLINE", "INVALID_DATA_TYPE"]));
  });

  it("rejects invite IDs that were already processed (no duplicate outreach on re-upload)", async () => {
    const r = await check(await buildWorkbook({ creators: [C1], invitations: [I1] }), ctx({ existingInviteIds: new Set(["INV-001"]) }));
    expect(codes(r)).toContain("INVITE_ALREADY_EXISTS");
  });

  it("trims whitespace and accepts Excel date cells, mailto hyperlinks and DD/MM/YYYY", async () => {
    const wb = new ExcelJS.Workbook();
    const c = wb.addWorksheet("Creators");
    c.addRow(["creator_id", "name", "email", "niche", "standard_fee", "max_fee"]);
    c.addRow(["  C001 ", " Riya Kapoor ", { text: "Riya.Kapoor@Example.com", hyperlink: "mailto:riya.kapoor@example.com" }, "Skincare", "10,000", 14000]);
    const i = wb.addWorksheet("Invitations");
    i.addRow(["Invite_ID", "Creator ID", "campaign", "deliverables", "post_deadline", "manager_email"]);
    i.addRow(["INV-001", "C001", "Glow Serum Launch", "1 Reel and 2 Stories", new Date(`${futureDate()}T00:00:00Z`), "manager@example.com"]);
    i.addRow(["INV-002", "C001", "Another Launch", "1 Reel", "15/12/2099", "manager@example.com"]);
    const r = await check(new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer));
    expect(r.errors).toEqual([]);
    expect(r.creators[0]).toMatchObject({ creatorId: "C001", name: "Riya Kapoor", email: "riya.kapoor@example.com", standardFee: 1000000 });
    expect(r.invitations[1].postDeadline).toBe("2099-12-15");
  });

  it("aggregates every error instead of stopping at the first", async () => {
    const r = await check(await buildWorkbook({ creators: [{ ...C1, email: "" }, { ...C2, standard_fee: "abc" }], invitations: [{ ...I1, manager_email: "" }, invitation("INV-003", "C404")] }));
    expect(r.errors.length).toBeGreaterThanOrEqual(4);
    for (const e of r.errors) expect(e).toEqual(expect.objectContaining({ sheet: expect.anything(), error_code: expect.any(String), message: expect.any(String) }));
  });
});
