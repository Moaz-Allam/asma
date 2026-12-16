# iyzico down

Signs: card pages do not open (`psp_bad_response`, `psp_not_configured`), checkouts end as failed, refunds retry.

## Check

1. iyzico's status page and their merchant support channel.
2. Sentry: the `lib/psp` errors and their codes. A timeout (15 seconds a call) or 5xx is iyzico; a 4xx with an error
   code may be our keys (rotate-secret.md) or an account limit.

## What happens on its own

- A checkout that cannot open fails and the customer or provider can press Pay again later.
- Refunds and verifications stay in the outbox and retry with back off; `relay_stalled` fires only if the queue
  itself stops.
- Pay windows keep running. If iyzico is down long enough that windows expire, the usual rules apply (a provider who
  misses the window loses the pick; the customer re-picks without paying again).

## If it lasts hours

Turn `payments_enabled` off for Turkey (the SQL in ledger-unbalanced.md) so nobody starts a payment that cannot finish. Turn it back on when iyzico
answers again. Note both times in the decision log, and consider extending deadlines for affected requests from the
admin request page (one extension per pick or request).
