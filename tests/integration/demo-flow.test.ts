import { beforeEach, describe, expect, it } from "vitest";
import { getDb, resetDbForTests } from "@/lib/db";
import { mockEmailControl } from "@/lib/resend/provider";
import { advanceClock, runDemoScenario } from "@/services/simulation/simulation-service";

const MANAGER = "manager@glowleaf.test";

async function statuses(uploadId: string) {
  const db = await getDb();
  const rows = (await db.query("select external_invite_id, status, status_reason, confirmed_fee, reminder_count, counteroffer_count, clarification_count from invitations where upload_id = $1 order by external_invite_id", [uploadId])).rows;
  return Object.fromEntries(rows.map((r) => [r.external_invite_id as string, r]));
}

describe("demonstration scenario (8 creators, end to end)", () => {
  beforeEach(async () => {
    await resetDbForTests();
    mockEmailControl.reset();
  });

  it("plays every scripted creator through the real pipeline and sends exactly one summary", async () => {
    const db = await getDb();
    const { uploadId, log } = await runDemoScenario(db, MANAGER);
    const s = await statuses(uploadId);
    expect(log[0]).toContain("LAUNCHED");
    expect(s["INV-001"].status).toBe("CONFIRMED");
    expect(s["INV-001"].confirmed_fee).toBe("10000.00");
    expect(s["INV-002"].status).toBe("CONFIRMED");
    expect(s["INV-002"].confirmed_fee).toBe("14000.00");
    expect(s["INV-003"].status).toBe("CONFIRMED");
    expect(s["INV-003"].confirmed_fee).toBe("11000.00");
    expect(s["INV-003"].counteroffer_count).toBe(1);
    expect(s["INV-004"].status).toBe("DECLINED");
    expect(s["INV-005"].status).toBe("ESCALATED");
    expect(s["INV-006"].status).toBe("AWAITING_REPLY");
    expect(s["INV-007"].status).toBe("DECLINED");
    expect(s["INV-007"].clarification_count).toBe(1);
    expect(s["INV-008"].status).toBe("DECLINED");
    expect(s["INV-008"].status_reason).toBe("OPT_OUT");

    // Escalation email with the exact subject.
    const esc = mockEmailControl.sent.filter((m) => m.subject === "ESCALATION [INV-005]");
    expect(esc).toHaveLength(1);
    // Opt-out gets no acknowledgement.
    const toNikhil = mockEmailControl.sent.filter((m) => m.to === "nikhil.joshi@creators.example");
    expect(toNikhil).toHaveLength(1); // only the initial outreach
    // max fee never disclosed in initial outreach
    const meeraFirst = mockEmailControl.sent.find((m) => m.to === "meera.iyer@creators.example" && m.subject.includes("Creator Collaboration"))!;
    expect(meeraFirst.text).toContain("₹8,000");
    expect(meeraFirst.text).not.toContain("11,000");

    // T+61: exactly one reminder, only to the silent creator.
    await advanceClock(db, 61, MANAGER);
    const reminders = mockEmailControl.sent.filter((m) => m.subject.includes("Reminder"));
    expect(reminders.map((r) => r.to)).toEqual(["dev.malhotra@creators.example"]);
    expect((await statuses(uploadId))["INV-006"].status).toBe("REMINDER_SENT");

    // T+121: resolved; exactly one summary in the case format.
    await advanceClock(db, 60, MANAGER);
    const s2 = await statuses(uploadId);
    expect(s2["INV-006"].status).toBe("NO_RESPONSE");
    expect(mockEmailControl.sent.filter((m) => m.subject.includes("Reminder"))).toHaveLength(1);
    const summaries = mockEmailControl.sent.filter((m) => m.subject === "Creator outreach summary");
    expect(summaries).toHaveLength(1);
    const body = summaries[0].text;
    expect(body).toContain("INV-001 | CONFIRMED | 10000");
    expect(body).toContain("INV-002 | CONFIRMED | 14000");
    expect(body).toContain("INV-004 | DECLINED | -");
    expect(body).toContain("INV-005 | ESCALATED | -");
    expect(body).toContain("INV-006 | NO_RESPONSE | -");
    expect(body).toContain("Budget compliance: PASS");

    // Further ticks never send a second summary.
    await advanceClock(db, 30, MANAGER);
    expect(mockEmailControl.sent.filter((m) => m.subject === "Creator outreach summary")).toHaveLength(1);
    // Every creator email subject starts with the invite id.
    for (const m of mockEmailControl.sent.filter((x) => x.to.endsWith("@creators.example"))) expect(m.subject).toMatch(/^\[INV-\d{3}\]/);
  });
});
