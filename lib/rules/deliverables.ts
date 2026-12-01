import type { DeliverableStatus } from "@/types/domain";

/**
 * Deterministic parsing of a deliverables brief like "1 Reel and 2 Stories".
 * If the brief can't be parsed exactly, a single item that preserves the original text is
 * returned (never invented requirements).
 */
export interface DeliverableItem {
  type: string; // canonical singular lower-case e.g. "reel"
  label: string; // display e.g. "Reel"
  quantity: number;
}

const WORD_NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const CANON: Array<[RegExp, string, string]> = [
  [/^(instagram |ig )?reels?$/, "reel", "Reel"],
  [/^(instagram |ig )?stor(y|ies)$/, "story", "Story"],
  [/^(static |feed |instagram |ig )?posts?$/, "post", "Post"],
  [/^carousels?( posts?)?$/, "carousel", "Carousel"],
  [/^(youtube )?shorts?$/, "short", "Short"],
  [/^(youtube )?videos?$/, "video", "Video"],
  [/^tweets?$/, "tweet", "Tweet"],
  [/^(blog )?articles?$/, "article", "Article"],
];

export function canonicalType(raw: string): { type: string; label: string } | null {
  const t = raw.trim().toLowerCase().replace(/\s+/g, " ");
  for (const [re, type, label] of CANON) if (re.test(t)) return { type, label };
  return null;
}

export function parseDeliverables(brief: string): { items: DeliverableItem[]; exact: boolean } {
  const parts = brief
    .split(/\s*(?:,|\band\b|&|\+|;)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const items = new Map<string, DeliverableItem>();
  for (const part of parts) {
    const m = part.match(/^(\d{1,2}|[a-z]+)\s*(?:x\s*)?(.+)$/i);
    if (!m) return fallback(brief);
    const qtyWord = m[1].toLowerCase();
    const qty = /^\d+$/.test(qtyWord) ? Number(qtyWord) : WORD_NUMBERS[qtyWord];
    const canon = canonicalType(m[2]);
    if (!qty || qty < 1 || !canon) return fallback(brief);
    const prev = items.get(canon.type);
    items.set(canon.type, { ...canon, quantity: (prev?.quantity ?? 0) + qty });
  }
  if (!items.size) return fallback(brief);
  return { items: [...items.values()], exact: true };
}

function fallback(brief: string): { items: DeliverableItem[]; exact: boolean } {
  return { items: [{ type: "brief", label: brief.slice(0, 120), quantity: 1 }], exact: false };
}

export function deliverableStatus(required: number, submitted: number, verified: boolean, overdue: boolean): DeliverableStatus {
  if (verified) return "VERIFIED";
  if (submitted >= required) return "SUBMITTED";
  if (overdue) return "OVERDUE";
  if (submitted > 0) return "PARTIALLY_SUBMITTED";
  return "PENDING";
}

/** Only http(s) links are stored as evidence; they are never fetched server-side (no SSRF surface). */
export function normaliseEvidenceUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim().replace(/[).,;!?]+$/, ""));
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

export function extractUrls(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const u = normaliseEvidenceUrl(m[0]);
    if (u) out.add(u);
  }
  return [...out];
}
