# Implementation status

Status as of 28 Nov 2026. "Verified" means covered by a passing automated test or checked in the
running app; "Built, not live-verified" means the code exists but needs real credentials to prove.

## Definition of done

| # | Item | Status |
|---|---|---|
| 1 | Excel upload works | Verified (unit, integration, e2e) |
| 2 | All 24 validation conditions | Verified — one test per condition |
| 3 | Invalid uploads send no creator emails | Verified (T38, e2e) |
| 4 | Initial outreach | Verified in test mode (mock Resend) |
| 5 | Creator replies automatically received | Webhook → job → ingest path verified with simulated events; **real Resend inbound not live-verified** |
| 6 | Replies matched to invitations | Verified: reply token, In-Reply-To/References, `[INV-xxx]`; unknown senders quarantined |
| 7 | Gemini extracts intent | Live-verified 28 Nov 2026 (`scripts/gemini-live-eval.mts`): 12/14 sample replies decided as expected on `gemini-3.5-flash-lite`; the 2 misses were conservative (confirmation requested instead of confirming). Automated tests use the mock adapter |
| 8 | Gemini writes approved emails | Live-verified: outreach, counteroffer, clarification and escalation-ack drafts all passed the guard; guard + fallback also covered by T39 |
| 9 | Deterministic negotiation rules | Verified (unit + T01–T14) |
| 10 | Fee limits cannot be bypassed | Verified: engine + `updateInvitation` + DB CHECKs + campaign trigger (T21, T25, T35) |
| 11 | One above-max counteroffer | Verified (T04, T07, DB CHECK) |
| 12 | One clarification | Verified (T11, T12) |
| 13 | One reminder | Verified (T15, T17, DB CHECK) |
| 14 | Additional terms escalated | Verified (T08–T10) |
| 15 | Manager decisions by email | Verified with simulated manager replies (T24, T25) and dashboard |
| 16 | Opt-out stops all outreach | Verified (T14, T37) |
| 17 | Every invitation accounted for in the window | Verified with the controllable clock (T16, demo) |
| 18 | Summary exactly once | Verified (T26, T27, demo) |
| 19 | Deliverables tracked | Verified (T28–T31) |
| 20 | Evidence by email | Verified (links); email attachments are not processed (see limitations) |
| 21 | Dashboard uses real DB data | Yes — every page queries Postgres/PGlite; no hard-coded metrics |
| 22 | Full email and decision history | Invitation detail page: thread, AI extraction, rule, audit, jobs |
| 23 | Mandatory acceptance tests pass | 101/101 Vitest, 4/4 Playwright |
| 24 | Production build | Succeeds |
| 25 | Deployable on Vercel | **Deployed 28 Nov 2026:** https://glowleaf-creator-deals.vercel.app (TEST MODE, Supabase Postgres/Auth/Storage, Gemini). Live demo verified: 11/11 scripted replies decided correctly by Gemini + rules, reminder, deadline and one summary |
| 26 | Setup instructions | `SETUP_GUIDE.md` |
| 27 | No real credentials committed | No secrets in the repo; `.env*` ignored; nothing committed yet |

## Figma design
- The Figma MCP API returned "no access" for this Make file, so the design was inspected in the browser
  after you signed in: the live preview (overview, deal funnel, invitation drawer) and the source files
  `src/index.css` and `src/workspace.css`.
- Reproduced: sidebar (plum `#350043`, magenta→violet active item, yellow brand leaf and workspace
  logo), topbar gradient with magenta underline, page heading with magenta period, yellow "New campaign"
  pill, hero banner with gradient headline and yellow CTA, KPI cards with gradient accent bar, five-lane
  deal funnel with ribbon counts and tone colours, attention and activity panels, status badges, drawer
  styles, upload dropzone/steps, toasts, Poppins + DM Sans, and the file's responsive breakpoints.
  The CSS lives in `app/figma.css` with the original class names.
- Adapted on purpose (functional requirements win over the mock-up):
  - Navigation adds Upload roster, Escalations, Budget, Activity and Test lab; the mock-up's **Email studio**
    (manual composing) is omitted because all creator emails are generated from rule decisions.
  - The mock-up's manual **"Record creator acceptance"** and **"Prepare offer"** controls are omitted: a deal
    may only come from the creator's own email, and offers only from the rule engine.
  - Hero photo (`creator-spotlight.png`) was not downloaded; an abstract placeholder is shown until you add
    the image to `public/` (see SETUP_GUIDE step 0.5).
  - KPI grid has 10 cards (prompt requirement) instead of the mock-up's 4; four Recharts panels were added.

## Known limitations
- Gemini free tier: `gemini-3.6-flash` and `gemini-3.8-flash` returned 503 (overloaded) on 28 Nov 2026, so calls fell back to `GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite`. Free-tier rate limits (429) are retried by the job queue (2/4/8 min) and only escalated if Gemini stays unavailable.
- The mock interpreter is a heuristic for test mode only; real-world accuracy depends on Gemini.
- Email attachments are stored as metadata only by Resend and are not used as deliverable evidence; links are.
- Rate limiting is in-memory per server instance; dashboard freshness is 20-second polling, not Supabase Realtime.
- Supabase Auth uses email + password; no password-reset screen (use the Supabase dashboard).
- Resend may replace the custom `Message-ID`; reply routing relies primarily on the per-invitation reply token.
- Manager decisions on already-confirmed deals are recorded only (no automatic fee change).
- The test clock offset is global for the test-mode instance.
- On Vercel without `DATABASE_URL`, the PGlite demo database is in `/tmp` and not persistent.
- No dark mode (the Figma design is light only).
- shadcn/ui was not used; the Figma file's own component CSS was used instead to match the design.

## Remaining manual configuration
1. Supabase: migrations applied (Tokyo, ap-northeast-1); Supabase Cron `glowleaf-process-jobs` runs every minute (secret in Supabase Vault, set up with `scripts/setup-cron.mts`), verified returning 200. The public demo runs with `OPEN_ACCESS=true` (no sign-in, test mode only); for real data set `OPEN_ACCESS=false` and create a manager user.
2. Resend: the API key is set but the account has **no domains** — add a verified sending domain and a receiving domain (MX), the webhook + signing secret and `EMAIL_ALLOWLIST`, then switch `APP_MODE=live`.
3. GitHub repository + push (nothing committed yet).
5. Live verification checklist in `SETUP_GUIDE.md` §6.

Required environment variables: see `.env.example`.
