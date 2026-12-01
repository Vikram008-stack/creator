import type { InvitationStatus } from "@/types/domain";

export function fmtDateTime(d: Date | string | null | undefined): string {
  if (!d) return "-";
  const x = typeof d === "string" ? new Date(d) : d;
  return x.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return "-";
  const x = typeof d === "string" ? new Date(d.length === 10 ? `${d}T00:00:00+05:30` : d) : d;
  return x.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

export function relTime(d: Date | string | null | undefined, now = new Date()): string {
  if (!d) return "-";
  const x = typeof d === "string" ? new Date(d) : d;
  const m = Math.round((x.getTime() - now.getTime()) / 60000);
  const abs = Math.abs(m);
  const unit = abs < 60 ? `${abs} min` : abs < 60 * 48 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1440)} d`;
  return m >= 0 ? `in ${unit}` : `${unit} ago`;
}

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";

const TONES = ["peach", "lavender", "mint", "pink", "sand", "blue"];
export function avatarTone(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

export const STATUS_LABEL: Record<InvitationStatus, string> = {
  PENDING: "Pending",
  OUTREACH_QUEUED: "Outreach queued",
  OUTREACH_SENT: "Outreach sent",
  AWAITING_REPLY: "Awaiting reply",
  NEGOTIATING: "Negotiating",
  AWAITING_CLARIFICATION: "Clarifying",
  REMINDER_SENT: "Reminder sent",
  CONFIRMED: "Confirmed",
  DECLINED: "Declined",
  NO_RESPONSE: "No response",
  ESCALATED: "Escalated",
};

export function statusClass(s: string): string {
  switch (s) {
    case "CONFIRMED":
      return "status-confirmed";
    case "NEGOTIATING":
    case "AWAITING_CLARIFICATION":
      return "status-negotiating";
    case "ESCALATED":
      return "status-escalated";
    case "DECLINED":
      return "status-declined";
    case "NO_RESPONSE":
      return "status-no-response";
    default:
      return "status-awaiting-reply";
  }
}

export function humanize(code: string | null | undefined): string {
  if (!code) return "";
  return code.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}
