import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import type { Db } from "@/lib/db/types";
import { runAll } from "@/lib/jobs/runner";
import { parseRepliesWorkbook } from "@/lib/replies/parse";
import { handleUpload } from "@/services/uploads/upload-service";
import { simulateCreatorReply } from "@/services/simulation/simulation-service";
import { fresh, MANAGER, sentWithSubject } from "../support/harness";

let db: Db;
const sample = (f: string) => new Uint8Array(fs.readFileSync(path.join(process.cwd(), "public", "samples", f)));
const status = async () => Object.fromEntries((await db.query("select external_invite_id as id, status from invitations order by 1")).rows.map((r) => [r.id, r.status]));

beforeEach(async () => {
  db = await fresh();
});

describe("shipped sample test data", () => {
  it("sample roster validates and launches 12 invitations", async () => {
    const out = await handleUpload(db, { fileName: "glowleaf-sample-roster.xlsx", data: sample("glowleaf-sample-roster.xlsx"), uploadedBy: MANAGER });
    expect(out.status).toBe("LAUNCHED");
    expect(out.invitations).toBe(12);
  });

  it("sample creator replies produce the documented outcomes (6 escalations)", async () => {
    await handleUpload(db, { fileName: "glowleaf-sample-roster.xlsx", data: sample("glowleaf-sample-roster.xlsx"), uploadedBy: MANAGER });
    await runAll(db);
    const parsed = await parseRepliesWorkbook("glowleaf-sample-creator-replies.xlsx", sample("glowleaf-sample-creator-replies.xlsx"));
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(15);
    const results: string[] = [];
    for (const r of parsed.rows) {
      const inv = (await db.query("select id from invitations where external_invite_id = $1", [r.inviteId])).rows[0];
      results.push((await simulateCreatorReply(db, { invitationId: inv.id as string, text: r.text, from: r.fromEmail ?? undefined })).result);
    }
    expect(results[11]).toContain("quarantined");
    expect(await status()).toEqual({
      "INV-101": "CONFIRMED",
      "INV-102": "ESCALATED",
      "INV-103": "ESCALATED",
      "INV-104": "ESCALATED",
      "INV-105": "ESCALATED",
      "INV-106": "ESCALATED",
      "INV-107": "ESCALATED",
      "INV-108": "CONFIRMED",
      "INV-109": "DECLINED",
      "INV-110": "DECLINED",
      "INV-111": "DECLINED",
      "INV-112": "AWAITING_REPLY",
    });
    const fees = Object.fromEntries((await db.query("select external_invite_id as id, confirmed_fee from invitations where status = 'CONFIRMED'")).rows.map((r) => [r.id, r.confirmed_fee]));
    expect(fees).toEqual({ "INV-101": "12000.00", "INV-108": "16000.00" });
    expect(sentWithSubject(/^ESCALATION \[INV-10[2-7]\]$/)).toHaveLength(6);
    const types = (await db.query("select escalation_type from escalations order by created_at")).rows.map((r) => r.escalation_type);
    expect(types).toHaveLength(6);
    expect(types).toEqual(expect.arrayContaining(["EXCLUSIVITY", "SUSPICIOUS_CONTENT"]));
    // Over-maximum fees (INV-104 asks 15,000; INV-105 claims 40,000) are flagged on their escalations.
    const flagged = (await db.query("select i.external_invite_id as id from escalations e join invitations i on i.id = e.invitation_id where e.fee_exceeds_max")).rows.map((r) => r.id);
    expect(flagged.sort()).toEqual(["INV-104", "INV-105"]);
  });

  it("replies parser reports bad rows and skips them", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Replies");
    ws.addRow(["invite_id", "reply_text", "from_email"]);
    ws.addRow(["INV-101", "Yes!", ""]);
    ws.addRow(["", "No invite id", ""]);
    ws.addRow(["INV-102", "", ""]);
    ws.addRow(["INV-103", "Hi", "not-an-email"]);
    const r = await parseRepliesWorkbook("r.xlsx", new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer));
    expect(r.rows.map((x) => x.inviteId)).toEqual(["INV-101"]);
    expect(r.errors.map((e) => e.field)).toEqual(["invite_id", "reply_text", "from_email"]);
    expect((await parseRepliesWorkbook("bad.xlsx", new Uint8Array([1, 2, 3]))).errors.length).toBe(1);
  });
});
