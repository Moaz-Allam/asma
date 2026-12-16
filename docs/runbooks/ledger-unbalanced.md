# Ledger unbalanced

Alert `ledger_unbalanced`: `ledger_check` found an imbalance. The record is `<region>:<check>:<ref>`.

Every journal is balanced when it is posted (a trigger refuses an unbalanced one), so this alert means something
outside the posting functions changed data, or a check found a fee or refund whose journal is missing.

## Check

Run in the SQL editor of the production project:

```sql
begin;
set local request.jwt.claims = '{"role": "service_role"}';
select public.ledger_check('TR');
rollback;
```

The answer lists the totals per currency and account and each imbalance with its reference.

## Fix

1. Stop taking money while it is unclear: turn payments off for the region (there is no settings page for it; the
   owner runs this in the SQL editor):
   `update public.platform_settings set value = 'false', updated_at = now() where region = 'TR' and key = 'payments_enabled';`
   Pay buttons then refuse; nothing already paid is lost. `'true'` turns them back on.
2. Find the reference: a journal id, a fee or a refund. Compare it with the iyzico panel.
3. The correction is a new posting, never an edit or a delete (rule 5). Decide it with the owner, record it in the
   decision log, then turn payments back on.
