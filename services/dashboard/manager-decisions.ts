import "server-only";
import type { Db } from "@/lib/db/types";
import type { Scope } from "@/lib/auth/session";

export interface ManagerDecisionRow {
  id: string;
  escalationId: string | null;
  invitationId: string | null;
  inviteId: string;
  creatorName: string;
  campaign: string;
  escalationType: string | null;
  requestedTerms: string[];
  escalationStatus: string | null;
  managerEmail: string | null;
  fromEmail: string;
  via: "EMAIL" | "DASHBOARD";
  replyText: string;
  parsed: string;
  accepted: boolean;
  outcome: string;
  detail: string | null;
  raisedAt: Date | null;
  createdAt: Date;
  minutesToDecide: number | null;
}

/** Every manager answer on an escalation (newest first), scoped to the viewer. */
export async function listManagerDecisions(db: Db, s: Scope, opts: { invitationId?: string } = {}): Promise<ManagerDecisionRow[]> {
  const rows = (
    await db.query(
      `select md.*, i.external_invite_id, c.name as creator_name, cp.campaign_name, e.escalation_type, e.requested_terms, e.status as escalation_status
         from manager_decisions md
         left join invitations i on i.id = md.invitation_id
         left join creators c on c.id = i.creator_id
         left join campaigns cp on cp.id = i.campaign_id
         left join escalations e on e.id = md.escalation_id
        where ($1::boolean or lower(coalesce(md.manager_email, '')) = $2 or lower(md.from_email) = $2)
          and ($3::uuid is null or md.invitation_id = $3::uuid)
        order by md.created_at desc
        limit 500`,
      [s.admin, s.email.toLowerCase(), opts.invitationId ?? null],
    )
  ).rows;
  return rows.map((r) => {
    const raised = (r.escalation_raised_at as Date) ?? null;
    const created = r.created_at as Date;
    return {
      id: r.id as string,
      escalationId: (r.escalation_id as string) ?? null,
      invitationId: (r.invitation_id as string) ?? null,
      inviteId: (r.external_invite_id as string) ?? "-",
      creatorName: (r.creator_name as string) ?? "-",
      campaign: (r.campaign_name as string) ?? "-",
      escalationType: (r.escalation_type as string) ?? null,
      requestedTerms: (r.requested_terms as string[]) ?? [],
      escalationStatus: (r.escalation_status as string) ?? null,
      managerEmail: (r.manager_email as string) ?? null,
      fromEmail: r.from_email as string,
      via: r.via as "EMAIL" | "DASHBOARD",
      replyText: (r.reply_text as string) ?? "",
      parsed: r.parsed as string,
      accepted: r.accepted === true,
      outcome: r.outcome as string,
      detail: (r.detail as string) ?? null,
      raisedAt: raised,
      createdAt: created,
      minutesToDecide: raised ? Math.max(0, Math.round((created.getTime() - new Date(raised).getTime()) / 60000)) : null,
    };
  });
}

/** Plain-language label for what the manager answered. */
export function decisionLabel(parsed: string): string {
  switch (parsed) {
    case "YES": return "YES (approve as asked)";
    case "NO": return "NO (reject)";
    case "APPROVE_TERMS": return "Approve terms (own wording)";
    case "REJECT_TERMS": return "Reject terms";
    case "REQUEST_CLARIFICATION": return "Ask creator to clarify";
    case "UNAUTHORISED_SENDER": return "Wrong sender";
    default: return "Not understood";
  }
}

export const decisionTone = (r: Pick<ManagerDecisionRow, "accepted" | "parsed" | "outcome">) =>
  !r.accepted ? "status-declined" : /REJECT/.test(r.outcome) || r.parsed === "NO" || r.parsed === "REJECT_TERMS" ? "status-negotiating" : /CLARIF/.test(r.outcome) ? "status-escalated" : "status-confirmed";
