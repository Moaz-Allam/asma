-- Carry overs B (migration 20261231090000_carry_overs_b): R20's two money guards and R12 S4's digit fold.
--
-- A provider fee row must charge the fee frozen on its pick; a fee refund never exceeds its fee or changes its
-- currency; a late refund is untouched; a missing parent still answers with the foreign key's code.
-- contact_normalise folds the digits of every decimal script, and has_contact_info catches a phone written in them.
--
-- Run: supabase test db

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(21);

SET CONSTRAINTS ALL IMMEDIATE;

CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000004800' || p)::uuid $$;

-- ── fixtures: c1 a customer, a1 a provider, one request with one pick, its fee frozen at 5000 ────────
INSERT INTO auth.users (id, aud, role, phone, phone_confirmed_at)
SELECT pg_temp.u(c), 'authenticated', 'authenticated', p, now()
  FROM (VALUES ('c1', '905559480001'), ('a1', '905559480002')) AS t(c, p);
INSERT INTO public.profiles (id, role, region, phone, full_name, locale)
SELECT pg_temp.u(c), r, 'TR', '+' || p, n, 'en'
  FROM (VALUES ('c1', 'customer', '905559480001', 'Kırk Sekiz'), ('a1', 'provider', '905559480002', 'Usta Kırk')) AS t(c, r, p, n);
UPDATE public.providers SET status = 'approved', approved_at = now(), approved_name = 'Usta' WHERE id = pg_temp.u('a1');
INSERT INTO public.service_categories (id, region, name, active) VALUES (pg_temp.u('ca'), 'TR', '{"tr": "Kırk"}', true);
INSERT INTO public.services (id, category_id, region, name, hours_min, hours_max, active)
VALUES (pg_temp.u('51'), pg_temp.u('ca'), 'TR', '{"tr": "Temizlik"}', 1, 2, true);
INSERT INTO public.zones (id, region, name, multiplier, active) VALUES (pg_temp.u('21'), 'TR', '{"tr": "Moda"}', 1.00, true);
INSERT INTO public.requests (id, region, customer_id, client_key, service_id, zone_id, answers, questions_snapshot,
  pricing_snapshot, fixed_price, commission_amount, cash_due, currency, scheduled_start_at, scheduled_end_at)
VALUES (pg_temp.u('e1'), 'TR', pg_temp.u('c1'), gen_random_uuid(), pg_temp.u('51'), pg_temp.u('21'), '{}', '[]',
  '{"rounding_minor": 100}', 100000, 10000, 90000, 'TRY', now() + interval '3 days', now() + interval '3 days 2 hours');
INSERT INTO public.applications (id, region, request_id, provider_id, message)
VALUES (pg_temp.u('b1'), 'TR', pg_temp.u('e1'), pg_temp.u('a1'), 'An offer for the carry over tests, long enough.');
ALTER TABLE public.applications DISABLE TRIGGER applications_guard;
UPDATE public.applications SET status = 'SELECTED', provider_fee_amount = 5000, provider_fee_kind = 'fixed' WHERE id = pg_temp.u('b1');
ALTER TABLE public.applications ENABLE TRIGGER applications_guard;

-- ── R20 a: the provider fee row charges the frozen fee ─────────────────────────────
SELECT throws_ok(
  $$ INSERT INTO public.fee_payments (region, request_id, kind, payer_id, provider_id, application_id, amount, currency)
     VALUES ('TR', pg_temp.u('e1'), 'provider_fee', pg_temp.u('a1'), pg_temp.u('a1'), pg_temp.u('b1'), 4999, 'TRY') $$,
  'P0001', 'fee_amount_mismatch', 'R20: a provider fee row below the frozen fee is refused, even as postgres');
SELECT throws_ok(
  $$ INSERT INTO public.fee_payments (region, request_id, kind, payer_id, provider_id, application_id, amount, currency)
     VALUES ('TR', pg_temp.u('e1'), 'provider_fee', pg_temp.u('a1'), pg_temp.u('a1'), pg_temp.u('b1'), 5001, 'TRY') $$,
  'P0001', 'fee_amount_mismatch', 'R20: and above it');
SELECT throws_ok(
  $$ INSERT INTO public.fee_payments (region, request_id, kind, payer_id, provider_id, application_id, amount, currency)
     VALUES ('TR', pg_temp.u('e1'), 'provider_fee', pg_temp.u('a1'), pg_temp.u('a1'), pg_temp.u('b1'), 5000, 'SAR') $$,
  'P0001', 'fee_amount_mismatch', 'R20: the frozen fee in another currency than the request is refused');
SELECT throws_ok(
  $$ INSERT INTO public.fee_payments (region, request_id, kind, payer_id, provider_id, amount, currency)
     VALUES ('TR', pg_temp.u('e1'), 'provider_fee', pg_temp.u('a1'), pg_temp.u('a1'), 1, 'TRY') $$,
  '23514', NULL, 'R20: a provider fee with no application still fails on the pick check');
