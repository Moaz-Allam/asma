# Security review: feat/r29-mfa-guard (PR #105), 2026-12-17

Reviewer: the `security-reviewer` agent, fresh context, read only. Scope: R29 (D248), the admin sign in follow ups
S21-2, S21-3, S21-4 of `2026-12-16-feat-21-launch-hardening-security.md`.

| Id | Severity | Finding | Outcome |
| --- | --- | --- | --- |
| R29-1 | Major | `mfa_record(p_ok)` trusted the caller: a direct `mfa_record(true)` on an `aal1` session wiped the count. | **Fixed.** Replaced by `mfa_attempt()` and `mfa_clear()`; the clear needs an `aal2` token; pgTAP 52 proves an `aal1` call clears nothing. |
| R29-2 | Major | A direct call to Auth's verify endpoint is never counted, and `is_admin()` trusts any `aal2` token, so the "lock" does not bind Auth. | **Accepted, documented.** Without the Teams plan hook nothing on our side can count Auth's own verify. D248, the runbook and R29 now call it a cap on our own pages; S21-2 stays open for the hook. A session bound door was weighed: a guesser who gets a right code straight from Auth could still register through it, so it adds little. |
| R29-3 | Minor | Check, verify, record was not atomic: parallel submits all passed the check. | **Fixed.** `mfa_attempt()` reserves the try before Auth sees it, under a per user advisory lock. |
| R29-4 | Minor | A factor enrolled before `promote_to_admin` survived the promotion. | **Fixed.** The promotion drops the account's factors and sessions; pgTAP 52. |
| R29-5 | Minor | Anyone signed in could write failure rows; the step up counted rate limit and network errors as wrong codes. | **Fixed.** Admins only, pruned to 15 minutes (at most 5 rows); the step up reports other Auth errors as a fault (unit test). |
| R29-6 | Likely | Removing a stray factor left the stealing session alive, and nobody heard of it. | **Fixed.** `retention_end_sessions` (service role, never an admin) runs first; `stray_factor_removed` alert. |
| R29-7 | Likely | The clear after a right code may not carry the new `aal2` token in the server action. | **Accepted.** If it does not, tries simply expire after 15 minutes; to check on production at the owner's next admin sign in (`mfa_attempts` empty afterwards). |
| R29-8 | Info | A lock by a password holder keeps the admin out of `/admin/security`. | **Documented** in the runbook: clear `mfa_attempts`, change the password. |

Verdict after fixes: ship.
