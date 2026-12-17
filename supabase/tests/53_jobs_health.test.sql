-- R16 S11-3, R17 S12-3, R13 S10 (migration 20270105090000_jobs_health): the grants of jobs_health and its list of
-- disabled money triggers. The stuck auto close is asserted in 25, the stuck expiry in 27, where their jobs exist.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(7);

SELECT ok(has_function_privilege('service_role', 'public.jobs_health()', 'execute'), 'the relay (service role) calls it');
SELECT ok(NOT has_function_privilege('authenticated', 'public.jobs_health()', 'execute'), 'no signed in user does');
SELECT ok(NOT has_function_privilege('anon', 'public.jobs_health()', 'execute'), 'nor anon');
SELECT is(public.jobs_health() -> 'disabled_money_triggers', '[]'::jsonb, 'S10: no money trigger is disabled');

ALTER TABLE public.fee_payments DISABLE TRIGGER fee_payments_guard;
SELECT is(public.jobs_health() -> 'disabled_money_triggers', '["fee_payments.fee_payments_guard"]'::jsonb,
  'S10: a disabled guard on a money table is named');
ALTER TABLE public.fee_payments ENABLE TRIGGER fee_payments_guard;
SELECT is(public.jobs_health() -> 'disabled_money_triggers', '[]'::jsonb, 'S10: and not once it is back on');
ALTER TABLE public.ledger_entries ENABLE REPLICA TRIGGER ledger_entries_append_only;
SELECT is(public.jobs_health() -> 'disabled_money_triggers', '["ledger_entries.ledger_entries_append_only"]'::jsonb,
  'CD-3: a trigger set to fire only on a replica is named too');
ALTER TABLE public.ledger_entries ENABLE TRIGGER ledger_entries_append_only;

SELECT * FROM finish();
ROLLBACK;
