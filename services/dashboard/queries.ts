import "server-only";
import type { Db, Row } from "@/lib/db/types";
import { env } from "@/lib/env";
import { toPaise, toPaiseOrNull, type Paise } from "@/lib/money";
import { summariseBudget, type BudgetSummary } from "@/lib/rules/budget";
import type { Scope } from "@/lib/auth/session";
import type { InvitationStatus } from "@/types/domain";

/**
 * Read models for the dashboard. Every query is scoped: managers see invitations that report to
 * them or that they uploaded; admins see everything. Test and live data are kept apart by mode.
 */
const VIS = `($2::boolean or lower(i.manager_email) = $1 or exists (select 1 from uploads vu where vu.id = i.upload_id and vu.uploaded_by = $1))
  and exists (select 1 from campaigns vc where vc.id = i.campaign_id and vc.mode = $3)`;
const p = (s: Scope) => [s.email, s.admin, env().APP_MODE];

export interface InvitationRow {
  id: string;
  inviteId: string;
  creatorId: string;
  creatorExternalId: string;
  creatorName: string;
  creatorEmail: string;
  niche: string;
  campaignId: string;
  campaign: string;
  status: InvitationStatus;
  statusReason: string | null;
  standardFee: Paise;
  maxFee: Paise;
  currentOffer: Paise | null;
  requestedFee: Paise | null;
  confirmedFee: Paise | null;
  reminderCount: number;
  counterofferCount: number;
  clarificationCount: number;
  deliverables: string;
  postDeadline: string;
  resolutionDueAt: Date | null;
  lastActivity: Date | null;
  deliveryState: string;
  doNotContact: boolean;
}

const INV_SELECT = `select i.*, c.name as creator_name, c.email as creator_email, c.niche, c.external_creator_id, c.do_not_contact, cp.campaign_name,
  greatest(i.last_inbound_at, i.last_outbound_at, i.updated_at) as last_activity
  from invitations i join creators c on c.id = i.creator_id join campaigns cp on cp.id = i.campaign_id`;

function mapRow(r: Row): InvitationRow {
  return {
    id: r.id as string, inviteId: r.external_invite_id as string, creatorId: r.creator_id as string, creatorExternalId: r.external_creator_id as string,
    creatorName: r.creator_name as string, creatorEmail: r.creator_email as string, niche: r.niche as string, campaignId: r.campaign_id as string, campaign: r.campaign_name as string,
    status: r.status as InvitationStatus, statusReason: (r.status_reason as string) ?? null,
    standardFee: toPaise(r.standard_fee_snapshot as string), maxFee: toPaise(r.max_fee_snapshot as string), currentOffer: toPaiseOrNull(r.current_offer as string | null),
    requestedFee: toPaiseOrNull(r.requested_fee as string | null), confirmedFee: toPaiseOrNull(r.confirmed_fee as string | null),
    reminderCount: Number(r.reminder_count), counterofferCount: Number(r.counteroffer_count), clarificationCount: Number(r.clarification_count),
    deliverables: r.deliverables as string, postDeadline: typeof r.post_deadline === "string" ? r.post_deadline : (r.post_deadline as Date).toISOString().slice(0, 10),
    resolutionDueAt: (r.resolution_due_at as Date) ?? null, lastActivity: (r.last_activity as Date) ?? null, deliveryState: r.delivery_state as string, doNotContact: !!r.do_not_contact,
  };
}

export async function listInvitations(db: Db, s: Scope, f: { campaignId?: string; status?: string; q?: string; uploadId?: string; creatorId?: string } = {}): Promise<InvitationRow[]> {
  const params: unknown[] = p(s);
  const where = [VIS];
  if (f.campaignId) { params.push(f.campaignId); where.push(`i.campaign_id = $${params.length}`); }
  if (f.uploadId) { params.push(f.uploadId); where.push(`i.upload_id = $${params.length}`); }
  if (f.creatorId) { params.push(f.creatorId); where.push(`i.creator_id = $${params.length}`); }
  if (f.status) { params.push(f.status); where.push(`i.status = $${params.length}`); }
  if (f.q) { params.push(`%${f.q.toLowerCase()}%`); where.push(`(lower(i.external_invite_id) like $${params.length} or lower(c.name) like $${params.length} or lower(cp.campaign_name) like $${params.length} or lower(c.email) like $${params.length})`); }
  const r = await db.query(`${INV_SELECT} where ${where.join(" and ")} order by i.created_at desc, i.external_invite_id limit 500`, params);
  return r.rows.map(mapRow);
}

