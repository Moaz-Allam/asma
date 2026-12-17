# Refund failed, and refund by hand

Alert `refund_failed`: a fee refund ran out of tries (the record is the `fee_refunds` id). The refund row is
`failed` with a cause (D249): **refused** (iyzico said no on the last try, after its report showed no refund) or
**unknown** (no answer, an unreadable answer, or a fault after the call: the money may have moved). Either way, a
refund may already be on the card under iyzico's reporting lag.

## Check

1. Admin console, `/tr/admin/requests/<request id>`: the Refunds section shows the failed refund and its fee.
2. In the iyzico merchant panel, find the payment by the fee's `psp_payment_id` and look at its refunds.

## Fix

1. **Retry first** (D249): on the admin request page press "Retry the refund" with a note. The relay tries again and
   reads the payment's refunds before refunding, so a refund that already landed is found and recorded, never made
   twice. At most 5 retries. "Record as refunded by hand" appears only after a retry.
2. If the retry fails too:
   - **iyzico shows no refund:** do the refund in the iyzico panel for the exact amount on the refund row. Then press
     "Record as refunded by hand" and write what you did. This records it as `done_by_hand` and posts the ledger
     journal; it never calls iyzico.
   - **iyzico shows the refund done:** only record it by hand with a note. Never refund twice.
- **A different amount at iyzico:** stop. That is a `reconcile_mismatch` (reconcile-mismatch.md).

After the reveal no fee is refunded automatically. Admin may refund by hand on the request page with a recorded reason
(`admin_refund_fee`, one refund per fee).
