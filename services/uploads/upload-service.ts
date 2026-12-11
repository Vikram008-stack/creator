import "server-only";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Db, Queryable } from "@/lib/db/types";
import { audit } from "@/lib/audit";
import { addMinutes, now as clockNow, todayIST } from "@/lib/clock";
import { env } from "@/lib/env";
import { opaqueToken, sha256Hex } from "@/lib/ids";
import { toDecimal, toDecimalOrNull, type Paise } from "@/lib/money";
import { getSettings } from "@/lib/settings";
import { validateWorkbookFile, type ParsedCreator, type ParsedInvitation, type ValidationError, type ValidationResult } from "@/lib/validation/validate";
import { renderValidationEmail } from "@/lib/email/templates";
import { enqueueEmail } from "@/lib/jobs/enqueue";
import { scheduleJob } from "@/lib/jobs/schedule";
import { planDeliverables } from "@/lib/gemini";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { allowSharedCreatorEmails } from "@/lib/settings";
import { dashboardUrl } from "../common";
import { getInvitation, updateInvitation } from "@/lib/repo";

export interface UploadInput {
  fileName: string;
  data: Uint8Array;
  uploadedBy: string; // authenticated manager email
}

export interface UploadOutcome {
  uploadId: string;
  status: "INVALID" | "DUPLICATE" | "LAUNCHED";
  errors: ValidationError[];
  warnings: ValidationError[];
  creators: number;
  invitations: number;
  campaigns: string[];
}

