import type { Queryable } from "./db/types";
import { env } from "./env";

export interface AppSettings {
  reminderIntervalMinutes: number;
  resolutionTimeoutMinutes: number;
  testMode: boolean;
  clockOffsetMinutes: number;
  /** Hold every creator-reply decision until the manager approves it (no creator email before that). */
  approvalRequired: boolean;
  updatedAt: Date;
}

export async function getSettings(q: Queryable): Promise<AppSettings> {
  const r = await q.query<Record<string, unknown>>("select * from app_settings where id = 1");
  const row = r.rows[0];
  if (!row) throw new Error("app_settings row missing");
  return {
    reminderIntervalMinutes: Number(row.reminder_interval_minutes),
    resolutionTimeoutMinutes: Number(row.resolution_timeout_minutes),
    testMode: env().APP_MODE === "test",
    clockOffsetMinutes: Number(row.clock_offset_minutes),
    approvalRequired: row.approval_required === true,
    updatedAt: row.updated_at as Date,
  };
}

export async function updateTiming(q: Queryable, reminder: number, resolution: number): Promise<void> {
  if (!Number.isInteger(reminder) || !Number.isInteger(resolution) || reminder <= 0 || resolution <= 0) throw new Error("Timing values must be positive whole minutes");
  if (reminder >= resolution) throw new Error("The reminder must be sent before the resolution deadline");
  await q.query("update app_settings set reminder_interval_minutes = $1, resolution_timeout_minutes = $2, updated_at = now() where id = 1", [reminder, resolution]);
}

export async function approvalRequired(q: Queryable): Promise<boolean> {
  const r = await q.query<{ approval_required: boolean }>("select approval_required from app_settings where id = 1");
  return r.rows[0]?.approval_required === true;
}

export async function setApprovalRequired(q: Queryable, on: boolean): Promise<void> {
  await q.query("update app_settings set approval_required = $1, updated_at = now() where id = 1", [on]);
}

/** Settings → "Allow the same email for several creators" (testing with one inbox). Off by default. */
export async function allowSharedCreatorEmails(q: Queryable): Promise<boolean> {
  const r = await q.query<{ allow_shared_creator_emails: boolean }>("select allow_shared_creator_emails from app_settings where id = 1");
  return r.rows[0]?.allow_shared_creator_emails === true;
}

export async function setAllowSharedCreatorEmails(q: Queryable, on: boolean): Promise<void> {
  await q.query("update app_settings set allow_shared_creator_emails = $1, updated_at = now() where id = 1", [on]);
}
