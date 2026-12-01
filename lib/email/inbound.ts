import sanitizeHtml from "sanitize-html";

/** Normalised inbound email (from Resend receiving API or the test simulator). */
export interface InboundEmail {
  providerEmailId: string;
  from: string; // raw From header
  to: string[];
  cc: string[];
  receivedFor: string[];
  subject: string;
  text: string | null;
  html: string | null;
  headers: Record<string, string>;
  messageId: string | null;
  receivedAt: Date;
}

export function parseAddress(raw: string): string {
  const m = raw.match(/<([^>]+)>/);
  return (m ? m[1] : raw).trim().toLowerCase();
}

export function header(h: Record<string, string>, name: string): string | null {
  const key = Object.keys(h).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? h[key] : null;
}

/** Tokens from addresses like reply+<token>@domain (invitation) or reply+m_<token>@domain (manager). */
export type RoutingKind = "creator" | "manager" | "approval";

export function extractRoutingTokens(addresses: string[], domain: string): Array<{ kind: RoutingKind; token: string }> {
  const out: Array<{ kind: RoutingKind; token: string }> = [];
  for (const a of addresses) {
    const addr = parseAddress(a);
    const [local, dom] = addr.split("@");
    if (!dom || dom !== domain.toLowerCase()) continue;
    // reply+<token> (Resend) or <gmail-user>+<token> (Gmail plus-addressing)
    // +<token> = creator, +m_<token> = escalation (manager), +a_<token> = approval request (manager)
    const m = local.match(/^[a-z0-9._-]+\+(m_|a_)?([a-z0-9]{16,64})$/);
    if (m) out.push({ kind: m[1] === "m_" ? "manager" : m[1] === "a_" ? "approval" : "creator", token: m[2] });
  }
  return out;
}

export function inviteIdFromSubject(subject: string): string | null {
  const m = subject.match(/\[([A-Za-z0-9][A-Za-z0-9_\-./]{0,49})\]/);
  return m ? m[1] : null;
}

export function messageIdsFromHeaders(h: Record<string, string>): string[] {
  const vals = [header(h, "in-reply-to"), header(h, "references")].filter(Boolean).join(" ");
  return [...vals.matchAll(/<[^>]+>/g)].map((m) => m[0]);
}

/** Out-of-office, auto-responders, bounces and delivery notifications. */
export function isAutoReply(e: InboundEmail): boolean {
  const auto = header(e.headers, "auto-submitted");
  if (auto && auto.toLowerCase() !== "no") return true;
  if (header(e.headers, "x-autoreply") || header(e.headers, "x-autorespond")) return true;
  const prec = header(e.headers, "precedence");
  if (prec && /auto_reply|bulk|junk/i.test(prec)) return true;
  const from = parseAddress(e.from);
  if (/^(mailer-daemon|postmaster|no-?reply)@/i.test(from)) return true;
  if (/^(auto(matic)? ?reply|out of (the )?office|autoreply|undeliverable|delivery status notification|returned mail)/i.test(e.subject.replace(/^(re|fw|fwd):\s*/i, ""))) return true;
  return false;
}

/** Keep only the newest reply: drop quoted history and signatures. */
export function latestReply(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;
    if (/^On .{4,200}wrote:\s*$/i.test(line.trim())) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)\s*-{2,}/i.test(line.trim())) break;
    if (/^From:\s.+/i.test(line.trim()) && out.length > 0) break;
    if (/^(--|__)\s*$/.test(line)) break; // signature delimiter
    if (/^Sent from my (iPhone|Android|phone)/i.test(line.trim())) break;
    out.push(line);
  }
  const t = out.join("\n").trim();
  return t || text.trim();
}

export function htmlToText(html: string): string {
  return sanitizeHtml(html.replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, "\n"), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ["p", "br", "div", "span", "b", "strong", "i", "em", "u", "ul", "ol", "li", "blockquote", "a", "table", "tr", "td", "th", "tbody", "thead"],
    allowedAttributes: { a: ["href"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer nofollow", target: "_blank" }) },
  }).slice(0, 100_000);
}

export function bodyText(e: InboundEmail): string {
  if (e.text && e.text.trim()) return e.text.slice(0, 50_000);
  if (e.html) return htmlToText(e.html).slice(0, 50_000);
  return "";
}
