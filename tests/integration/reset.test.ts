import { describe, expect, it } from "vitest";
import { resetAllData } from "@/services/admin/reset-service";
import { creator, fresh, invitation, launch, MANAGER, reply } from "../support/harness";

describe("reset data", () => {
  it("deletes all campaign data, keeps opt-outs unless asked, and records the reset", async () => {
    const db = await fresh();
    await launch(db, [creator("C001"), creator("C002")], [invitation("INV-001", "C001"), invitation("INV-002", "C002")]);
    await reply(db, "INV-002", "Please stop emailing me.");
    const count = async (t: string) => Number((await db.query(`select count(*)::int as n from ${t}`)).rows[0].n);
    expect(await count("invitations")).toBe(2);
    expect(await count("suppression_list")).toBeGreaterThan(0);

    const r = await resetAllData(db, MANAGER);
    expect(r.removed.invitations).toBe(2);
    for (const t of ["uploads", "campaigns", "creators", "invitations", "email_messages", "email_outbox", "escalations", "scheduled_jobs"]) expect(await count(t)).toBe(0);
    expect(await count("suppression_list")).toBeGreaterThan(0); // opt-outs kept by default
    expect((await db.query("select action from audit_logs")).rows.map((x) => x.action)).toEqual(["DATA_RESET"]);

    await resetAllData(db, MANAGER, { clearOptOuts: true });
    expect(await count("suppression_list")).toBe(0);
    // A fresh upload works after a reset.
    await launch(db, [creator("C001")], [invitation("INV-001", "C001")]);
    expect(await count("invitations")).toBe(1);
  });
});
