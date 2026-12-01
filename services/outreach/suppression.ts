import type { Queryable } from "@/lib/db/types";
import { audit } from "@/lib/audit";
import { mapInvitation, updateInvitation } from "@/lib/repo";
import { ACTIVE_OUTREACH } from "@/lib/rules/state-machine";
import type { Creator, InvitationStatus } from "@/types/domain";

/**
 * Opt-out: permanently suppress the creator, cancel every queued creator email and job for them
 * across all campaigns, and close their other open invitations as DECLINED (OPT_OUT).
 */
export async function suppressCreator(q: Queryable, creator: Creator, sourceInvitationId: string | null, now: Date): Promise<string[]> {
  await q.query("update creators set do_not_contact = true, opted_out_at = coalesce(opted_out_at, $2), updated_at = now() where id = $1", [creator.id, now]);
  await q.query("insert into suppression_list (email, reason, source_invitation_id) values ($1, 'OPT_OUT', $2) on conflict (email) do nothing", [creator.email.toLowerCase(), sourceInvitationId]);
  const cancelledMail = await q.query("update email_outbox set status = 'CANCELLED', last_error = 'Creator opted out' where audience = 'CREATOR' and lower(recipient) = lower($1) and status = 'PENDING' returning id", [creator.email]);
  const touchedUploads = new Set<string>();
  const others = (await q.query("select * from invitations where creator_id = $1 for update", [creator.id])).rows.map(mapInvitation);
  for (const inv of others) {
    await q.query("update scheduled_jobs set status = 'CANCELLED', last_error = 'Creator opted out', completed_at = now() where invitation_id = $1 and job_type in ('SEND_OUTREACH','OUTREACH_REMINDER') and status = 'PENDING'", [inv.id]);
    if (inv.id !== sourceInvitationId && ACTIVE_OUTREACH.has(inv.status as InvitationStatus)) {
      await updateInvitation(q, inv, { status: "DECLINED", statusReason: "OPT_OUT", deliveryState: "SUPPRESSED" }, { actorType: "SYSTEM", reason: "Creator opted out of all Glowleaf emails" });
      touchedUploads.add(inv.uploadId);
    }
  }
  await audit(q, { invitationId: sourceInvitationId, actorType: "CREATOR", actor: creator.email, action: "CREATOR_OPTED_OUT", newValue: { creator: creator.externalCreatorId, cancelledEmails: cancelledMail.rows.length } });
  return [...touchedUploads];
}

export async function isSuppressed(q: Queryable, email: string): Promise<boolean> {
  const r = await q.query("select 1 from suppression_list where email = lower($1) union all select 1 from creators where lower(email) = lower($1) and do_not_contact", [email]);
  return r.rows.length > 0;
}
