# Security review: feat/r17-refund-retry (PR #107, D249)

2026-12-17, `security-reviewer` agent (read only), on the first push. Verdict: block, fixed in the second push.

| # | Severity | Finding | Fix |
| --- | --- | --- | --- |
| R17-1 | Critical | `fee_refunds_guard` compares the whole row except status, psp_refund_id and finished_at, so every write to `fail_cause` and `retries` raised `fee_refund_immutable` (the backfill, the give up, the retry, done by hand) | The guard exempts both; `retries` moves only by one, failed to queued. pgTAP 27 tampers with it |
| R17-2 | Major | `outbox_health` still called `mark_refund_failed` without the row, so the heartbeat could fail a refund with a retry in flight; a second retry could then run two refunds at once | `outbox_health` passes the row and returns `stale_refund_rows`; a call without a row is stale once retried. pgTAP 27 sweeps two old rows after a second retry |
| R17-3 | Major | A late success on a failed refund kept `fail_cause` and broke `fee_refunds_fail_cause_failed` | `apply_fee_refunded` clears the cause |
| R17-4 | Minor | Nothing stopped two live relay rows for one refund | `admin_retry_refund` refuses `invalid_state` while a row is pending or claimed; a queued refund is a replay only after a retry. pgTAP 27 |
| R17-5 | Minor | A stale give up still paged `refund_failed` | The drain and the heartbeat skip stale rows; unit tests |
| R17-6 | Minor | "Refused" read as safe to refund by hand | The cause and retry text say the refund may already be on the card; check the panel first |
| R17-7 | Missing guard | `lib/db/database.types.ts` stale for the three functions | Edited by hand (no local Docker); a CI check that `db:types` matches stays a follow up |

Checked and sound (reviewer): the outbox key scheme, the lock order (request, fee, refund), the ledger journal key on both
paths, the iyzico driver's read first refund, grants (`mark_refund_failed` service role only; the two admin functions
check `is_admin()`), the audit row, no PII, the retry cap.
