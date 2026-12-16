# Security review: position 21, launch hardening (PR #80)

2026-12-16 · `security-reviewer` agent (STRIDE, read only) on `git diff origin/master..HEAD` of
`feat/21-launch-hardening`. Spec 0011-21 AC-7. The findings were folded in the same branch; each has an outcome below.

## Scope

The admin second step (Supabase Auth MFA, TOTP, `aal2` in `guardPage`, `requireRole('admin')` and `is_admin()`),
migration `20261210090000_launch_hardening`, the carry overs (R19 F-6, R21, R24 (3), R25, R26 (1), R27), the deployment
ref check, the runbooks; and the launch surfaces again: the reveal, the fees, the PSP callbacks, storage.

## Confirmed

| Id | Sev | Finding | Outcome |
| --- | --- | --- | --- |
| S21-1 | Major | `docs/runbooks/wipe-test-data.md` ran `npx supabase db reset --linked`. `config.toml` turns seeding on, so the reset would run `supabase/seed.sql` on production: payments and mail on for TR, and the Vault secret `fake_psp_allowed = 'true'`, the one fence that stops a fake payment from booking a real fee (then `unlocked_at` and the reveal with no money). | **Fixed.** The runbook resets with `--no-seed`, checks first that `fake_psp_allowed` is absent and the two settings match S17, resets the relay's Vault secrets, and lists every public table for the counts. |

## Likely issues

| Id | Sev | Finding | Outcome |
| --- | --- | --- | --- |
| S21-2 | Minor | No app level lock on wrong TOTP codes; only Auth's per IP limit. | **Follow up** (R29): Supabase's MFA verification attempt hook, lock a factor after 5 failures in 15 minutes. Named in the runbook. |
| S21-3 | Minor | TOTP is on for every role. A stolen customer session can enrol a factor, and a code reset (aal1) cannot then change the password. | **Follow up** (R29): the same hook refuses verification unless the profile is an admin. |
| S21-4 | Minor | An enrolled admin cannot change or reset the password from the account page: Auth needs `aal2` for a password change once MFA is on (confirmed in GoTrue `user.go`, `UserUpdate`), and the page re-signs in at `aal1`. | **Documented** in `admin-authenticator.md` (the owner resets it); a step up on the account page is R29. |
| S21-5 | Minor | An `aal2` session lasts as long as its refresh token. | **Follow up** (R29, after launch): require the TOTP `amr` time to be at most 12 hours old, in `adminSecondStep` and `is_admin()`. |
| S21-6 | Minor | The first factor enrolled wins; an admin nobody enrolled can be claimed by whoever holds the first factor, silently. | **Fixed.** `confirmEnrolmentAction` raises `admin_factor_enrolled` (Sentry alert, the admin's id), tested; the runbook lists and prunes admins before the merge and has each real admin enrol with the owner. |
| S21-7 | Info | Untested Auth behaviour: no enrol or unenrol at aal1 once a factor is verified; "verifying signs out other sessions". | **Checked** against GoTrue `mfa.go`: `validateFactors` refuses a new factor at aal1 when one is verified (`insufficient_aal`), and unenrol of a verified factor needs aal2. The sign out claim was wrong and is removed from the runbook. |

## Missing guardrails

| Id | Sev | Finding | Outcome |
| --- | --- | --- | --- |
| S21-8 | Minor | The recovery runbook deleted the factors before signing the admin out and changing the password. | **Fixed.** Sign out and new password first, then delete the factors, then enrol with the owner present; the runbook notes that an issued token keeps `aal2` until it expires. |
| S21-9 | Info | Until the migration is pushed, the database accepts admin tokens without the second step. Same as before the PR. | **Accepted.** The runbook's step 4 reads `is_admin()` back. A health check on the function body is R29. |
| S21-10 | Info | pgTAP 47 swept only `admin_*` names. | **Fixed.** It now also calls every function an authenticated user may run whose body asks `is_admin()` (handle_report, suspend_provider, log_document_view, log_report_photo_view, the pricing pair, ledger_check, the two read checks) as an aal1 admin, and checks that no policy compares a role with `'admin'` itself. |
| S21-11 | Info | A guard test that a runbook never contains `db reset --linked` without `--no-seed`. | **Follow up** (R29). |

## Checked and sound

- No admin page, route handler or action is reachable at aal1: every admin page calls `guardPage(['admin'])`, the
  security page `guardAdminSecurity()`, `/api/admin/revenue` `requireRole('admin')`; `admin_first_step` is named only
  by the three actions in `actions/admin-security.ts` (now a meta test).
- `is_admin()`: security definer, empty `search_path`, `authenticated` only, `aal = 'aal2'` and `profiles.role =
  'admin'`. The storage checks (`admin_may_read`, `report_photo_allowed`, `agreement_read_allowed`) go through it.
- The `aal` claim is verified (`getClaims` checks the signature or falls back to `getUser`) and fails closed.
- The first step actions refuse non-admins; enrolment refuses when a factor is verified; `confirmEnrolment` takes a
  factor id only from the caller's own list.
- The launch surfaces (reveal, fee ids only, webhook signature then queue, server to server verification, the card
  page allowlist, the relay secret compared in constant time, private buckets) are unchanged and sound.

## AC-7 defaults

- **D128** (admin signed link 60 s): keep. The audit window and now `aal2` are the controls.
- **D98** (no per phone code cap in the app): keep out of the app; set a Twilio Verify per phone limit (10 a day) and a
  spend alert, console only owner steps (R29).

## Verdict

Fix then ship. S21-1 and S21-6 are fixed in this branch; no code finding blocks the merge.
