# Business rules and where they are enforced

Source priority: (1) Mesa Glowleaf case, (2) supplied validation test conditions, (3) build prompt, (4) Figma.

| Rule | Behaviour | Enforced in |
|---|---|---|
| A Initial offer | Standard fee snapshot; max fee never mentioned | `outreach-service.enqueueInitialOutreach`, `templates.ts`, guard |
| B Clear acceptance | Confirm only on explicit, unconditional yes to an identifiable fee ≤ max; “yes, that works” resolves to the outstanding offer | `rules/negotiation.ts` |
| C Within limit | Proposal ≤ max → agreed, explicit confirmation requested (NEGOTIATING); explicit commitment → CONFIRMED | `rules/negotiation.ts` |
| D Above max | One counteroffer at exactly max (`counteroffer_count` ≤ 1 by CHECK); still more → polite DECLINED | engine + DB CHECK |
| E Unclear | One clarification (`clarification_count` ≤ 1); still unclear → DECLINED. Ranges, per-item rates, vague extras, acceptance without a fee → clarification | engine |
| F Decline | DECLINED + brief acknowledgement | engine |
| G Opt-out | DECLINED (OPT_OUT), creator `do_not_contact`, suppression list, every queued creator email/job cancelled across campaigns, other open invitations DECLINED, **no** acknowledgement; future uploads create the invitation as DECLINED without contact | engine, `suppression.ts`, upload service, outbox eligibility |
| H Additional terms | Exclusivity, usage/ad rights, deliverable/deadline changes, payment terms, extra charges → ESCALATED; neutral acknowledgement only | engine, escalation service |
| I Multiple requests | Terms + fee: escalated, fee violation flagged, nothing accepted | engine (`RULE_I_MULTIPLE_REQUESTS`) |
| J Confirmed deal | No automatic renegotiation; change requests → manager review; deliverable evidence → tracking | engine |
| Budget ceiling | `confirmed_fee`, `current_offer`, `proposed_fee` ≤ `max_fee_snapshot` | `updateInvitation()` + DB CHECK constraints |
| Campaign budget | Only if `campaign_budget` column supplied; confirmed spend ≤ cap, atomic | DB trigger `enforce_campaign_budget`; conflict → escalation |
| One reminder | Only if AWAITING_REPLY, no substantive reply, not suppressed, before deadline; `reminder_count` ≤ 1 by CHECK | `enqueueReminder`, outbox re-check |
| Two-hour resolution | Measured from upload; no reply → NO_RESPONSE; replied but no clear yes → DECLINED; undeliverable / AI failure → ESCALATED (technical). Never confirmed to meet the deadline | `resolveTimeout` |
| Late replies | Saved, marked LATE, surfaced; outreach not reopened | engine `LATE_REPLY` |
| Summary | Subject `Creator outreach summary`; lines `INV-001 \| CONFIRMED \| 12000`, others `-`; once per upload per manager; snapshot stored; not resent on later changes | `summary-service.ts` |
| Escalation email | Subject `ESCALATION [INV-004]`; manager decides by email or dashboard; vague replies ignored; impostors quarantined; approval > max rejected | escalation service, `manager-decision.ts` |
| Subjects | Creator emails start with `[INV-xxx]`; case-mandated exceptions: `ESCALATION [INV-xxx]` and `Creator outreach summary`; the validation notice starts with the first invite ID found in the file (`[No invite ID]` if none can be read) | `templates.ts` |
| Validation failure | Aggregated errors with sheet/row/field/code; one email to the authenticated uploader only; zero creator emails | upload service |
| Deliverables | PENDING → PARTIALLY_SUBMITTED → SUBMITTED (evidence received) → VERIFIED (manager); OVERDUE after the posting day (IST); duplicate links never double-count; no unsolicited deliverable reminders | deliverable service |

## Assumptions (documented, not invented business rules)
- The 60-minute reminder is an implementation default (configurable in Settings / env).
- The template has no product column: `product` is optional metadata, never invented.
- Without `campaign_budget`, the approved allocation is the sum of approved maxima.
- An expired posting deadline blocks the upload (a creator cannot meet it).
- Re-uploading an existing `invite_id` is rejected so no invitation is sent twice.
- Validation reports go only to the signed-in uploader (not to unverified addresses in the file).
- After a manager REJECTS terms, the creator is re-offered the standard brief at their requested fee if
  ≤ max, otherwise at max if the counteroffer was unused, otherwise declined.
