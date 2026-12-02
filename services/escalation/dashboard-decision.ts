import "server-only";
import type { Db } from "@/lib/db/types";
import { now as clockNow } from "@/lib/clock";
import { parseManagerDecision } from "@/lib/email/manager-decision";
import type { Scope } from "@/lib/auth/session";
import { loadContext } from "../common";
import { applyManagerDecision, recordManagerDecision, type DecisionOutcome } from "./escalation-service";

/**
 * Manager decision from the dashboard. Same rules as an emailed decision: explicit command only,
 * only the invitation's manager (or an admin) may decide, and no fee above the approved maximum.
 */
export async function decideFromDashboard(db: Db, scope: Scope, escalationId: string, command: string): Promise<DecisionOutcome> {
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const esc = (await q.query("select * from escalations where id = $1 for update", [escalationId])).rows[0];
    if (!esc) throw new Error("Escalation not found");
    const c = await loadContext(q, esc.invitation_id as string, true);
    if (!scope.admin && c.inv.managerEmail.toLowerCase() !== scope.email) {
      return { accepted: false, outcome: "NOT AUTHORISED", detail: "Only the manager this invitation reports to can decide." };
    }
    const decision = parseManagerDecision(command);
    const out = await applyManagerDecision(q, c, esc, decision, { email: scope.email, via: "DASHBOARD" }, `dash:${escalationId}:${now.getTime()}`, now);
    await recordManagerDecision(q, { escalationId, invitationId: c.inv.id, managerEmail: c.inv.managerEmail, messageId: null, from: scope.email, via: "DASHBOARD", replyText: command, parsed: decision.kind, out });
    return out;
  });
}