async function storeFile(uploadId: string, fileName: string, data: Uint8Array): Promise<string> {
  const safe = fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80);
  const admin = getSupabaseAdmin();
  if (admin) {
    const p = `${uploadId}/${safe}`;
    const { error } = await admin.storage.from("workbooks").upload(p, data, { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", upsert: false });
    if (error) throw new Error(`Storage upload failed: ${error.message}`);
    return `supabase://workbooks/${p}`;
  }
  const base = process.env.VERCEL ? path.join(os.tmpdir(), "glowleaf-uploads") : path.join(process.cwd(), ".data", "uploads");
  await fs.mkdir(base, { recursive: true });
  const p = path.join(base, `${uploadId}-${safe}`);
  await fs.writeFile(p, data);
  return `local://${path.relative(process.cwd(), p)}`;
}

async function validationContext(q: Queryable, today: string) {
  const creators = (await q.query("select external_creator_id, lower(email) as email, do_not_contact from creators")).rows;
  const invites = (await q.query("select external_invite_id from invitations")).rows;
  const suppressed = (await q.query("select email from suppression_list")).rows;
  return {
    today,
    allowSharedEmails: await allowSharedCreatorEmails(q),
    existingCreatorsById: new Map(creators.map((c) => [c.external_creator_id as string, { email: c.email as string, doNotContact: !!c.do_not_contact }])),
    existingCreatorsByEmail: new Map(creators.map((c) => [c.email as string, c.external_creator_id as string])),
    existingInviteIds: new Set(invites.map((i) => i.external_invite_id as string)),
    suppressedEmails: new Set(suppressed.map((s) => (s.email as string).toLowerCase())),
  };
}

/**
 * Upload → validate everything → (only if fully valid) create campaign + invitations with fee
 * snapshots and schedule outreach, reminder and the two-hour resolution deadline.
 * Invalid or duplicate files send ONE consolidated email to the authenticated uploader and
 * nothing to creators.
 */
export async function handleUpload(db: Db, input: UploadInput): Promise<UploadOutcome> {
  const fileHash = sha256Hex(input.data);
  const mode = env().APP_MODE;
  const created = await db.query<{ id: string; uploaded_at: Date }>(
    "insert into uploads (uploaded_by, notify_email, file_name, file_hash, file_size, mode, status) values ($1,$1,$2,$3,$4,$5,'VALIDATING') returning id, uploaded_at",
    [input.uploadedBy.toLowerCase(), input.fileName.slice(0, 200), fileHash, input.data.byteLength, mode],
  );
  const uploadId = created.rows[0].id;
  await audit(db, { uploadId, actorType: "MANAGER", actor: input.uploadedBy, action: "UPLOAD_RECEIVED", newValue: { file: input.fileName, bytes: input.data.byteLength } });

  let storagePath: string | null = null;
  const storageErrors: ValidationError[] = [];
  try {
    storagePath = await storeFile(uploadId, input.fileName, input.data);
  } catch (e) {
    storageErrors.push({ sheet: null, row: null, field: null, error_code: "FILE_ACCESS_ERROR", message: `The file could not be stored for processing: ${(e as Error).message}`, condition: 23 });
  }

  const now = await clockNow(db);
  const ctx = await validationContext(db, todayIST(now));
  const dup = (await db.query("select id from uploads where file_hash = $1 and id <> $2 and status in ('VALID','PROCESSING','LAUNCHED','COMPLETED') limit 1", [fileHash, uploadId])).rows[0];

  let result: ValidationResult;
  if (storageErrors.length) result = { valid: false, errors: storageErrors, warnings: [], creators: [], invitations: [] };
  else {
    try {
      result = await validateWorkbookFile(input.fileName, input.data, ctx);
    } catch (e) {
      result = { valid: false, errors: [{ sheet: null, row: null, field: null, error_code: "FILE_ACCESS_ERROR", message: `The file could not be processed: ${(e as Error).message.slice(0, 200)}`, condition: 23 }], warnings: [], creators: [], invitations: [] };
    }
  }
  if (dup) {
    result = { ...result, valid: false, errors: [{ sheet: null, row: null, field: null, error_code: "DUPLICATE_UPLOAD", message: "This exact file was already uploaded and processed. No invitations were sent again.", condition: 0 }, ...result.errors.filter((e) => e.error_code !== "INVITE_ALREADY_EXISTS")] };
  }
  const preview = { creators: result.creators.slice(0, 200), invitations: result.invitations.slice(0, 200) };

  if (!result.valid) {
    const status = dup ? "DUPLICATE" : "INVALID";
    await db.tx(async (q) => {
      await q.query("update uploads set status = $2, validation_errors = $3, validation_warnings = $4, preview = $5, storage_path = $6, validated_at = $7 where id = $1", [uploadId, status, JSON.stringify(result.errors), JSON.stringify(result.warnings), JSON.stringify(preview), storagePath, now]);
      const mail = renderValidationEmail({ fileName: input.fileName, uploadedAt: now.toISOString(), errors: result.errors, dashboardUrl: dashboardUrl(`/uploads/${uploadId}`), inviteIds: result.inviteIdsSeen });
      // Only the authenticated uploader is told; never an unverified address from the file.
      await enqueueEmail(q, { idempotencyKey: `validation:${uploadId}`, messageType: "VALIDATION_FAILURE", audience: "MANAGER", recipient: input.uploadedBy, subject: mail.subject, bodyText: mail.text, bodyHtml: mail.html, uploadId });
      await audit(q, { uploadId, actorType: "SYSTEM", action: status === "DUPLICATE" ? "UPLOAD_DUPLICATE" : "UPLOAD_INVALID", newValue: { errors: result.errors.length }, reason: result.errors.slice(0, 5).map((e) => e.error_code).join(", ") });
    });
    return { uploadId, status, errors: result.errors, warnings: result.warnings, creators: result.creators.length, invitations: result.invitations.length, campaigns: [] };
  }

  // Deliverable plans are prepared outside the transaction (Gemini only for free-text briefs).
  const plans = new Map<string, Awaited<ReturnType<typeof planDeliverables>>>();
  for (const brief of new Set(result.invitations.map((i) => i.deliverables))) plans.set(brief, await planDeliverables(brief));

  const campaigns = await db.tx(async (q) => launch(q, uploadId, input, result, plans, now, storagePath, preview));
  return { uploadId, status: "LAUNCHED", errors: [], warnings: result.warnings, creators: result.creators.length, invitations: result.invitations.length, campaigns };
}

async function launch(
  q: Queryable,
  uploadId: string,
  input: UploadInput,
  result: ValidationResult,
  plans: Map<string, Awaited<ReturnType<typeof planDeliverables>>>,
  now: Date,
  storagePath: string | null,
  preview: unknown,
): Promise<string[]> {
  const settings = await getSettings(q);
  const deadline = addMinutes(now, settings.resolutionTimeoutMinutes);
  const reminderAt = addMinutes(now, settings.reminderIntervalMinutes);
  const mode = env().APP_MODE;
  await q.query(
    "update uploads set status = 'LAUNCHED', validation_errors = '[]', validation_warnings = $2, preview = $3, storage_path = $4, validated_at = $5, launched_at = $5, outreach_deadline_at = $6, creator_count = $7, invitation_count = $8 where id = $1",
    [uploadId, JSON.stringify(result.warnings), JSON.stringify(preview), storagePath, now, deadline, result.creators.length, result.invitations.length],
  );
  await audit(q, { uploadId, actorType: "SYSTEM", action: "UPLOAD_VALIDATED", newValue: { creators: result.creators.length, invitations: result.invitations.length } });

  // Upsert the roster. do_not_contact is never cleared by a re-upload.
  const creatorIds = new Map<string, { id: string; doNotContact: boolean; email: string }>();
  const used = new Set(result.invitations.map((i) => i.creatorId));
  for (const c of result.creators.filter((c: ParsedCreator) => used.has(c.creatorId))) {
    const r = await q.query<{ id: string; do_not_contact: boolean; email: string }>(
      `insert into creators (external_creator_id, name, email, niche, standard_fee, max_fee) values ($1,$2,$3,$4,$5,$6)
       on conflict (external_creator_id) do update set name = excluded.name, email = excluded.email, niche = excluded.niche,
         standard_fee = excluded.standard_fee, max_fee = excluded.max_fee, updated_at = now()
       returning id, do_not_contact, email`,
      [c.creatorId, c.name, c.email, c.niche, toDecimal(c.standardFee), toDecimal(c.maxFee)],
    );
    const sup = (await q.query("select 1 from suppression_list where email = lower($1)", [c.email])).rows.length > 0;
    creatorIds.set(c.creatorId, { id: r.rows[0].id, doNotContact: r.rows[0].do_not_contact || sup, email: r.rows[0].email });
  }
  const creatorsById = new Map(result.creators.map((c) => [c.creatorId, c]));

  const campaignIds = new Map<string, string>();
  for (const inv of result.invitations) {
    if (campaignIds.has(inv.campaign)) continue;
    const r = await q.query<{ id: string }>(
      "insert into campaigns (upload_id, campaign_name, product_name_optional, manager_email, campaign_budget_optional, mode, started_at, outreach_deadline_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
      [uploadId, inv.campaign, inv.product, inv.managerEmail, toDecimalOrNull(inv.campaignBudget), mode, now, deadline],
    );
    campaignIds.set(inv.campaign, r.rows[0].id);
    await audit(q, { uploadId, campaignId: r.rows[0].id, actorType: "SYSTEM", action: "CAMPAIGN_CREATED", newValue: { name: inv.campaign } });
  }

  for (const inv of result.invitations as ParsedInvitation[]) {
    const cr = creatorIds.get(inv.creatorId)!;
    const snap = creatorsById.get(inv.creatorId)!;
    const campaignId = campaignIds.get(inv.campaign)!;
    const plan = plans.get(inv.deliverables);
    const r = await q.query<{ id: string }>(
      `insert into invitations (external_invite_id, upload_id, campaign_id, creator_id, manager_email, deliverables, post_deadline, standard_fee_snapshot, max_fee_snapshot,
         status, reply_token, reminder_due_at, resolution_due_at, deliverables_plan)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PENDING',$10,$11,$12,$13) returning id`,
      [
        inv.inviteId, uploadId, campaignId, cr.id, inv.managerEmail, inv.deliverables, inv.postDeadline, toDecimal(snap.standardFee as Paise), toDecimal(snap.maxFee as Paise),
        opaqueToken(24), reminderAt, deadline, plan ? JSON.stringify({ items: plan.items, exact: plan.exact, source: plan.source }) : null,
      ],
    );
    const id = r.rows[0].id;
    const created = (await getInvitation(q, id))!;
    // Creation goes through the state machine too: PENDING -> OUTREACH_QUEUED (or DECLINED for opted-out creators).
    await updateInvitation(
      q, created,
      cr.doNotContact ? { status: "DECLINED", statusReason: "OPT_OUT", deliveryState: "SUPPRESSED" } : { status: "OUTREACH_QUEUED" },
      { actorType: "SYSTEM", action: cr.doNotContact ? "OUTREACH_SKIPPED_OPTED_OUT" : "OUTREACH_QUEUED", reason: cr.doNotContact ? "Creator previously opted out; no email will be sent" : `Standard fee ${snap.standardFee / 100} INR snapshotted` },
    );
    if (cr.doNotContact) continue;
    await scheduleJob(q, { type: "SEND_OUTREACH", scheduledAt: now, idempotencyKey: `send-outreach:${id}`, invitationId: id, campaignId, uploadId });
    await scheduleJob(q, { type: "OUTREACH_REMINDER", scheduledAt: reminderAt, idempotencyKey: `reminder:${id}`, invitationId: id, campaignId, uploadId });
    await scheduleJob(q, { type: "OUTREACH_TIMEOUT", scheduledAt: deadline, idempotencyKey: `timeout:${id}`, invitationId: id, campaignId, uploadId });
  }
  // If every invitation was suppressed the summary can go immediately.
  await scheduleJob(q, { type: "SUMMARY_CHECK", scheduledAt: now, idempotencyKey: `summary-check:${uploadId}:launch`, uploadId });
  return [...campaignIds.keys()];
}
