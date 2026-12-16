# Reconcile mismatch, late payment refunded

- `reconcile_mismatch`: a verified PSP fact differs from ours (echoed ids, amount, currency, the PSP's cut, a refund
  of another amount, or a day not finished). The record is the fee or refund id, or `<region>:<day>:unfinished`.
- `late_payment_refunded`: a payment arrived after its window closed; the database booked it as late and queued its
  refund. Usually nothing to do: check the refund completes (refund-failed.md if not).

## Check

1. The record id: open its request in the admin console (`/tr/admin/requests/<id>`; for a fee or refund id, find the
   request with `select request_id from public.fee_payments where id = '<id>'` or the same on `fee_refunds`).
2. Compare with the iyzico merchant panel: the payment, its amount, its refunds, the settlement day.
3. For a `<region>:<day>:unfinished` record, the daily reconcile could not finish that day; it retries every 10
   minutes between 00:00 and 01:50. One alert after 02:00 means iyzico's reporting service did not answer.

## Fix

- Our record is right and iyzico's is wrong: open a ticket with iyzico, attach the payment id.
- iyzico is right: the money tables are never edited by hand. Write down the difference, and decide the correction
  with the owner as a new posting (a new spec item if no function exists for it). Record it in the decision log.
