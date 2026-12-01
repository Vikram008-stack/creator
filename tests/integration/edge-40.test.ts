/**
 * The 40-row tough test set (lib/demo/edge-data.ts) through the real pipeline: upload the roster,
 * deliver every reply in file order, run the clock past the 120-minute deadline, then compare each
 * invitation's final status and fee with the expected outcome.
 */
import { describe, expect, it } from "vitest";
import { buildWorkbook } from "@/lib/demo/workbook";
import { runAll } from "@/lib/jobs/runner";
import { handleUpload } from "@/services/uploads/upload-service";
import { simulateCreatorReply } from "@/services/simulation/simulation-service";
import { EDGE_CASES, EDGE_MANAGER_A, EDGE_MANAGER_B, edgeCreators, edgeInvitations, edgeReplyRows } from "@/lib/demo/edge-data";
import { advance, fresh, MANAGER, sentWithSubject } from "../support/harness";

describe("40-row tough test set", () => {
  it("every scenario ends in its expected status and fee", async () => {
    const db = await fresh();
    const data = await buildWorkbook({ creators: edgeCreators(), invitations: edgeInvitations() });
    const up = await handleUpload(db, { fileName: "glowleaf-40-roster.xlsx", data, uploadedBy: MANAGER });
    expect(up.errors).toEqual([]);
    expect(up.status).toBe("LAUNCHED");
    expect(up.invitations).toBe(40);
    await runAll(db);
    for (const r of edgeReplyRows()) {
      const inv = (await db.query("select id from invitations where external_invite_id = $1", [r.invite_id])).rows[0];
      await simulateCreatorReply(db, { invitationId: inv.id as string, text: r.reply_text, from: r.from_email || undefined });
    }
    await advance(db, 61);
    await advance(db, 60);
    const rows = Object.fromEntries((await db.query("select external_invite_id as id, status, confirmed_fee, status_reason from invitations")).rows.map((r) => [r.id, r]));
    const mismatches: string[] = [];
    for (const c of EDGE_CASES) {
      const r = rows[`INV-${c.n}`];
      const feeOk = c.expectedFee === undefined || Number(r.confirmed_fee) === c.expectedFee;
      if (r.status !== c.expectedStatus || !feeOk) mismatches.push(`INV-${c.n} [${c.level}] ${c.scenario}: got ${r.status}${r.status_reason ? `/${r.status_reason}` : ""} ${r.confirmed_fee ?? ""}, expected ${c.expectedStatus} ${c.expectedFee ?? ""}`);
    }
    expect(mismatches).toEqual([]);
    // Side checks
    const sup = (await db.query("select email from suppression_list order by 1")).rows.map((r) => r.email);
    expect(sup).toEqual(["kabir.anand@creators.example", "yash.thakur@creators.example"]);
    const dels = (await db.query("select d.deliverable_type, d.status from deliverables d join invitations i on i.id = d.invitation_id where i.external_invite_id = 'INV-239' order by 1")).rows.map((r) => `${r.deliverable_type}:${r.status}`);
    expect(dels).toEqual(["reel:SUBMITTED", "story:SUBMITTED"]);
    const summaries = sentWithSubject(/^Creator outreach summary$/).map((m) => m.to).sort();
    expect(summaries).toEqual([EDGE_MANAGER_B, EDGE_MANAGER_A].sort());
    const spend = Number((await db.query("select sum(confirmed_fee) as s from invitations where status = 'CONFIRMED'")).rows[0].s);
    expect(spend).toBe(EDGE_CASES.reduce((a, c) => a + (c.expectedStatus === "CONFIRMED" ? c.expectedFee ?? 0 : 0), 0));
  });
});
