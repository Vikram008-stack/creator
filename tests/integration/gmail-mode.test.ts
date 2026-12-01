/**
 * LIVE Gmail (OAuth) mode end to end, with Google's HTTP APIs mocked:
 * upload → outreach sent through Gmail as GMAIL_ADDRESS with a +token Reply-To → creator reply
 * lands in the inbox → poller ingests it → rules decide → reply goes out through Gmail.
 * Unrelated inbox mail must be skipped and never stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db/types";
import { runAll } from "@/lib/jobs/runner";
import { pollGmailInbox } from "@/lib/google/poll";
import { saveTokens, buildMime, toInboundEmail } from "@/lib/google/gmail";
import { seal, unseal, makeState, readState } from "@/lib/google/oauth";
import { extractRoutingTokens } from "@/lib/email/inbound";
import { simulateCreatorReply } from "@/services/simulation/simulation-service";
import { setApprovalRequired } from "@/lib/settings";
import { sendApprovalDigest } from "@/services/approvals/approval-service";
import { creator, fresh, invitation, launch, MANAGER } from "../support/harness";

const SENDER = "glowleaf.sender@gmail.com";
const ENV = { APP_MODE: "live", EMAIL_PROVIDER: "gmail", GOOGLE_CLIENT_ID: "cid.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "secret", GMAIL_ADDRESS: SENDER, EMAIL_ALLOWLIST: "*", SESSION_SECRET: "test-session-secret-at-least-32-chars!!" };
const saved: Record<string, string | undefined> = {};

interface Sent { raw: string; to: string; subject: string; replyTo: string | null; inReplyTo: string | null; id: string }
let sent: Sent[] = [];
let inbox: Array<{ id: string; headers: Record<string, string>; text: string; internalDate: number }> = [];
let refreshes = 0;

const header = (mime: string, name: string) => mime.match(new RegExp(`^${name}: (.*)$`, "mi"))?.[1] ?? null;
const decodeSubject = (s: string | null) => (s && s.startsWith("=?UTF-8?B?") ? Buffer.from(s.slice(10, -2), "base64").toString("utf8") : s ?? "");

function mockGoogle() {
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      refreshes += 1;
      return json({ access_token: `at-${refreshes}`, expires_in: 3600, scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly" });
    }
    if (url.endsWith("/messages/send")) {
      const raw = Buffer.from(JSON.parse(String(init?.body)).raw, "base64url").toString("utf8");
      const id = `s${sent.length + 1}`;
      sent.push({ raw, id, to: header(raw, "To")!, subject: decodeSubject(header(raw, "Subject")), replyTo: header(raw, "Reply-To"), inReplyTo: header(raw, "In-Reply-To") });
      return json({ id, threadId: `t${id}` });
    }
    const meta = url.match(/\/messages\/(s\d+)\?format=metadata/);
    if (meta) return json({ id: meta[1], payload: { headers: [{ name: "Message-ID", value: `<${meta[1]}@mail.gmail.com>` }] } });
    if (url.includes("/messages?")) return json({ messages: [...inbox].reverse().map((m) => ({ id: m.id })) }); // newest first, like Gmail
    const full = url.match(/\/messages\/(in\d+)\?format=full/);
    if (full) {
      const m = inbox.find((x) => x.id === full[1])!;
      return json({ id: m.id, internalDate: String(m.internalDate), payload: { mimeType: "multipart/alternative", headers: Object.entries(m.headers).map(([name, value]) => ({ name, value })), parts: [{ mimeType: "text/plain", body: { data: Buffer.from(m.text).toString("base64url") } }] } });
    }
    return json({ error: { message: `unmocked ${url}` } }, 404);
  });
}

let db: Db;
beforeEach(async () => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  sent = [];
  inbox = [];
  refreshes = 0;
  mockGoogle();
  db = await fresh();
  await saveTokens(db, SENDER, { refresh_token: "rt-1", access_token: "at-0", expires_in: 0, scope: "gmail" }, SENDER); // expired → forces a refresh
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("Gmail OAuth mode (live, Google mocked)", () => {
  it("sends outreach from Gmail, reads the creator's reply from the inbox and answers in-thread", async () => {
    const C = creator("C001", 10000, 14000, { email: "real.creator@example.com" });
    await launch(db, [C], [invitation("INV-001", "C001")]);
    expect(sent).toHaveLength(1);
    const out = sent[0];
    expect(out.to).toBe("real.creator@example.com");
    expect(header(out.raw, "From")).toBe(`Glowleaf Creator Partnerships <${SENDER}>`);
    expect(out.subject).toBe("[INV-001] Glowleaf Creator Collaboration");
    expect(out.replyTo).toMatch(/^glowleaf\.sender\+[a-z2-9]{24}@gmail\.com$/);
    expect(refreshes).toBeGreaterThanOrEqual(1); // expired access token was refreshed
    const inv = (await db.query("select status, delivery_state from invitations")).rows[0];
    expect(inv).toMatchObject({ status: "AWAITING_REPLY", delivery_state: "ACCEPTED" });
    expect((await db.query("select internet_message_id from email_messages where direction = 'OUTBOUND'")).rows[0].internet_message_id).toBe("<s1@mail.gmail.com>");

    // Creator replies; an unrelated personal email also arrives.
    inbox.push({ id: "in1", internalDate: Date.now(), text: "Your OTP is 123456", headers: { From: "Bank <alerts@bank.example>", To: SENDER, Subject: "OTP", "Message-ID": "<otp@bank>" } });
    inbox.push({ id: "in2", internalDate: Date.now() + 1000, text: "Yes, that works for me!\n\nOn Mon, Glowleaf wrote:\n> old", headers: { From: "Real Creator <real.creator@example.com>", To: out.replyTo!, "Delivered-To": out.replyTo!, Subject: "Re: [INV-001] Glowleaf Creator Collaboration", "Message-ID": "<reply1@example.com>", "In-Reply-To": "<s1@mail.gmail.com>" } });
    const r = await pollGmailInbox(db, { force: true });
    expect(r).toMatchObject({ checked: 2, processed: 1, skipped: 1 });
    await runAll(db);

    expect((await db.query("select status, confirmed_fee from invitations")).rows[0]).toMatchObject({ status: "CONFIRMED", confirmed_fee: "10000.00" });
    const confirmation = sent.find((s) => s.subject === "[INV-001] Collaboration confirmed")!;
    expect(confirmation.to).toBe("real.creator@example.com");
    expect(confirmation.inReplyTo).toBe("<reply1@example.com>");
    // The bank email was never stored.
    const stored = (await db.query("select count(*)::int as n from email_messages where body_text like '%OTP%'")).rows[0].n;
    expect(Number(stored)).toBe(0);
    expect((await db.query("select relevant from gmail_seen where gmail_id = 'in1'")).rows[0].relevant).toBe(false);

    // Polling again does not reprocess anything.
    const again = await pollGmailInbox(db, { force: true });
    expect(again).toMatchObject({ checked: 0, processed: 0 });
  });

  it("a bounce ('Address not found') marks the invitation BOUNCED and is not stored as a reply", async () => {
    const C = creator("C001", 10000, 14000, { email: "nobody@creators.example" });
    await launch(db, [C], [invitation("INV-001", "C001")]);
    inbox.push({ id: "in1", internalDate: Date.now(), text: "Address not found", headers: { From: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", To: SENDER, Subject: "Delivery Status Notification (Failure)", "Message-ID": "<b1@google>", "In-Reply-To": "<s1@mail.gmail.com>", References: "<s1@mail.gmail.com>", "X-Failed-Recipients": "nobody@creators.example" } });
    const r = await pollGmailInbox(db, { force: true });
    expect(r).toMatchObject({ checked: 1, processed: 1 });
    expect((await db.query("select delivery_state, status from invitations")).rows[0]).toMatchObject({ delivery_state: "BOUNCED", status: "AWAITING_REPLY" });
    expect(Number((await db.query("select count(*)::int as n from email_messages where direction = 'INBOUND'")).rows[0].n)).toBe(0);
  });

  it("live replies upload: off by default, and with ENABLE_REPLY_UPLOAD the reply runs through the real engine", async () => {
    const C = creator("C001", 10000, 14000, { email: "real.creator@example.com" });
    await launch(db, [C], [invitation("INV-001", "C001")]);
    const invId = (await db.query("select id from invitations")).rows[0].id as string;
    await expect(simulateCreatorReply(db, { invitationId: invId, text: "Yes, works for me" })).rejects.toThrow(/disabled/);
    saved.ENABLE_REPLY_UPLOAD = process.env.ENABLE_REPLY_UPLOAD;
    process.env.ENABLE_REPLY_UPLOAD = "true";
    const r = await simulateCreatorReply(db, { invitationId: invId, text: "Yes, works for me" });
    expect(r.result).toMatch(/CONFIRMED/);
    expect(sent.find((x) => x.subject === "[INV-001] Collaboration confirmed")?.to).toBe("real.creator@example.com");
  });

  it("approval gate over Gmail: the manager is the sender's own address; own sent copies are skipped, APPROVE ALL from yourself is read", async () => {
    await setApprovalRequired(db, true);
    const C = creator("C001", 10000, 14000, { email: "real.creator@example.com" });
    await launch(db, [C], [invitation("INV-001", "C001", { manager_email: SENDER })]);
    inbox.push({ id: "in1", internalDate: Date.now(), text: "Yes, that works for me!", headers: { From: "real.creator@example.com", To: sent[0].replyTo!, Subject: "Re: [INV-001] Glowleaf Creator Collaboration", "Message-ID": "<c1@example.com>" } });
    await pollGmailInbox(db, { force: true });
    await runAll(db);
    expect(sent.filter((x) => x.to === "real.creator@example.com")).toHaveLength(1); // only the outreach; nothing sent on the reply
    await sendApprovalDigest(db, SENDER, { force: true });
    await runAll(db);
    const req = sent.find((x) => /Approval needed/.test(x.subject))!;
    expect(req.to).toBe(SENDER);
    expect(req.replyTo).toMatch(/^glowleaf\.sender\+a_[a-z2-9]{32}@gmail\.com$/);
    // The approval email lands in our own inbox (same Gmail id as the sent message): must be skipped.
    inbox.push({ id: req.id, internalDate: Date.now() + 1000, text: req.raw, headers: { From: SENDER, To: SENDER, Subject: req.subject, "Message-ID": `<${req.id}@mail.gmail.com>` } });
    // The manager (same address) replies APPROVE ALL.
    inbox.push({ id: "in9", internalDate: Date.now() + 2000, text: "APPROVE ALL\n\nOn Tue, Glowleaf wrote:\n> ...", headers: { From: `Vikram <${SENDER}>`, To: req.replyTo!, Subject: `Re: ${req.subject}`, "Message-ID": "<mgr1@gmail.com>" } });
    const r = await pollGmailInbox(db, { force: true });
    expect(r).toMatchObject({ processed: 1 });
    await runAll(db);
    expect((await db.query("select status from invitations")).rows[0].status).toBe("CONFIRMED");
    expect(sent.find((x) => x.subject === "[INV-001] Collaboration confirmed")?.to).toBe("real.creator@example.com");
    expect(sent.find((x) => /Approval received: 1 approved/.test(x.subject))?.to).toBe(SENDER);
  });

  it("a stranger replying to the +token address is quarantined, not acted on", async () => {
    const C = creator("C001", 10000, 14000, { email: "real.creator@example.com" });
    await launch(db, [C], [invitation("INV-001", "C001")]);
    inbox.push({ id: "in1", internalDate: Date.now(), text: "Yes I accept", headers: { From: "x@evil.example", To: sent[0].replyTo!, Subject: "Re: [INV-001]", "Message-ID": "<e@evil>" } });
    await pollGmailInbox(db, { force: true });
    expect((await db.query("select status from invitations")).rows[0].status).toBe("AWAITING_REPLY");
    expect((await db.query("select processing_status from email_messages where direction = 'INBOUND'")).rows[0].processing_status).toBe("QUARANTINED");
  });

  it("the manager can approve an escalation by replying from Gmail", async () => {
    const C = creator("C001", 10000, 14000, { email: "real.creator@example.com" });
    await launch(db, [C], [invitation("INV-001", "C001")]);
    inbox.push({ id: "in1", internalDate: Date.now(), text: "Happy to, but only with 3-month exclusivity.", headers: { From: "real.creator@example.com", To: sent[0].replyTo!, Subject: "Re: [INV-001] Glowleaf Creator Collaboration", "Message-ID": "<c1@example.com>" } });
    await pollGmailInbox(db, { force: true });
    await runAll(db);
    const esc = sent.find((s) => s.subject === "ESCALATION [INV-001]")!;
    expect(esc.to).toBe(MANAGER);
    expect(esc.replyTo).toMatch(/^glowleaf\.sender\+m_[a-z2-9]{32}@gmail\.com$/);
    inbox.push({ id: "in2", internalDate: Date.now() + 5000, text: "APPROVE TERMS: 3-month exclusivity", headers: { From: MANAGER, To: esc.replyTo!, Subject: "Re: ESCALATION [INV-001]", "Message-ID": "<m1@glowleaf.test>" } });
    await pollGmailInbox(db, { force: true });
    await runAll(db);
    expect((await db.query("select status from escalations")).rows[0].status).toBe("APPROVED");
  });
});

describe("Gmail building blocks", () => {
  it("MIME: UTF-8 subject, Reply-To, threading headers, no header injection", () => {
    const mime = buildMime({ from: "Glowleaf <a@gmail.com>", to: "c@x.com\r\nBcc: evil@x.com", subject: "[INV-001] Fee ₹14,000", text: "Hi ₹", replyTo: "a+tok@gmail.com", headers: { "In-Reply-To": "<x@y>", Bcc: "no@x.com" } });
    expect(mime).toMatch(/^Subject: =\?UTF-8\?B\?/m);
    expect(mime).toMatch(/^Reply-To: a\+tok@gmail\.com$/m);
    expect(mime).toMatch(/^In-Reply-To: <x@y>$/m);
    expect(mime).not.toMatch(/^Bcc:/m);
    expect(mime).toMatch(/^To: c@x\.com Bcc: evil@x\.com$/m);
  });
  it("parses a Gmail API message into an inbound email", () => {
    const e = toInboundEmail({ id: "abc", internalDate: "1767225600000", payload: { mimeType: "multipart/alternative", headers: [{ name: "From", value: "A <a@x.com>" }, { name: "To", value: "s+tok@gmail.com, other@x.com" }, { name: "Delivered-To", value: "s+tok@gmail.com" }, { name: "Subject", value: "Re: [INV-9]" }, { name: "Message-ID", value: "<m@x>" }], parts: [{ mimeType: "text/plain", body: { data: Buffer.from("Yes ₹10,000").toString("base64url") } }, { mimeType: "text/html", body: { data: Buffer.from("<p>Yes</p>").toString("base64url") } }] } });
    expect(e).toMatchObject({ providerEmailId: "gmail:abc", to: ["s+tok@gmail.com", "other@x.com"], receivedFor: ["s+tok@gmail.com"], text: "Yes ₹10,000", html: "<p>Yes</p>", messageId: "<m@x>" });
  });
  it("routes Gmail plus-addresses and Resend reply+ addresses", () => {
    expect(extractRoutingTokens(["Glowleaf <glowleaf.sender+abcdefghjkmnpqrs23456789@gmail.com>"], "gmail.com")).toEqual([{ kind: "creator", token: "abcdefghjkmnpqrs23456789" }]);
    expect(extractRoutingTokens(["glowleaf.sender+m_abcdefghjkmnpqrs23456789@gmail.com"], "gmail.com")).toEqual([{ kind: "manager", token: "abcdefghjkmnpqrs23456789" }]);
    expect(extractRoutingTokens(["glowleaf.sender@gmail.com", "someone+short@gmail.com"], "gmail.com")).toEqual([]);
  });
  it("tokens are encrypted at rest and OAuth state is tamper-proof", () => {
    const s = seal("refresh-token-value");
    expect(s).not.toContain("refresh");
    expect(unseal(s)).toBe("refresh-token-value");
    const st = makeState("connect");
    expect(readState(st)?.purpose).toBe("connect");
    expect(readState(st.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBeNull();
    expect(readState(null)).toBeNull();
  });
});
