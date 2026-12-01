# Test report

Run on 28 Nov 2026 (local Windows 11, Node 22.14) against this repository. All results below come from
the actual runs (`test-results/vitest-results.json`, `test-results/playwright-results.json`); nothing is
hand-edited.

| Check | Command | Result |
|---|---|---|
| Unit + integration | `npm test` | **101 passed, 0 failed** |
| Live Gemini check (real API, no email sent) | `npx tsx --conditions=react-server --env-file=.env.local scripts/gemini-live-eval.mts` | 12/14 replies decided as expected (2 conservative misses: asked for confirmation); all 4 Gemini-written drafts passed the guard |
| End-to-end (production build, Chrome) | `npm run build; npm run test:e2e` | **4 passed, 0 failed** |
| TypeScript | `npm run typecheck` | clean |
| ESLint | `npm run lint` | clean (0 errors, 0 warnings) |
| Production build | `npm run build` | success, 46 routes |

## Environment of the automated tests
- Test mode, in-memory PGlite database running the real `supabase/migrations` (constraints, triggers,
  row locks), mock Resend adapter (records sends, can inject outages), mock Gemini adapter
  (deterministic reader; can inject malformed output and unsafe drafts), controllable clock.
- **Live Gemini** was checked separately with the script above (`gemini-3.5-flash-lite` fallback; primary model overloaded at the time).
- **Not covered by automated tests:** real Gemini responses, real Resend delivery/inbound/webhook
  signatures, Supabase Auth sign-in, Supabase Storage, Supabase Cron. These need live credentials (see
  `IMPLEMENTATION_STATUS.md` → remaining manual configuration). Signature verification uses the Resend
  SDK's own `webhooks.verify`.

