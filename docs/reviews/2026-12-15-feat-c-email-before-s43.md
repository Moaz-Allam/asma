# Review: feat/c-email-before-s43 (PR #87), R18 email items before S43

Reviewer: Sonnet 5.5 (author model differs). Scope: migration `20261230090000_email_before_s43.sql`, `lib/relay/email.ts`, `lib/observability/alert.ts`, `lib/account/profile.ts`, pgTAP 46, the 29 cron assertion, unit tests. Read only; `npx vitest run tests/relay-email.test.ts tests/account-contact.test.ts` passes (27 tests). pgTAP and e2e were not run (by instruction).

Verdict: ship, with two small follow ups. No blocker.

## Findings

### Medium

**M-1. `profiles_email_plain` can stay `NOT VALID`, and then it blocks unrelated profile updates.** `supabase/migrations/20261230090000_email_before_s43.sql` lines 62 to 68. A NOT VALID check is still enforced on every UPDATE of a row, whatever column changes. If any stored address breaks the rule, the migration only prints a NOTICE (easy to miss in a CLI push), and that user then cannot change name, locale or anything else on `profiles` until the address is cleaned. Today the cloud has demo accounts only, so it is likely clean, but the push is irreversible in practice. Fix: before the push, run a read only count of `profiles.email ~ '[<>"'',;()\[\]\\]'` in the cloud and say the result in the PR; or have the migration set `email = null, email_confirmed_at = null` for offenders (they are refused by Resend anyway) so it always validates. Also record in the tracker that a NOTICE means a follow up.

### Low

**L-1. `email_driver_off` fires only when a mail is queued, so a quiet deployment with the switch on and the driver `off` stays silent until the first mail.** `lib/relay/email.ts:135`. Acceptable for S43 (the first confirmation mail raises it), but the comment and tracker should not promise a standing alert. Note too that every mail that meets the off driver is ended `email_off` for good (existing behaviour, now documented): a confirmation sent in that window is lost, not retried. The alert is therefore the only signal; make sure the Sentry alert rule covers tag `alert` for this reason (the rule is by tag, so it should already).

**L-2. Alert is raised in every non production run where `emails_enabled` is on and `EMAIL_DRIVER=off`.** `supabase/seed.sql:11` turns it on for TR locally, so local dev with the default driver alerts to the console (and to Sentry in a preview). Harmless, mirrors to console only, but expect noise; consider skipping when `appEnv()` is not production if it bothers you.

**L-3. `emails_housekeeping` casts `send_until` without a guard.** Migration line 38. `(o.payload ->> 'send_until')::timestamptz` runs for every pending `email.send` row that has the key. The writers always store a `timestamptz`, so this is safe today, but one malformed payload would raise and abort the whole job, including the confirmation deletes. A `begin ... exception` is not needed; a tiny note in the comment is enough, or filter with a regex first.

**L-4. Hourly cron changes a documented schedule in two places only.** `0011-13` spec table was updated; `context/architecture.md` and the 29 test were checked and are consistent. No action beyond confirming no other doc says `17 3 * * *`.

### Checked and fine

- Trigger order: `outbox_events_guard` (payload immutable) fires before `outbox_strip_token`, so the update that sets `status = 'done'` passes the guard and the token is dropped after it. Matches the existing D192 pgTAP ordering assertion.
- Only `pending` rows are ended, so claimed rows and the lease path are untouched; a pending retry row past `send_until` is correctly ended (`email_context` would answer `stale` anyway). Rows without `send_until` (queue failure rows) and other kinds are left alone.
- Ended rows satisfy `outbox_events_*` checks (`last_error` 'stale' is short; `done_at` set; `next_attempt_at` cleared).
- `create or replace` keeps the revoke list identical; `revoke ... from service_role` re-run is idempotent; `cron.schedule` replaces the named job.
- SQL regex `[<>"'',;()\[\]\\]` and JS `/[<>"',;()[\]\\]/` match the same set. `z.email()` accepts an apostrophe, so the new `refine` is what makes the unit test pass; the case "o'brien" is covered. The refine has no message, so the form shows the generic email error, which is fine.
- `email_confirmations.email` copies from `profiles`, so the new check covers it.
- pgTAP 46: plan(15) matches the 15 assertions; the profile columns used match test 29; the error text for `23514` is the standard PostgreSQL message.
- Relay test covers "alert once per run" and "no alert when the database says email_off". `lib/relay` importing `lib/observability/alert` has precedent (`agreement.ts`, `drain.ts`).

## Recommended before merge

1. M-1: check the cloud for offending addresses (or null them in the migration) and say so in the PR body.
2. L-1: one line in the tracker that the alert needs a queued mail to fire.

## Follow up (author, 2026-12-15)

The `slice-reviewer` and `security-reviewer` (Opus) agreed: fix then ship, no vulnerability.

- **M-1 (all three reviews): fixed.** A read only count on the cloud found no stored address that breaks the check, so `profiles_email_plain` is now added validated. If one appears before the push, the push fails and nothing changes; no profile can freeze.
- **Claimed rows whose lease ran out (slice, security): fixed.** The housekeeping also ends them as `stale` and drops the token; pgTAP 46 covers it.
- **Per character tests (slice, security): fixed.** pgTAP 46 inserts each of the eleven characters alone and expects `profiles_email_plain`; the unit test checks the same eleven against `ContactEmailSchema`.
- **Region on the alert (slice, security): fixed.** `email_driver_off` carries the claimed row's region.
- **Spec (slice): fixed.** R-9 in spec 0011-13 carries a dated R18 amendment.
- **L-1 and the security Low on lost mail:** accepted; the alert needs a queued mail and the mail ends `email_off`. S43 sets the driver before the switch (written in the spec amendment and the tracker).
- **L-2:** accepted (local console noise only). **L-3:** accepted (writers always store a timestamp; the partial index limits the update to email rows).
