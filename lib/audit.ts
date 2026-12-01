import type { Queryable } from "./db/types";
import type { ActorType } from "@/types/domain";

export interface AuditEntry {
  invitationId?: string | null;
  campaignId?: string | null;
  uploadId?: string | null;
  actorType: ActorType;
  actor?: string | null;
  action: string;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
}

export async function audit(q: Queryable, e: AuditEntry): Promise<void> {
  await q.query(
    `insert into audit_logs (invitation_id, campaign_id, upload_id, actor_type, actor, action, previous_value, new_value, reason)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      e.invitationId ?? null,
      e.campaignId ?? null,
      e.uploadId ?? null,
      e.actorType,
      e.actor ?? null,
      e.action,
      e.previousValue === undefined ? null : JSON.stringify(e.previousValue),
      e.newValue === undefined ? null : JSON.stringify(e.newValue),
      e.reason ?? null,
    ],
  );
}

/** Structured application log line with secrets redacted. */
export function logEvent(level: "info" | "warn" | "error", event: string, data: Record<string, unknown> = {}): void {
  const redacted = JSON.parse(
    JSON.stringify(data, (k, v) => (/key|secret|token|password|authorization/i.test(k) ? "[redacted]" : v)),
  );
  const line = JSON.stringify({ level, event, at: new Date().toISOString(), ...redacted });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
