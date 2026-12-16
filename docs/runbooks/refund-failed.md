# Refund failed, and refund by hand

Alert `refund_failed`: a fee refund ran out of tries (the record is the `fee_refunds` id). The refund row is
`failed`; no money moved at the gateway for it, or iyzico answered something the driver could not read.

## Check

1. Admin console, `/tr/admin/requests/<request id>`: the Refunds section shows the failed refund and its fee.
2. In the iyzico merchant panel, find the payment by the fee's `psp_payment_id` and look at its refunds.

## Fix

- **iyzico shows no refund:** do the refund in the iyzico panel for the exact amount on the refund row. Then, on the
  admin request page, press "Mark refund done" on that refund and write what you did. This records it as
  `done_by_hand` and posts the ledger journal; it never calls iyzico.
- **iyzico shows the refund done:** only press "Mark refund done" with a note. Never refund twice.
- **A different amount at iyzico:** stop. That is a `reconcile_mismatch` (reconcile-mismatch.md).

After the reveal no fee is refunded automatically. Admin may refund by hand on the request page with a recorded reason
(`admin_refund_fee`, one refund per fee).