SELECT lives_ok(
  $$ INSERT INTO public.fee_payments (id, region, request_id, kind, payer_id, provider_id, application_id, amount, currency)
     VALUES (pg_temp.u('f1'), 'TR', pg_temp.u('e1'), 'provider_fee', pg_temp.u('a1'), pg_temp.u('a1'), pg_temp.u('b1'), 5000, 'TRY') $$,
  'R20: the frozen fee is written');
SELECT lives_ok(
  $$ INSERT INTO public.fee_payments (id, region, request_id, kind, payer_id, amount, currency)
     VALUES (pg_temp.u('f2'), 'TR', pg_temp.u('e1'), 'commission', pg_temp.u('c1'), 10000, 'TRY') $$,
  'R20: a commission row is not the provider fee guard''s');
UPDATE public.fee_payments SET status = 'paid', psp_payment_id = 'pay-48-1', psp_fee_amount = 0, paid_at = now()
 WHERE id = pg_temp.u('f1');

-- ── R20 b: a fee refund never exceeds its fee ────────────────────────────────────
SELECT throws_ok(
  $$ INSERT INTO public.fee_refunds (region, request_id, kind, fee_payment_id, psp_payment_id, amount, currency, reason)
     VALUES ('TR', pg_temp.u('e1'), 'fee', pg_temp.u('f1'), 'pay-48-1', 5001, 'TRY', 'admin_refund') $$,
  'P0001', 'refund_exceeds_fee', 'R20: a refund above the fee is refused, even as postgres');
SELECT throws_ok(
  $$ INSERT INTO public.fee_refunds (region, request_id, kind, fee_payment_id, psp_payment_id, amount, currency, reason)
     VALUES ('TR', pg_temp.u('e1'), 'fee', pg_temp.u('f1'), 'pay-48-1', 5000, 'SAR', 'admin_refund') $$,
  'P0001', 'refund_exceeds_fee', 'R20: a refund in another currency is refused');
SELECT throws_ok(
  $$ INSERT INTO public.fee_refunds (region, request_id, kind, fee_payment_id, psp_payment_id, amount, currency, reason)
     VALUES ('TR', pg_temp.u('e1'), 'fee', gen_random_uuid(), 'pay-48-x', 1, 'TRY', 'admin_refund') $$,
  '23503', NULL, 'R20: an unknown fee still fails on the foreign key');
SELECT lives_ok(
  $$ INSERT INTO public.fee_refunds (region, request_id, kind, fee_payment_id, psp_payment_id, amount, currency, reason)
     VALUES ('TR', pg_temp.u('e1'), 'fee', pg_temp.u('f1'), 'pay-48-1', 5000, 'TRY', 'admin_refund') $$,
  'R20: the whole fee can be refunded');
SELECT lives_ok(
  $$ INSERT INTO public.fee_refunds (region, request_id, kind, psp_payment_id, amount, currency, reason)
     VALUES ('TR', pg_temp.u('e1'), 'late', 'pay-48-late', 999999, 'TRY', 'late_payment') $$,
  'R20: a late refund has no fee to compare with');

-- ── the guards themselves ─────────────────────────────────────────────────────
SELECT ok(EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fee_payments_amount_guard' AND tgenabled = 'O'
                    AND tgrelid = 'public.fee_payments'::regclass), 'R20: the fee row guard is on');
SELECT ok(EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fee_refunds_amount_guard' AND tgenabled = 'O'
                    AND tgrelid = 'public.fee_refunds'::regclass), 'R20: the refund guard is on');
SELECT ok(NOT has_function_privilege('authenticated', 'public.fee_payments_amount_guard()', 'EXECUTE')
          AND NOT has_function_privilege('authenticated', 'public.fee_refunds_amount_guard()', 'EXECUTE'),
  'R20: neither guard is callable through the API');

-- ── R12 S4: every decimal digit script folds ──────────────────────────────────
SELECT is(public.contact_normalise('०५५५१२३४५६७'), '05551234567', 'R12: Devanagari digits fold');
SELECT is(public.contact_normalise('๐๕๕๕๑๒๓๔๕๖๗'), '05551234567', 'R12: Thai digits fold');
SELECT is(public.contact_normalise('០៥៥៥១២៣៤៥៦៧'), '05551234567', 'R12: Khmer digits fold');
SELECT is(public.contact_normalise('٠٥٥٥۱۲۳'), '0555123', 'R12: Arabic Indic and Persian still fold');
SELECT ok(public.has_contact_info('ara beni ०५५५१२३४५६७'), 'R12: a phone in Devanagari is caught');
SELECT ok(public.has_contact_info('numaram 0৫௫5 ၁၂၃၄၅၆၇'), 'R12: a phone mixing four scripts is caught');
SELECT ok(NOT has_function_privilege('authenticated', 'public.contact_normalise(text)', 'EXECUTE'),
  'R12: the normaliser stays off the API');

SELECT * FROM finish();
ROLLBACK;