export async function budgetFor(rows: InvitationRow[], cap: Paise | null = null): Promise<BudgetSummary> {
  return summariseBudget(rows.map((r) => ({ status: r.status, standardFee: r.standardFee, maxFee: r.maxFee, currentOffer: r.currentOffer, confirmedFee: r.confirmedFee })), cap);
}

export const LANES = [
  { key: "outreach", title: "Outreach", tone: "tone-violet", description: "Invited and waiting for a first reply.", statuses: ["PENDING", "OUTREACH_QUEUED", "OUTREACH_SENT", "AWAITING_REPLY", "REMINDER_SENT"] },
  { key: "negotiating", title: "Negotiating", tone: "tone-rose", description: "Finding the fee within approved limits.", statuses: ["NEGOTIATING", "AWAITING_CLARIFICATION"] },
  { key: "decision", title: "Needs a decision", tone: "tone-amber", description: "Terms only the manager can approve.", statuses: ["ESCALATED"] },
  { key: "locked", title: "Deal locked", tone: "tone-emerald", description: "Clear yes. Specific fee. All set.", statuses: ["CONFIRMED"] },
  { key: "closed", title: "Closed", tone: "tone-slate", description: "Declined or no response — accounted for.", statuses: ["DECLINED", "NO_RESPONSE"] },
] as const;

export async function getOverview(db: Db, s: Scope) {
  const invs = await listInvitations(db, s);
  const budget = await budgetFor(invs);
  const count = (st: InvitationStatus[]) => invs.filter((i) => st.includes(i.status)).length;
  const params = p(s);
  const campaigns = (await db.query(`select count(*)::int as n from campaigns cp where cp.status = 'OUTREACH' and cp.mode = $3 and exists (select 1 from invitations i where i.campaign_id = cp.id and ${VIS})`, params)).rows[0].n as number;
  const escalations = (await db.query(
    `select e.*, i.external_invite_id, i.id as invitation_id, c.name as creator_name, cp.campaign_name from escalations e join invitations i on i.id = e.invitation_id
     join creators c on c.id = i.creator_id join campaigns cp on cp.id = i.campaign_id where e.status in ('PENDING','CLARIFICATION_REQUESTED','APPROVED') and ${VIS} order by e.created_at desc`,
    params,
  )).rows;
  const deliverables = (await db.query(`select d.status, d.quantity, d.submitted_quantity from deliverables d join invitations i on i.id = d.invitation_id where ${VIS}`, params)).rows;
  const activity = (await db.query(
    `select a.*, i.external_invite_id from audit_logs a left join invitations i on i.id = a.invitation_id
     where (a.invitation_id is null and ($2::boolean or exists (select 1 from uploads u where u.id = a.upload_id and u.uploaded_by = $1))) or (a.invitation_id is not null and ${VIS})
     order by a.created_at desc limit 8`,
    params,
  )).rows;
  const delivStatus = (st: string) => deliverables.filter((d) => d.status === st).length;
  return {
    invitations: invs,
    kpis: {
      activeCampaigns: campaigns,
      creators: new Set(invs.map((i) => i.creatorId)).size,
      invitations: invs.length,
      confirmed: count(["CONFIRMED"]),
      pendingReplies: count(["OUTREACH_QUEUED", "OUTREACH_SENT", "AWAITING_REPLY", "REMINDER_SENT", "NEGOTIATING", "AWAITING_CLARIFICATION"]),
      escalations: escalations.filter((e) => e.status !== "APPROVED").length,
      outstandingDeliverables: deliverables.filter((d) => ["PENDING", "PARTIALLY_SUBMITTED", "OVERDUE"].includes(d.status as string)).length,
    },
    budget,
    statusCounts: ["CONFIRMED", "NEGOTIATING", "AWAITING_CLARIFICATION", "ESCALATED", "AWAITING_REPLY", "REMINDER_SENT", "OUTREACH_QUEUED", "DECLINED", "NO_RESPONSE"].map((st) => ({ status: st, count: count([st as InvitationStatus]) })).filter((x) => x.count > 0),
    funnel: [
      { stage: "Invited", value: invs.length },
      { stage: "Replied", value: invs.filter((i) => i.status !== "NO_RESPONSE" && !["OUTREACH_QUEUED", "OUTREACH_SENT", "AWAITING_REPLY", "REMINDER_SENT", "PENDING"].includes(i.status)).length },
      { stage: "Negotiated", value: invs.filter((i) => i.counterofferCount > 0 || i.requestedFee !== null || i.status === "CONFIRMED").length },
      { stage: "Confirmed", value: count(["CONFIRMED"]) },
    ],
    deliverableStats: { total: deliverables.length, pending: delivStatus("PENDING"), partial: delivStatus("PARTIALLY_SUBMITTED"), submitted: delivStatus("SUBMITTED"), verified: delivStatus("VERIFIED"), overdue: delivStatus("OVERDUE") },
    escalations,
    activity,
  };
}

