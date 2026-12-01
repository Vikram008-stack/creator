import type { Db, Queryable } from "@/lib/db/types";
import { now as clockNow } from "@/lib/clock";
import { updateInvitation } from "@/lib/repo";
import { ACTIVE_OUTREACH } from "@/lib/rules/state-machine";
import { cancelInvitationJobs, cancelPendingCreatorEmails } from "@/lib/jobs/schedule";
import { creatorFacts, loadContext, queueCreatorEmail, type InvitationContext } from "../common";
import { isSuppressed } from "./suppression";
import { createEscalation } from "../escalation/escalation-service";
import { maybeSendSummary } from "../summary/summary-service";

/** SEND_OUTREACH job: queue the initial invitation email at the standard fee (Rule A). */
export async function enqueueInitialOutreach(db: Db, invitationId: string): Promise<string> {
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const c = await loadContext(q, invitationId, true);
    if (c.inv.status !== "OUTREACH_QUEUED") return `skipped: status ${c.inv.status}`;
    if (c.creator.doNotContact || (await isSuppressed(q, c.creator.email))) {
      await updateInvitation(q, c.inv, { status: "DECLINED", statusReason: "OPT_OUT", deliveryState: "SUPPRESSED" }, { actorType: "SYSTEM", reason: "Creator previously opted out; no outreach sent" });
      await cancelInvitationJobs(q, c.inv.id, ["OUTREACH_REMINDER"], "Creator suppressed");
      await maybeSendSummary(q, c.inv.uploadId, now);
      return "suppressed";
    }
    // Never disclose max_fee: the initial offer is exactly the standard fee snapshot.
    const next = await updateInvitation(q, c.inv, { currentOffer: c.inv.standardFee, deliveryState: "QUEUED" }, { actorType: "SYSTEM", action: "OUTREACH_QUEUED" });
    await queueCreatorEmail(q, { ...c, inv: next }, "INITIAL_OUTREACH", creatorFacts({ ...c, inv: next }, next.standardFee), `outreach:${next.id}`, next.version);
    return "queued";
  });
}

/** OUTREACH_REMINDER job: at most one unsolicited reminder, only while nobody has replied. */
export async function enqueueReminder(db: Db, invitationId: string): Promise<string> {
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const c = await loadContext(q, invitationId, true);
    const inv = c.inv;
    if (inv.status !== "AWAITING_REPLY") return `skipped: status ${inv.status}`;
    if (inv.reminderCount > 0) return "skipped: reminder already sent";
    if (inv.substantiveReplyCount > 0) return "skipped: creator replied";
    if (inv.resolutionDueAt && now >= inv.resolutionDueAt) return "skipped: past deadline";
    if (c.creator.doNotContact || (await isSuppressed(q, c.creator.email))) return "skipped: suppressed";
    const next = await updateInvitation(q, inv, { incReminder: true }, { actorType: "SCHEDULER" });
    await queueCreatorEmail(q, { ...c, inv: next }, "REMINDER", creatorFacts({ ...c, inv: next }, next.currentOffer ?? next.standardFee), `reminder:${inv.id}`, next.version);
    return "queued";
  });
}

/**
 * OUTREACH_TIMEOUT job (two hours after upload by default): account for every invitation.
 * No reply -> NO_RESPONSE. Replied but never clearly accepted -> DECLINED. Undeliverable -> ESCALATED.
 * Never confirms anything just to meet the deadline.
 */
export async function resolveTimeout(db: Db, invitationId: string): Promise<string> {
  return db.tx(async (q) => {
    const now = await clockNow(q);
    const c = await loadContext(q, invitationId, true);
    const inv = c.inv;
    if (!ACTIVE_OUTREACH.has(inv.status)) {
      await maybeSendSummary(q, inv.uploadId, now);
      return `already accounted: ${inv.status}`;
    }
    // The creator did reply; the manager has not approved the decision yet. Never close it as
    // "no response" while that decision is waiting.
    if ((await q.query("select 1 from pending_decisions where invitation_id = $1 and status = 'PENDING' limit 1", [inv.id])).rows.length) {
      return "held: a decision on the creator's reply is awaiting manager approval";
    }
    await cancelInvitationJobs(q, inv.id, ["SEND_OUTREACH", "OUTREACH_REMINDER"], "Outreach deadline reached");
    await cancelPendingCreatorEmails(q, inv.id, ["INITIAL_OUTREACH", "REMINDER"], "Outreach deadline reached");
    let result: string;
    const neverDelivered = ["PENDING", "OUTREACH_QUEUED", "OUTREACH_SENT"].includes(inv.status) || ["FAILED", "BOUNCED", "BLOCKED"].includes(inv.deliveryState);
    if (inv.substantiveReplyCount === 0 && neverDelivered) {
      await escalateTechnical(q, c, inv.technicalError ?? `Outreach could not be confirmed as delivered (delivery state ${inv.deliveryState}).`, `timeout:${inv.id}`);
      result = "ESCALATED (technical)";
    } else if (inv.substantiveReplyCount === 0) {
      await updateInvitation(q, inv, { status: "NO_RESPONSE", statusReason: "NO_REPLY_AFTER_REMINDER" }, { actorType: "SCHEDULER", reason: "No reply by the outreach deadline" });
      result = "NO_RESPONSE";
    } else {
      await updateInvitation(q, inv, { status: "DECLINED", statusReason: "NO_CLEAR_ACCEPTANCE" }, { actorType: "SCHEDULER", reason: "Creator replied but never clearly accepted a specific fee by the deadline" });
      result = "DECLINED";
    }
    await maybeSendSummary(q, inv.uploadId, now);
    return result;
  });
}

/** Mark an invitation ESCALATED because a technical failure prevents a reliable outcome. */
export async function escalateTechnical(q: Queryable, c: InvitationContext, why: string, key: string): Promise<void> {
  if (!ACTIVE_OUTREACH.has(c.inv.status)) return;
  const next = await updateInvitation(q, c.inv, { status: "ESCALATED", statusReason: "TECHNICAL_FAILURE", technicalError: why.slice(0, 500) }, { actorType: "SYSTEM", reason: why });
  await cancelInvitationJobs(q, c.inv.id, ["SEND_OUTREACH", "OUTREACH_REMINDER"], "Technical escalation");
  await createEscalation(q, { ...c, inv: next }, {
    type: "TECHNICAL_FAILURE", requestedTerms: [], requestedFee: null, feeExceedsMax: false,
    reason: `Technical failure: ${why}`.slice(0, 600),
    decisionRequired: "Check the creator's email address / the integration status. The invitation was not confirmed or declined automatically.",
  }, "(no creator message)", key);
}
