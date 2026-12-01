# Creator Deal Dashboard — Glowleaf Skincare

An email-driven system that takes a campaign roster (Excel), invites every creator at the approved
standard fee, reads their replies with Gemini, negotiates with **fixed, deterministic rules**, escalates
anything outside the brief to the brand manager, sends one reminder, accounts for every invitation within
two hours, emails one **Creator outreach summary**, and then tracks deliverables.

> **Design principle:** Gemini interprets and writes. Backend rules and the database alone authorise fees,
> status changes and budget compliance.

UI follows the supplied Figma Make file *Creator Deal Dashboard* (plum sidebar, magenta/violet gradients,
yellow pill buttons, Poppins + DM Sans, KPI cards, five-lane deal funnel). See `IMPLEMENTATION_STATUS.md`
for exactly what was taken from Figma and what was adapted.

## Links

- **Live app:** https://glowleaf-creator-deals.vercel.app (live mode, Gmail sending, no sign-in)
- **Demo video (1:30):** [docs/demo/glowleaf-demo.webm](docs/demo/glowleaf-demo.webm) · script: `tests/demo/demo-video.spec.ts` + `scripts/make-demo-video.mjs`
- **Components map:** [docs/components-map-swimlane.png](docs/components-map-swimlane.png) · [detailed map](docs/component-map.png)

## How it works (current build)

1. **Upload** the roster (Creators + Invitations sheets, `manager_email` per invite). 24 file checks; an
   invalid file is rejected with every problem by email and nothing is sent.
2. **Outreach** goes out from the manager's own Gmail (Google OAuth) at the standard fee; every subject
   starts with the invite ID. One reminder, then every invite is accounted for at the deadline.
3. **Replies** are read from the Gmail inbox (only invite-related mail is stored). Gemini reads intent,
   fee and extra terms; **deterministic rules A–J** classify: confirm · counter at max (once) · clarify
   (once) · decline · opt-out · escalate. No fee can ever exceed the approved maximum.
4. **Manager approval (on by default in live):** each decision is held with its reason and a preview of
   the exact email. One approval email lists them all; the manager replies **YES** / **NO INV-…** (or uses
   the Escalations page) and only then are the emails sent, exactly as previewed.
5. **Escalations** (extra terms, suspicious content, bounces) go straight to the roster's manager email
   and are recorded in the app; the manager answers **YES** (approve what the creator asked for) or **NO**.
6. One **Creator outreach summary** per upload, then deliverable tracking. Overview has **Reset data**.

Tests: 250+ Vitest tests (unit, integration, the 117-test grading rubric, Gmail mode with Google mocked,
approval gate) and 5 Playwright end-to-end tests.

## Quick start (local, test mode — no accounts needed)

```powershell
npm install
npm run dev
```

Open http://localhost:3400 → **Continue as demo manager** → **Test lab** → **Run demo with replies**.
Test mode uses an embedded Postgres (PGlite, stored in `.data/`), a mock email provider (nothing is
delivered) and a deterministic mock in place of Gemini unless `GEMINI_API_KEY` is set.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on port 3400 |
| `npm run build` / `npm start` | Production build / serve |
| `npm test` | Vitest: unit + integration + rubric (250+ tests incl. 24 validation conditions, T01–T40, 117 rubric checks) |
| `npm run test:e2e` | Playwright end-to-end (run `npm run build` first; uses installed Chrome) |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm run db:migrate` | Apply `supabase/migrations` to `DATABASE_URL` (Supabase) |
| `npm run fixtures` | Write sample workbooks to `tests/fixtures/` |

## Documents

- `SETUP_GUIDE.md` — Supabase, Resend (sending + inbound + webhook), Gemini, Vercel, GitHub, cron
- `ARCHITECTURE.md` — modules, data flow, reliability design
- `BUSINESS_RULES.md` — every rule, with where it is enforced
- `TEST_REPORT.md` — what was run and the results
- `IMPLEMENTATION_STATUS.md` — requirement checklist, known limitations, remaining manual steps
- `.env.example` — all environment variables

## Input format

Workbook with two sheets (template: `public/Glowleaf_Input_Template.xlsx`):

- **Creators:** `creator_id, name, email, niche, standard_fee, max_fee`
- **Invitations:** `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email`
  (optional: `product`, `campaign_budget`)