export async function listCampaigns(db: Db, s: Scope) {
  const rows = (await db.query(`select cp.* from campaigns cp where cp.mode = $3 and exists (select 1 from invitations i where i.campaign_id = cp.id and ${VIS}) order by cp.created_at desc`, p(s))).rows;
  const invs = await listInvitations(db, s);
  const dels = (await db.query(`select i.campaign_id, d.status from deliverables d join invitations i on i.id = d.invitation_id where ${VIS}`, p(s))).rows;
  return Promise.all(rows.map(async (c) => {
    const ci = invs.filter((i) => i.campaignId === c.id);
    const cd = dels.filter((d) => d.campaign_id === c.id);
    const b = await budgetFor(ci, toPaiseOrNull(c.campaign_budget_optional as string | null));
    return {
      id: c.id as string, name: c.campaign_name as string, product: (c.product_name_optional as string) ?? null, status: c.status as string, uploadId: c.upload_id as string,
      managerEmail: c.manager_email as string, deadline: c.outreach_deadline_at as Date, summarySentAt: (c.summary_sent_at as Date) ?? null, createdAt: c.created_at as Date,
      invitations: ci.length, confirmed: ci.filter((i) => i.status === "CONFIRMED").length, budget: b,
      deliverablesDone: cd.filter((d) => ["SUBMITTED", "VERIFIED"].includes(d.status as string)).length, deliverablesTotal: cd.length,
      counts: Object.fromEntries(LANES.map((l) => [l.key, ci.filter((i) => (l.statuses as readonly string[]).includes(i.status)).length])),
    };
  }));
}

export async function listCreators(db: Db, s: Scope) {
  const rows = (await db.query(
    `select c.*, count(i.id)::int as invitations, count(i.id) filter (where i.status = 'CONFIRMED')::int as confirmed,
       max(i.created_at) as last_invited, coalesce(sum(i.confirmed_fee) filter (where i.status = 'CONFIRMED'), 0) as total_confirmed
     from creators c join invitations i on i.creator_id = c.id where ${VIS} group by c.id order by c.external_creator_id`,
    p(s),
  )).rows;
  return rows.map((c) => ({
    id: c.id as string, externalId: c.external_creator_id as string, name: c.name as string, email: c.email as string, niche: c.niche as string,
    standardFee: toPaise(c.standard_fee as string), maxFee: toPaise(c.max_fee as string), doNotContact: !!c.do_not_contact, optedOutAt: (c.opted_out_at as Date) ?? null,
    invitations: Number(c.invitations), confirmed: Number(c.confirmed), lastInvited: c.last_invited as Date, totalConfirmed: toPaise(String(c.total_confirmed)),
  }));
}

export async function getInvitationDetail(db: Db, s: Scope, id: string) {
  const r = (await db.query(`${INV_SELECT} where i.id = $4 and ${VIS}`, [...p(s), id])).rows[0];
  if (!r) return null;
  const inv = mapRow(r);
  const [emails, negotiations, escalations, jobs, audit, deliverables, evidence, campaign] = await Promise.all([
    db.query("select * from email_messages where invitation_id = $1 order by coalesce(sent_at, received_at, created_at)", [id]),
    db.query("select * from negotiations where invitation_id = $1 order by created_at", [id]),
    db.query("select * from escalations where invitation_id = $1 order by created_at desc", [id]),
    db.query("select * from scheduled_jobs where invitation_id = $1 order by scheduled_at", [id]),
    db.query("select * from audit_logs where invitation_id = $1 order by created_at desc limit 200", [id]),
    db.query("select * from deliverables where invitation_id = $1 order by created_at", [id]),
    db.query("select * from deliverable_evidence where invitation_id = $1 order by created_at", [id]),
    db.query("select * from campaigns where id = $1", [inv.campaignId]),
  ]);
  const outbox = (await db.query("select id, message_type, recipient, subject, status, attempts, last_error, created_at from email_outbox where invitation_id = $1 and status <> 'ACCEPTED' order by created_at", [id])).rows;
  return { inv, raw: r, campaign: campaign.rows[0], emails: emails.rows, negotiations: negotiations.rows, escalations: escalations.rows, jobs: jobs.rows, audit: audit.rows, deliverables: deliverables.rows, evidence: evidence.rows, outbox };
}

