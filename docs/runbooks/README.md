# Runbooks

Spec 0011-21 AC-4. One page per incident or owner task. Each page says what you see, what to check, and what to do,
in that order. Commands run in the Supabase SQL editor of the right project (check the project ref at the top of
the dashboard first) or in a terminal logged in to the owner's accounts.

| Page | When |
| --- | --- |
| [admin-authenticator.md](admin-authenticator.md) | First admin enrolment, the deploy order of the two step sign in, a lost phone |
| [relay-stalled.md](relay-stalled.md) | Alert `relay_stalled` or `outbox_failed` |
| [refund-failed.md](refund-failed.md) | Alert `refund_failed`; a refund done by hand in the iyzico panel |
| [reconcile-mismatch.md](reconcile-mismatch.md) | Alert `reconcile_mismatch` or `late_payment_refunded` |
| [ledger-unbalanced.md](ledger-unbalanced.md) | Alert `ledger_unbalanced` |
| [iyzico-down.md](iyzico-down.md) | Card pages fail to open, `psp_bad_response` alerts |
| [resend-down.md](resend-down.md) | Mail not arriving, `email` outbox rows failing |
| [sms-blocked.md](sms-blocked.md) | Sign in codes not arriving in Turkey (R7) |
| [rotate-secret.md](rotate-secret.md) | Rotating the iyzico, relay, Resend or Sentry secrets |
| [restore.md](restore.md) | Restoring a backup, and the restore drill (AC-3) |
| [wipe-test-data.md](wipe-test-data.md) | Removing test data from production before launch (AC-8) |
| [staging.md](staging.md) | The staging project plan (AC-2, S34) |
| [hostinger.md](hostinger.md) | How the live site builds and deploys on Hostinger, and how to roll back |

Shared rules:

- Never run ad hoc SQL that changes money tables (`fee_payments`, `fee_refunds`, `ledger_*`, `checkout_attempts`).
  Money moves only through the database functions the app and the relay call; a correction is a new posting.
- `ledger_entries` and `ratings` are append only. Nothing here deletes from them, except the pre launch wipe.
- Write what you did, when, and why in the decision log (`context/progress-tracker.md`) after any incident.
