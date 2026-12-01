/**
 * "What the owner expects to see" — the case section, checked literally.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db/types";
import { mockEmailControl } from "@/lib/resend/provider";
import { runAll } from "@/lib/jobs/runner";
import { buildWorkbook } from "@/lib/demo/workbook";
import { handleUpload } from "@/services/uploads/upload-service";
import { advance, creator, fresh, invitation, launch, MANAGER, managerReply, reply, sentWithSubject } from "../support/harness";

let db: Db;
beforeEach(async () => {
  db = await fresh();
});

/** The case's own example: 12000 confirmed, a decline, a silent creator, an escalation. */
async function caseExample() {
  await launch(
    db,
    [creator("C001", 10000, 14000), creator("C002", 8000, 11000), creator("C003", 9000, 12000), creator("C004", 7000, 9000)],
    [invitation("INV-001", "C001"), invitation("INV-002", "C002"), invitation("INV-003", "C003"), invitation("INV-004", "C004")],
  );
  await reply(db, "INV-001", "I confirm 12,000.");
  await reply(db, "INV-002", "Thanks, but I'm not interested.");
  await reply(db, "INV-004", "Happy to, but only with a 3-month exclusivity clause.");
}

describe("Case: what the owner expects to see", () => {
  it("each invitation needing a decision gets its own email: ESCALATION [INV-xxx]", async () => {
    await launch(db, [creator("C001"), creator("C002", 8000, 11000)], [invitation("INV-001", "C001"), invitation("INV-002", "C002")]);
    await reply(db, "INV-001", "Only with exclusivity.");
    await reply(db, "INV-002", "Fine, if I can reuse it in my paid ads.");
    const esc = mockEmailControl.sent.filter((m) => m.subject.startsWith("ESCALATION"));
    expect(esc.map((m) => m.subject).sort()).toEqual(["ESCALATION [INV-001]", "ESCALATION [INV-002]"]);
    expect(esc.every((m) => m.to === MANAGER)).toBe(true);
  });

  it("within two hours of upload: one 'Creator outreach summary' with one line per invitation in the exact form", async () => {
    await caseExample();
    expect(sentWithSubject(/^Creator outreach summary$/)).toHaveLength(0); // INV-003 is still being chased
    await advance(db, 61); // the single reminder for INV-003
    await advance(db, 59); // T+120
    const s = sentWithSubject(/^Creator outreach summary$/);
    expect(s).toHaveLength(1);
    expect(s[0].to).toBe(MANAGER);
    expect(s[0].text.startsWith(["INV-001 | CONFIRMED | 12000", "INV-002 | DECLINED | -", "INV-003 | NO_RESPONSE | -", "INV-004 | ESCALATED | -"].join("\n"))).toBe(true);
    await advance(db, 240);
    expect(sentWithSubject(/^Creator outreach summary$/)).toHaveLength(1); // she hears back once
  });

  it("every email the system sends starts its subject with the invite ID (case-mandated ESCALATION / summary subjects aside)", async () => {
    await caseExample();
    await managerReply(db, "INV-004", "Sounds fine"); // not a valid command → receipt email to the manager
    await managerReply(db, "INV-004", "APPROVE TERMS: 3-month exclusivity");
    await reply(db, "INV-001", "Here is the reel https://instagram.com/reel/r1");
    await advance(db, 61);
    await advance(db, 60);
    await handleUpload(db, { fileName: "bad.xlsx", data: await buildWorkbook({ creators: [creator("C009")] , invitations: [invitation("INV-009", "C404")] }), uploadedBy: MANAGER });
    await runAll(db);
    const subjects = mockEmailControl.sent.map((m) => m.subject);
    expect(subjects.length).toBeGreaterThan(10);
    const bad = subjects.filter((s) => !/^\[INV-\d+\]/.test(s) && !/^ESCALATION \[INV-\d+\]$/.test(s) && s !== "Creator outreach summary");
    expect(bad).toEqual([]);
    expect(subjects).toContain("[INV-009] Creator upload rejected: bad.xlsx (1 problem)");
  });

  it.each([
    ["a missing sheet", async () => buildWorkbook({ creators: [creator("C001")] }), "MISSING_SHEET"],
    ["an invitation for a creator who isn't on the list", async () => buildWorkbook({ creators: [creator("C001")], invitations: [invitation("INV-001", "C999")] }), "CREATOR_NOT_FOUND"],
    ["a creator with no email", async () => buildWorkbook({ creators: [{ ...creator("C001"), email: "" }], invitations: [invitation("INV-001", "C001")] }), "MISSING_CREATOR_EMAIL"],
    ["an invitation with no manager email", async () => buildWorkbook({ creators: [creator("C001")], invitations: [{ ...invitation("INV-001", "C001"), manager_email: "" }] }), "MISSING_MANAGER_EMAIL"],
  ])("file with %s: the manager is told clearly what's wrong, nothing goes to creators", async (_label, build, code) => {
    const out = await handleUpload(db, { fileName: "roster.xlsx", data: await build(), uploadedBy: MANAGER });
    await runAll(db);
    expect(out.status).toBe("INVALID");
    expect(mockEmailControl.sent).toHaveLength(1);
    const m = mockEmailControl.sent[0];
    expect(m.to).toBe(MANAGER);
    expect(m.text).toContain("No emails were sent to any creator.");
    expect(m.text).toContain(code);
    expect(Number((await db.query("select count(*)::int as n from invitations")).rows[0].n)).toBe(0);
  });
});
