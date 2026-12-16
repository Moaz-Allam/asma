# Code and slice review: position 21, launch hardening (PR #80)

2026-12-16 · `/check review` on Sonnet (fresh context, a different model from the author) and the `slice-reviewer`
agent, on `git diff origin/master..HEAD` of `feat/21-launch-hardening`. Neither ran the code; CI runs pgTAP and e2e.
Folded in the same branch; each finding has an outcome.

## Code review (Sonnet)

| Id | Sev | Finding | Outcome |
| --- | --- | --- | --- |
| R-1 | Major (uncertain) | Can an aal1 session enrol a second factor through Auth directly? | **Not a bug.** GoTrue `validateFactors` refuses a new factor at aal1 once one is verified (`insufficient_aal`). |
| R-2 | Major | Between the deploy and the migration push, `admin_flags_open_count` and `admin_address_views_last_hour` do not exist: a Sentry event per admin render. | **Fixed.** PGRST202 or 42883 counts 0 (flags) or skips (views) without a report; tested. |
| R-3 | Minor (uncertain) | `getClaims` may cost a second Auth round trip with a symmetric JWT secret. | **Owner check** (R29): confirm the cloud project uses asymmetric signing keys. |
| R-4 | Minor | The comment says the redirect keeps the asked page; it does not. | **Fixed** (comment); a `next` path is R29. |
| R-5 | Minor | Any 422 read as a wrong code. | **Fixed.** Only the three MFA codes; a test proves another 422 is `action_failed`. |
| R-6 | Minor | `ratings_application_idx` redundant beside the new composite. | **Fixed.** Dropped in the migration. The `applications` FK indexes stay: they answer the advisor and the admin reads. |
| R-7 | Minor | The address alert fired on every view past 20 in the hour. | **Fixed.** Raised once, as the count reaches 20; tested. |
| R-8 | Minor (uncertain) | The photo could change between the first bytes check and the link. | **Not a bug.** `report_photos_storage_guard` refuses every update and delete in `report-photos`. |
| R-9 | Minor | The strict schema meta test checked the top level only and passed unknown types. | **Fixed.** It walks every shape, array, record, tuple, union, intersection, pipe and wrapper; an unknown type fails; it asserts it saw more than 30 actions. All nested objects were already strict. |
| R-10 | Minor | `passAdminSecondStep` branches on `isVisible()` without waiting; two workers could share a code. | **Accepted.** The page renders the button server side before hydration, and each spec signs in its own admin phone. Revisit if CI flakes. |
| R-11 | Nit | "Verifying signs out other sessions" is unproved. | **Fixed.** Removed. |
| R-12 | Nit | An issued token keeps `aal2` after the factor is deleted. | **Fixed.** Said in the runbook; recovery signs out first. |
| R-13 | Nit | `'admin' in quality` throws on null. | **Fixed.** |

## Slice review

| Sev | Finding | Outcome |
| --- | --- | --- |
| Critical | The wipe runbook's `db reset --linked` runs the local seed on production and opens the fake payment fence. | **Fixed** (see the security review, S21-1). |
| Major | The pgTAP 47 sweep missed admin functions not named `admin_*`; the policy check sampled 5 tables. | **Fixed.** Every function asking `is_admin()` is called at aal1; no policy compares a role with `'admin'`. |
| Major | Any admin account nobody enrolled can be claimed with its first factor (demo admins exist in the cloud). | **Fixed in the runbook** (list and prune admins before the merge, enrol with the owner) plus the `admin_factor_enrolled` alert. |
| Major | AC-3 (restore drill), AC-5 (load script, explain plans), AC-6 (retention jobs) not built. | **Named as launch blockers** in the PR and the report; R29. |
| Minor | The wipe check counted 12 tables. | **Fixed.** It lists every public table. |
| Minor | The `ADMIN_SECURITY_PATH` comment. | **Fixed.** |
| Minor | No meta test pins `admin_first_step` to the three actions. | **Fixed.** |
| Minor | No comments on the two new functions. | **Fixed.** |
| Minor | `SUPABASE_STAGING_REF` and `SUPABASE_PRODUCTION_REF` are not in `lib/env.ts` or the env table. | **Accepted.** They are read only by `lib/deployment.ts` (as `VERCEL_ENV` is), and are in its requirement list with their reasons; the code standards table gains them. |
| Minor | A custom Supabase domain gives a null ref and passes. | **Accepted**, documented in `staging.md`. |
| Minor | `/admin/security` formats the enrol date in the server's time zone. | **Follow up** (R29), cosmetic. |
| Minor | An aal1 admin still sees their own notices. | **Accepted.** Notices hold ids and render the reader's own rows only; nothing admin wide. |
| Minor | A wrong code is tested only in enrol mode. | **Follow up** (R29). |
| Minor | The spec is not amended for D240 and D242; the build plan row still says spec accepted. | **Owed** to `/architect` and `/sync` after the merge (R29). |
| Minor | The tracker said pgTAP 47 proves every admin function and policy. | **True now** (the sweep was widened). |
| Minor | `requests/[id]/loading.tsx` came from the restyle merge. | **Removed** (master never had it). CI proved it harmful: a loading boundary streams the page, so `notFound()` for another customer's request answered 200, not 404 (post-request e2e). |

## Acceptance

AC-1 met in code (the push and the first enrolment are owner steps); AC-2 code only (S34); AC-4 met; AC-7 met (the
security review above); AC-3, AC-5, AC-6 not built; AC-8 to AC-10 owner steps.

## Verdict

Fix then merge. Everything above marked Fixed is in the branch.