export async function listEscalations(db: Db, s: Scope) {
  const rows = (await db.query(
    `select e.*, i.external_invite_id, i.id as invitation_id, i.status as invitation_status, i.standard_fee_snapshot, i.max_fee_snapshot, i.current_offer, i.manager_email,
       c.name as creator_name, c.email as creator_email, cp.campaign_name,
       mo.status as mail_status, mo.sent_at as mail_sent_at, mo.recipient as mail_to, mo.last_error as mail_error
     from escalations e join invitations i on i.id = e.invitation_id join creators c on c.id = i.creator_id join campaigns cp on cp.id = i.campaign_id
     left join lateral (select o.status, o.sent_at, o.recipient, o.last_error from email_outbox o where o.escalation_id = e.id and o.message_type = 'ESCALATION' order by o.created_at desc limit 1) mo on true
     where ${VIS} order by case when e.status in ('PENDING','CLARIFICATION_REQUESTED') then 0 else 1 end, e.created_at desc`,
    p(s),
  )).rows;
  return rows;
}

export async function listDeliverables(db: Db, s: Scope) {
  return (await db.query(
    `select d.*, i.external_invite_id, i.id as invitation_id, i.post_deadline, c.name as creator_name, cp.campaign_name,
       (select array_agg(e.url order by e.created_at) from deliverable_evidence e where e.deliverable_id = d.id) as urls
     from deliverables d join invitations i on i.id = d.invitation_id join creators c on c.id = i.creator_id join campaigns cp on cp.id = i.campaign_id
     where ${VIS} order by case d.status when 'OVERDUE' then 0 when 'PARTIALLY_SUBMITTED' then 1 when 'PENDING' then 2 when 'SUBMITTED' then 3 else 4 end, d.due_date, i.external_invite_id`,
    p(s),
  )).rows;
}

export async function listActivity(db: Db, s: Scope, limit = 200) {
  const params = p(s);
  const audit = (await db.query(
    `select a.*, i.external_invite_id from audit_logs a left join invitations i on i.id = a.invitation_id
     where (a.invitation_id is null and ($2::boolean or a.upload_id is null or exists (select 1 from uploads u where u.id = a.upload_id and u.uploaded_by = $1))) or (a.invitation_id is not null and ${VIS})
     order by a.created_at desc limit ${Math.min(limit, 500)}`,
    params,
  )).rows;
  const quarantined = s.admin ? (await db.query("select * from email_messages where processing_status in ('QUARANTINED','LATE','FAILED') order by created_at desc limit 50")).rows : [];
  const failedJobs = s.admin ? (await db.query("select j.*, i.external_invite_id from scheduled_jobs j left join invitations i on i.id = j.invitation_id where j.status = 'FAILED' order by j.created_at desc limit 50")).rows : [];
  const failedEmails = s.admin ? (await db.query("select * from email_outbox where status in ('FAILED','BLOCKED') order by created_at desc limit 50")).rows : [];
  return { audit, quarantined, failedJobs, failedEmails };
}

export async function listUploads(db: Db, s: Scope) {
  return (await db.query("select * from uploads where ($2::boolean or uploaded_by = $1) and mode = $3 order by uploaded_at desc limit 50", p(s))).rows;
}

export async function getUpload(db: Db, s: Scope, id: string) {
  const u = (await db.query("select * from uploads where id = $4 and ($2::boolean or uploaded_by = $1 or exists (select 1 from invitations i where i.upload_id = uploads.id and lower(i.manager_email) = $1)) and mode = $3", [...p(s), id])).rows[0];
  if (!u) return null;
  const summaries = (await db.query("select * from campaign_summaries where upload_id = $1 and ($3::boolean or manager_email = $2)", [id, s.email, s.admin])).rows;
  return { upload: u, summaries };
}

export async function getCreatorDetail(db: Db, s: Scope, id: string) {
  const c = (await db.query("select * from creators where id = $1", [id])).rows[0];
  if (!c) return null;
  const invs = await listInvitations(db, s, { creatorId: id });
  if (!invs.length && !s.admin) return null;
  return { creator: c, invitations: invs };
}
