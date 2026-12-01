# Architecture

## Stack
Next.js 16 (App Router, TypeScript) · Tailwind 4 + the Figma design CSS (`app/figma.css`) · Recharts ·
Lucide · Zod 4 · ExcelJS · Supabase Postgres / Auth / Storage · Google Gemini (`@google/genai`) ·
Resend (send, receive, webhooks) · Vitest · Playwright · Vercel.

Local test mode runs the **same SQL migrations** on PGlite (Postgres compiled to WASM), so integration
tests exercise real constraints, triggers, `FOR UPDATE SKIP LOCKED` and transactions.

## Layout
```
app/(app)/*            dashboard pages (server components, real DB reads, 20 s polling refresh)
app/api/*              route handlers (session-protected; cron & webhook have their own auth)
components/*           UI (Figma class names), charts, upload form, escalation/verify actions, test lab
lib/db                 Db interface: node-postgres (Supabase) or PGlite (test); migration runner
lib/validation         workbook reader + 24-condition validator (deterministic, no AI)
lib/rules              state machine, negotiation engine (Rules A–J), budget maths, deliverable parsing
lib/gemini             interpretation + writing (Zod-validated JSON), mock adapter, prompts
lib/email              templates, AI-prose guard, inbound parsing, manager-command parser
lib/resend             provider adapter (Resend or mock), webhook signature verification
lib/jobs               job scheduling, outbox enqueue, atomic job runner
lib/security           prompt-injection scanner
services/*             uploads, outreach, inbound, negotiation, escalation, summary, deliverables, dashboard read models, simulation
supabase/migrations    schema, constraints, budget trigger, RLS (guarded for Supabase only), private bucket
```

## Main flow
1. **Upload** (`POST /api/uploads`): file hashed and stored (private Supabase bucket or `.data/uploads`),
   validated in full. Invalid/duplicate → upload `INVALID`/`DUPLICATE`, one consolidated email to the
   authenticated uploader, **no invitations, no jobs**. Valid → one transaction creates campaigns,
   upserts creators, creates invitations with **fee snapshots** (PENDING → OUTREACH_QUEUED via the state
   machine) and schedules `SEND_OUTREACH` (T+0), `OUTREACH_REMINDER` (T+60) and `OUTREACH_TIMEOUT` (T+120).
2. **Outreach**: the job puts the email into the **transactional outbox** (deterministic template stored
   first). The outbox drain re-checks eligibility, lets Gemini rewrite only the prose, runs the guard,
   sends via Resend with an idempotency key, then records the message and moves the invitation to
   `OUTREACH_SENT → AWAITING_REPLY`. Reply-To is `reply+<opaque token>@RESEND_INBOUND_DOMAIN`.
3. **Inbound** (`POST /api/webhooks/resend`): Svix signature verified on the raw body → event stored
   with unique `svix-id` (dedupe) → `PROCESS_INBOUND` job → full email fetched with
   `resend.emails.receiving.get` → routed by reply token, then `In-Reply-To/References`, then `[INV-xxx]`
   subject → **sender verified** (creator email / authorised manager) → otherwise quarantined.
   Auto-replies are ignored; quoted history and signatures are stripped.
4. **Decision**: Gemini returns the extraction JSON (Zod-validated, 3 attempts). Inside one transaction
   that locks the invitation, the **pure rule engine** decides; the state machine, DB CHECKs and the
   campaign-budget trigger enforce ceilings; one `negotiations` row per inbound message (unique index)
   makes duplicate deliveries harmless; older messages never override newer decisions.
5. **Escalation**: separate `ESCALATION [INV-xxx]` email with a manager reply token. Manager replies
   `APPROVE TERMS: …` / `REJECT TERMS` / `REQUEST CLARIFICATION` (parsed deterministically; sender must
   be the invitation's manager) — or decides on the dashboard. Approval can never exceed `max_fee`, and
   the creator must still clearly accept.
6. **Resolution & summary**: the timeout job resolves anything still open (NO_RESPONSE / DECLINED /
   ESCALATED-technical). As soon as every invitation of an upload is accounted for, `maybeSendSummary`
   (upload row lock + unique key per manager) stores a snapshot and queues **one** “Creator outreach
   summary” per manager, containing only that manager's invitations.
7. **Deliverables**: created on confirmation from the parsed brief; evidence links from creator replies
   are de-duplicated per invitation; deadline job marks OVERDUE; managers verify.

## Reliability
- Durable jobs in Postgres; atomic claiming with `FOR UPDATE SKIP LOCKED`, leases, retries with backoff,
  dead-letter `FAILED`, stale-lease recovery. Triggered by Supabase Cron (`/api/jobs/process`), after
  each request (`after()`), and from the Test lab.
- Outbox: intent persisted before Resend is called; same idempotency key on retries (Resend returns the
  same email); status re-checked immediately before sending; ACCEPTED vs delivered/bounced tracked from
  webhook events without downgrades.
- Optimistic `version` on invitations + row locks; all status writes go through `updateInvitation()`.
- Controllable clock (`app_settings.clock_offset_minutes`) in test mode only.

## Security
Signed HTTP-only session cookie (Supabase Auth identity in live mode; demo manager only in test mode) ·
per-manager data scoping in every query + Supabase RLS policies · webhook signature verification ·
cron bearer secret · same-origin check on writes · rate limiting · Zod validation · HTML sanitisation ·
formula-injection checks · prompt-injection scanner · no server-side fetching of evidence URLs (no SSRF) ·
secrets server-only, redacted in logs · private storage bucket · live email allow-list.
