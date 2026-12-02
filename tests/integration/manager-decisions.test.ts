import { describe, expect, it } from "vitest";
import { runAll } from "@/lib/jobs/runner";
import { decideFromDashboard } from "@/services/escalation/dashboard-decision";
import { listManagerDecisions } from "@/services/dashboard/manager-decisions";
import { creator, fresh, invitation, launch, MANAGER, managerReply, reply } from "../support/harness";

describe("manager decisions are accounted for separately", () => {
  it("records email replies from the roster manager, unreadable replies, wrong senders and dashboard decisions", async () => {
    const db = await fresh();
    await launch(db, [creator("C001"), creator("C002")], [invitation("INV-001", "C001"), invitation("INV-002", "C002")]);
    await reply(db, "INV-001", "I can do it, but I need a 3-month exclusivity clause.");
    await reply(db, "INV-002", "Happy to, but only with usage rights for ads.");
    await runAll(db);

    await managerReply(db, "INV-001", "APPROVE TERMS: exclusivity", "intruder@evil.example"); // wrong sender
    await managerReply(db, "INV-001", "Sounds fine"); // not understood
    await managerReply(db, "INV-001", "YES"); // accepted
    const esc2 = (await db.query("select e.id from escalations e join invitations i on i.id = e.invitation_id where i.external_invite_id = 'INV-002'")).rows[0].id as string;
    await decideFromDashboard(db, { email: MANAGER, admin: false }, esc2, "NO");

    const rows = await listManagerDecisions(db, { email: MANAGER, admin: true });
    const summary = rows.map((r) => [r.inviteId, r.via, r.parsed, r.accepted, r.fromEmail]).reverse();
    expect(summary).toEqual([
      ["INV-001", "EMAIL", "UNAUTHORISED_SENDER", false, "intruder@evil.example"],
      ["INV-001", "EMAIL", "INVALID", false, MANAGER],
      ["INV-001", "EMAIL", "YES", true, MANAGER],
      ["INV-002", "DASHBOARD", "NO", true, MANAGER],
    ]);
    expect(rows.every((r) => r.raisedAt !== null && r.minutesToDecide !== null)).toBe(true);
    expect((await listManagerDecisions(db, { email: MANAGER, admin: false }, { invitationId: rows[0].invitationId! })).length).toBeGreaterThan(0);
  });
});
