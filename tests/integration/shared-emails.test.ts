import { describe, expect, it } from "vitest";
import { setAllowSharedCreatorEmails } from "@/lib/settings";
import { creator, fresh, invitation, launch, reply } from "../support/harness";

const ONE = "me@inbox.example";
const creators = () => [creator("C001", 10000, 14000, { email: ONE }), creator("C002", 9000, 12000, { email: ONE }), creator("C003", 8000, 11000, { email: ONE })];
const invites = () => [invitation("INV-001", "C001"), invitation("INV-002", "C002"), invitation("INV-003", "C003")];

describe("same email for several creators", () => {
  it("is rejected by default (case rule #20)", async () => {
    const db = await fresh();
    const { out } = await launch(db, creators(), invites());
    expect(out.status).toBe("INVALID");
    expect(out.errors.map((e) => e.error_code)).toContain("DUPLICATE_CREATOR_EMAIL");
  });

  it("is allowed with the setting on: a warning, all invites launch, each reply goes to its own invite", async () => {
    const db = await fresh();
    await setAllowSharedCreatorEmails(db, true);
    const { out } = await launch(db, creators(), invites());
    expect(out.status).toBe("LAUNCHED");
    expect(out.errors).toHaveLength(0);
    expect(out.warnings.filter((w) => w.error_code === "SHARED_CREATOR_EMAIL")).toHaveLength(2);
    expect(Number((await db.query("select count(*)::int as n from invitations")).rows[0].n)).toBe(3);
    const r = await reply(db, "INV-002", "Yes, that works for me!");
    const st = Object.fromEntries((await db.query("select external_invite_id, status from invitations")).rows.map((x) => [x.external_invite_id, x.status]));
    expect({ result: r.result, ...st }).toMatchObject({ "INV-001": "AWAITING_REPLY", "INV-002": "CONFIRMED", "INV-003": "AWAITING_REPLY" });
  });
});