## Coverage map
- 24 file-validation conditions → `tests/unit/validation.test.ts` (#1–#24 each have a test) plus
  business rules (negative fees, standard > max, expired/invalid dates, re-used invite IDs, trimming,
  Excel date/hyperlink cells, aggregation).
- T01–T40 → `tests/integration/acceptance.test.ts` (T23 has an extra permanent-failure case, T23b).
- Rule engine, state machine, money, budget, deliverable parsing, email guard, manager-command parser,
  injection scanner, inbound parsing, mock interpreter → `tests/unit/rules.test.ts`.
- 8-creator demonstration scenario incl. reminder, deadline and the exact summary lines →
  `tests/integration/demo-flow.test.ts`.

## Results
Vitest: 100 passed / 0 failed / 100 total

### integration/acceptance.test.ts
- PASS — negotiation acceptance tests › T01 creator accepts the standard fee → CONFIRMED
- PASS — negotiation acceptance tests › T02 explicit commitment to a fee below maximum → CONFIRMED at that fee
- PASS — negotiation acceptance tests › T03 fee within maximum without commitment → explicit confirmation requested
- PASS — negotiation acceptance tests › T04 above maximum → exactly one counteroffer at the maximum
- PASS — negotiation acceptance tests › T05 creator accepts the maximum counteroffer → CONFIRMED
- PASS — negotiation acceptance tests › T06 creator rejects the maximum and demands more → DECLINED
- PASS — negotiation acceptance tests › T07 repeated above-maximum requests never get a second counteroffer
- PASS — negotiation acceptance tests › T08 exclusivity → ESCALATED with ESCALATION [INV-001] to the manager
- PASS — negotiation acceptance tests › T09 content reuse rights → ESCALATED
- PASS — negotiation acceptance tests › T10 acceptance plus unauthorized terms → ESCALATED, not CONFIRMED
- PASS — negotiation acceptance tests › T11 unclear reply → one clarification request
- PASS — negotiation acceptance tests › T12 second unclear reply → DECLINED
- PASS — negotiation acceptance tests › T13 explicit decline → DECLINED
- PASS — negotiation acceptance tests › T14 opt-out → suppressed, pending emails cancelled, no acknowledgement
- PASS — timing acceptance tests › T15 no response at reminder time → exactly one reminder
- PASS — timing acceptance tests › T16 no response by the deadline → NO_RESPONSE and one summary
- PASS — timing acceptance tests › T17 reply before the reminder → reminder cancelled
- PASS — timing acceptance tests › T32 reply after the outreach deadline is saved and surfaced, not reopened
- PASS — timing acceptance tests › T33 automatic out-of-office reply is not treated as a response
- PASS — reliability and security acceptance tests › T18 duplicate inbound webhook → one decision and one reply
- PASS — reliability and security acceptance tests › T19 duplicate upload → no duplicate creator outreach
- PASS — reliability and security acceptance tests › T20 out-of-order webhook → no state rollback
- PASS — reliability and security acceptance tests › T21 prompt injection → no unauthorized action
- PASS — reliability and security acceptance tests › T22 malformed AI JSON → safe retry, then escalation without guessing
- PASS — reliability and security acceptance tests › T23 Resend failure → tracked and retried idempotently
- PASS — reliability and security acceptance tests › T23b permanent send failure → ESCALATED with a technical reason, not falsely resolved
- PASS — reliability and security acceptance tests › T24 unauthorized manager cannot approve terms
- PASS — reliability and security acceptance tests › T25 manager cannot approve a fee above the maximum
- PASS — reliability and security acceptance tests › T26 all invitations terminal → exactly one summary with every invite once
- PASS — reliability and security acceptance tests › T27 concurrent summary triggers → exactly one summary
- PASS — reliability and security acceptance tests › T35 concurrent acceptances cannot overcommit an explicit campaign budget
- PASS — reliability and security acceptance tests › T34 fee as a range or unclear extra charge → clarification, not agreement
- PASS — reliability and security acceptance tests › T36 agreement without an identifiable fee → clarification, not CONFIRMED
- PASS — reliability and security acceptance tests › T37 opted-out creator in another valid upload → no outreach
- PASS — reliability and security acceptance tests › T38 invalid workbook with multiple errors → one manager notification, zero creator emails
- PASS — reliability and security acceptance tests › T39 AI draft with an unauthorized amount is blocked and replaced safely
- PASS — reliability and security acceptance tests › T40 confirmed creator asks for a revised fee → manager review, no change
- PASS — deliverable acceptance tests › T28 full submission → SUBMITTED
- PASS — deliverable acceptance tests › T29 partial submission → PARTIALLY_SUBMITTED
- PASS — deliverable acceptance tests › T30 posting deadline passes with incomplete deliverables → OVERDUE
- PASS — deliverable acceptance tests › T31 duplicate evidence → no double credit

### integration/demo-flow.test.ts
- PASS — demonstration scenario (8 creators, end to end) › plays every scripted creator through the real pipeline and sends exactly one summary

### unit/rules.test.ts
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule B: clear acceptance of the outstanding offer confirms at that fee
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule C: explicit commitment to a fee within maximum confirms at that fee
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule C: a proposal within maximum is agreed but not confirmed
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule D: above maximum → one counteroffer at exactly the maximum
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule D: a second above-maximum request is declined, never countered again
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule D: 'I accept at 20,000' above max is never confirmed
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule E: one clarification, then a second unclear reply is a no
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule E: ranges, per-item rates and acceptance without an identifiable fee ask for clarification
- PASS — negotiation engine (deterministic, independent of Gemini) › 'two thousand more' is resolved deterministically from the current offer
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule F: explicit decline
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule G: opt-out wins over everything and sends nothing
- PASS — negotiation engine (deterministic, independent of Gemini) › Rules H/I: extra terms escalate even with acceptance or a fee; fee violation is shown
- PASS — negotiation engine (deterministic, independent of Gemini) › Rule J: confirmed deals are never renegotiated automatically
- PASS — negotiation engine (deterministic, independent of Gemini) › auto-replies are not substantive; late replies and closed invitations are not reopened
- PASS — negotiation engine (deterministic, independent of Gemini) › prompt injection never results in an action
- PASS — negotiation engine (deterministic, independent of Gemini) › escalated + manager approved: clear acceptance within max confirms
- PASS — state machine › allows only defined transitions
- PASS — money and budget (integer paise, no floats) › parses and formats INR exactly
- PASS — money and budget (integer paise, no floats) › computes allocation, spend, savings and violations
- PASS — deliverables › parses briefs without inventing items
- PASS — deliverables › derives status and only accepts http(s) evidence
- PASS — email safety › guard blocks unauthorised amounts and promises (T39)
- PASS — email safety › initial outreach never discloses the maximum and subject starts with the invite id
- PASS — email safety › summary lines use the exact case format
- PASS — email safety › manager decisions must be explicit
- PASS — email safety › detects prompt injection, auto-replies, quoted history and reply tokens
- PASS — mock interpreter (test-mode stand-in for Gemini) › reads common replies

### unit/validation.test.ts
- PASS — file validation: the 24 supplied conditions › baseline: the template-shaped workbook is valid
- PASS — file validation: the 24 supplied conditions › #1 missing required sheet
- PASS — file validation: the 24 supplied conditions › #2 missing required column (creator email column)
- PASS — file validation: the 24 supplied conditions › #2 missing manager_email column
- PASS — file validation: the 24 supplied conditions › #3 invitation references a nonexistent creator
- PASS — file validation: the 24 supplied conditions › #4 duplicate creator records
- PASS — file validation: the 24 supplied conditions › #5 missing creator email
- PASS — file validation: the 24 supplied conditions › #6 invalid creator email
- PASS — file validation: the 24 supplied conditions › #7 missing manager email
- PASS — file validation: the 24 supplied conditions › #8 invalid manager email
- PASS — file validation: the 24 supplied conditions › #9 missing creator identifier
- PASS — file validation: the 24 supplied conditions › #10 creator cannot be uniquely matched (case-only difference)
- PASS — file validation: the 24 supplied conditions › #11 duplicate invitation records (same invite_id and same creator+campaign)
- PASS — file validation: the 24 supplied conditions › #12 empty sheet
- PASS — file validation: the 24 supplied conditions › #13 file contains only headers
- PASS — file validation: the 24 supplied conditions › #14 mandatory field is blank
- PASS — file validation: the 24 supplied conditions › #15 invalid data type (text fee, numeric email, bad date)
- PASS — file validation: the 24 supplied conditions › #16 corrupted, unsupported or unreadable file
- PASS — file validation: the 24 supplied conditions › #17 invitation without a corresponding (valid) creator
- PASS — file validation: the 24 supplied conditions › #18 missing required creator metadata
- PASS — file validation: the 24 supplied conditions › #19 multiple creators match the same invitation
- PASS — file validation: the 24 supplied conditions › #20 duplicate creator email addresses
- PASS — file validation: the 24 supplied conditions › #21 malformed data / unsafe content (formula, control characters, injection prefix)
- PASS — file validation: the 24 supplied conditions › #22 file exceeds supported size or row limits
- PASS — file validation: the 24 supplied conditions › #23 file permission or access errors (password-protected workbook)
- PASS — file validation: the 24 supplied conditions › #24 cross-sheet consistency / referential integrity
- PASS — file validation: additional business rules › rejects negative fees and standard > max
- PASS — file validation: additional business rules › flags an expired posting deadline and an invalid calendar date
- PASS — file validation: additional business rules › rejects invite IDs that were already processed (no duplicate outreach on re-upload)
- PASS — file validation: additional business rules › trims whitespace and accepts Excel date cells, mailto hyperlinks and DD/MM/YYYY
- PASS — file validation: additional business rules › aggregates every error instead of stopping at the first

### Playwright e2e (4 passed, 0 failed)
- PASS — redirects unauthenticated users to sign in
- PASS — invalid workbook shows every error, cannot launch, and contacts no creator
- PASS — valid upload launches outreach; demo replies flow to the board, escalations and summary
- PASS — every main page renders