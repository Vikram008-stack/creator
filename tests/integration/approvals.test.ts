/**
 * Manager approval gate: creator replies are classified and held (no creator email), the manager
 * gets one approval email with reasons + email previews, and replies APPROVE / REJECT.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db/types";
import { setApprovalRequired } from "@/lib/settings";
import { runAll } from "@/lib/jobs/runner";
import { mockEmailControl } from "@/lib/resend/provider";
import { approvalReplyTo } from "@/lib/jobs/enqueue";
import { ingestInbound } from "@/services/inbound/inbound-service";
import { approveDecision, sendApprovalDigest } from "@/services/approvals/approval-service";
import { parseApprovalReply } from "@/lib/email/approval";
import { advance, creator, fresh, inv, invitation, launch, MANAGER, managerReply, reply, sentWithSubject } from "../support/harness";

let db: Db;
beforeEach(async () => {
  db = await fresh();
  await setApprovalRequired(db, true);
});

async function setup() {
  await launch(
    db,
    [creator("C001", 10000, 14000), creator("C002", 10000, 14000), creator("C003", 10000, 14000), creator("C004", 10000, 14000)],
    [invitation("INV-001", "C001"), invitation("INV-002", "C002"), invitation("INV-003", "C003"), invitation("INV-004", "C004")],
  );
  mockEmailControl.reset();
}

const managerEmail = (token: string, text: string, from = MANAGER, id = `appr-${Math.random()}`) =>
  ingestInbound(db, { providerEmailId: id, from, to: [approvalReplyTo(token)], cc: [], receivedFor: [approvalReplyTo(token)], subject: "Re: Approval needed", text, html: null, headers: {}, messageId: `<${id}@mgr>`, receivedAt: new Date() });

describe("manager approval gate", () => {
  it("holds every decision with reason + previews, emails one approval list, and executes only what the manager approves", async () => {
    await setup();
    const r1 = await reply(db, "INV-001", "Yes, that works for me!");
    const r2 = await reply(db, "INV-002", "I can do it, but I need a 3-month exclusivity clause.");
    await reply(db, "INV-003", "Could you do ₹12,000?");
    await reply(db, "INV-004", "Please stop emailing me.");

    // Classified but nothing applied or sent to creators.
    expect(r1.result).toMatch(/^AWAITING APPROVAL: .*-> CONFIRMED/);
    expect(r1.approval?.classification).toBe("CONFIRM DEAL");
    expect(r1.approval?.previews[0]).toMatchObject({ audience: "CREATOR", to: "c001@creators.example", subject: "[INV-001] Collaboration confirmed" });
    // Escalations skip the approval list: raised straight to the roster's manager email and recorded.
    expect(r2.approval).toBeUndefined();
    expect(r2.result).toMatch(/ESCALATED/);
    expect((await inv(db, "INV-002")).status).toBe("ESCALATED");
    await runAll(db);
    expect(sentWithSubject(/^ESCALATION \[INV-002\]/).map((m) => m.to)).toEqual([MANAGER]);
    expect(sentWithSubject(/^ESCALATION \[INV-002\]/)[0].text).toContain("YES  = approve what the creator asked for");
    for (const id of ["INV-001", "INV-003", "INV-004"]) expect((await inv(db, id)).status).toBe("AWAITING_REPLY");
    expect(mockEmailControl.sent.filter((m) => m.to.endsWith("@creators.example"))).toHaveLength(0); // not even a "we're checking" ack

    // One approval email to the manager, subject starts with an invite ID.
    expect(await sendApprovalDigest(db, MANAGER, { force: true })).toMatch(/3 decisions/);
    await runAll(db);
    const req = sentWithSubject(/Approval needed/);
    expect(req).toHaveLength(1);
    expect(req[0].to).toBe(MANAGER);
    expect(req[0].subject).toBe("[INV-001] +2 more · Approval needed: 3 creator replies classified");
    expect(req[0].text).toContain("NOTHING has been sent to any creator yet");
    expect(req[0].text).toContain("EMAIL PREVIEW → creator c001@creators.example");
    expect(req[0].replyTo).toMatch(/\+a_[a-z2-9]{32}@/);
    const token = req[0].replyTo!.match(/\+a_([a-z2-9]{32})@/)![1];

    // A stranger cannot approve.
    expect(await managerEmail(token, "APPROVE ALL", "intruder@evil.example")).toMatch(/quarantined/);
    expect((await inv(db, "INV-001")).status).toBe("AWAITING_REPLY");

    // Manager approves all except the opt-out, which they reject.
    const out = await managerEmail(token, "YES\nNO INV-004\n\nOn Mon, Glowleaf wrote:\n> APPROVE ALL");
    expect(out).toBe("approval reply: 2 approved, 1 rejected");
    await runAll(db);
    expect((await inv(db, "INV-001")).status).toBe("CONFIRMED");
    expect((await inv(db, "INV-002")).status).toBe("ESCALATED");
    expect((await inv(db, "INV-004")).status).toBe("AWAITING_REPLY"); // rejected: untouched
    const confirmation = mockEmailControl.sent.find((m) => m.subject === "[INV-001] Collaboration confirmed")!;
    expect(confirmation.to).toBe("c001@creators.example");
    expect(confirmation.text).toContain(r1.approval!.previews[0].text.split("\n")[0]); // sent as previewed
    expect(mockEmailControl.sent.filter((m) => m.to === "c004@creators.example")).toHaveLength(0);
    const receipt = sentWithSubject(/Approval received/);
    expect(receipt[0].subject).toBe("[INV-001] +2 more · Approval received: 2 approved, 1 rejected");
    const statuses = (await db.query("select status, count(*)::int as n from pending_decisions group by 1 order by 1")).rows;
    expect(statuses).toEqual([{ status: "APPROVED", n: 2 }, { status: "REJECTED", n: 1 }]);
  });

  it("the outreach deadline never closes an invitation whose reply is awaiting approval; approving later still works", async () => {
    await setup();
    await reply(db, "INV-001", "Yes, that works for me!");
    await advance(db, 200); // past the 120-minute resolution deadline
    expect((await inv(db, "INV-001")).status).toBe("AWAITING_REPLY");
    const p = (await db.query("select id from pending_decisions where status = 'PENDING'")).rows[0];
    expect((await approveDecision(db, p.id as string, MANAGER, "DASHBOARD")).ok).toBe(true);
    expect((await inv(db, "INV-001")).status).toBe("CONFIRMED");
  });

  it("an unreadable manager reply changes nothing and says how to answer", async () => {
    await setup();
    await reply(db, "INV-001", "Yes, that works for me!");
    await sendApprovalDigest(db, MANAGER, { force: true });
    await runAll(db);
    const token = sentWithSubject(/Approval needed/)[0].replyTo!.match(/\+a_([a-z2-9]{32})@/)![1];
    expect(await managerEmail(token, "Looks good to me, thanks")).toBe("approval reply: 0 approved, 0 rejected");
    await runAll(db);
    expect((await inv(db, "INV-001")).status).toBe("AWAITING_REPLY");
    expect(sentWithSubject(/Approval received/)[0].text).toContain("could not be read");
  });

  it("with approval off the engine still acts immediately (unchanged behaviour)", async () => {
    await setApprovalRequired(db, false);
    await setup();
    const r = await reply(db, "INV-001", "Yes, that works for me!");
    expect(r.result).toMatch(/CONFIRM/);
    expect((await inv(db, "INV-001")).status).toBe("CONFIRMED");
  });
});

describe("escalation YES / NO (manager email from the roster)", () => {
  it("YES approves exactly what the creator asked for; the creator is asked to confirm", async () => {
    await setup();
    await reply(db, "INV-002", "I can do it, but I need a 3-month exclusivity clause.");
    await runAll(db);
    await managerReply(db, "INV-002", "Yes");
    const esc = (await db.query("select status, approved_terms from escalations")).rows[0];
    expect(esc.status).toBe("APPROVED");
    expect(String(esc.approved_terms).toLowerCase()).toContain("exclusivity");
    await runAll(db);
    expect(mockEmailControl.sent.some((m) => m.to === "c002@creators.example" && /\[INV-002\]/.test(m.subject))).toBe(true);
  });
  it("NO rejects; vague replies are still not treated as a decision", async () => {
    await setup();
    await reply(db, "INV-002", "I can do it, but I need a 3-month exclusivity clause.");
    await runAll(db);
    await managerReply(db, "INV-002", "Sounds fine, go ahead");
    expect((await db.query("select status from escalations")).rows[0].status).toBe("PENDING");
    await managerReply(db, "INV-002", "No");
    expect((await db.query("select status from escalations")).rows[0].status).toBe("REJECTED");
  });
  it("YES can never approve a fee above the maximum", async () => {
    await setup();
    await reply(db, "INV-002", "I'll do it for ₹16,000 with 3-month exclusivity.");
    await runAll(db);
    await managerReply(db, "INV-002", "YES");
    expect((await db.query("select status from escalations")).rows[0].status).toBe("PENDING");
  });
});

describe("approval reply parser", () => {
  const ids = ["INV-201", "INV-202", "INV-203"];
  it("APPROVE ALL / lists / REJECT wins / EXCEPT / quoted text ignored", () => {
    expect([...parseApprovalReply("APPROVE ALL", ids).approve]).toEqual(ids);
    expect([...parseApprovalReply("approve inv-201, INV-203", ids).approve]).toEqual(["INV-201", "INV-203"]);
    const mixed = parseApprovalReply("APPROVE ALL\nREJECT INV-202", ids);
    expect([...mixed.approve]).toEqual(["INV-201", "INV-203"]);
    expect([...mixed.reject]).toEqual(["INV-202"]);
    expect([...parseApprovalReply("APPROVE ALL EXCEPT INV-203", ids).approve]).toEqual(["INV-201", "INV-202"]);
    expect(parseApprovalReply("> APPROVE ALL", ids).understood).toBe(false);
    expect(parseApprovalReply("Approved.", ids).approve.size).toBe(3);
    expect(parseApprovalReply("sounds fine", ids).understood).toBe(false);
    expect([...parseApprovalReply("YES", ids).approve]).toEqual(ids);
    expect([...parseApprovalReply("YES\nNO INV-203", ids).reject]).toEqual(["INV-203"]);
    expect(parseApprovalReply("APPROVE INV-2011", ids).understood).toBe(false); // no partial ID matches
  });
});

describe("evaluation of the replies under review", () => {
  it("classifies the batch and all rubric checks pass", async () => {
    const { evaluateReview } = await import("@/services/approvals/evaluation");
    await setup();
    await reply(db, "INV-001", "Yes, that works for me!");
    await reply(db, "INV-002", "I can do it, but I need a 3-month exclusivity clause.");
    await reply(db, "INV-003", "My rate is ₹20,000.");
    await reply(db, "INV-004", "Thanks, but I'll pass on this one.");
    await runAll(db);
    const ev = await evaluateReview(db, { email: MANAGER, admin: true });
    expect(ev.checks.filter((c) => !c.pass)).toEqual([]);
    const labels = ev.breakdown.map((b) => b.label).join(" | ");
    expect(labels).toMatch(/CONFIRM DEAL/);
    expect(labels).toMatch(/COUNTEROFFER/);
    expect(labels).toMatch(/DECLINE/);
    expect(labels).toMatch(/ESCALATED/);
    // Uploaded replies are reviewed on the dashboard: no approval email is scheduled for them.
    expect(Number((await db.query("select count(*)::int as n from scheduled_jobs where job_type = 'APPROVAL_DIGEST'")).rows[0].n)).toBe(0);
  });
});
