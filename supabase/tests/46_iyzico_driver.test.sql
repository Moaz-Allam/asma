-- Position 08b, spec 0011-08b (D234, D239): the iyzico driver's database needs.
--
-- checkout_context gives the relay the payer's sign in phone (O-2) and keeps its one grant (service_role only);
-- my_checkout gives each payer the attempt's own currency and region (D234) for a commission and a provider fee, and
-- still refuses a stranger, the other party and anon.
--
-- Run: supabase test db

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(14);

SET CONSTRAINTS ALL IMMEDIATE;

-- ── ids ──────────────────────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000004600' || p)::uuid $$;
CREATE FUNCTION pg_temp.r(p integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000004670' || lpad(p::text, 2, '0'))::uuid $$;
CREATE FUNCTION pg_temp.app(p integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000004680' || lpad(p::text, 2, '0'))::uuid $$;

-- ── fixtures ─────────────────────────────────────────────────────────────────
-- c1 the customer (no email), c2 a stranger, a1 the chosen provider.
INSERT INTO auth.users (id, aud, role, phone, phone_confirmed_at)
SELECT pg_temp.u(c), 'authenticated', 'authenticated', p, now()
  FROM (VALUES ('c1', '905559460001'), ('c2', '905559460002'), ('a1', '905559460003')) AS t(c, p);
INSERT INTO public.profiles (id, role, region, phone, full_name, locale, email)
SELECT pg_temp.u(c), r, 'TR', '+' || p, n, 'tr', e
  FROM (VALUES ('c1', 'customer', '905559460001', 'Ece Müşteri', NULL),
               ('c2', 'customer', '905559460002', 'Can Yabancı', NULL),
               ('a1', 'provider', '905559460003', 'Ayşe Usta', 'ayse@example.test')) AS t(c, r, p, n, e);
UPDATE public.providers SET status = 'approved', approved_at = now(), approved_name = 'Ayşe Usta' WHERE id = pg_temp.u('a1');
INSERT INTO public.service_categories (id, region, name, active) VALUES (pg_temp.u('ca'), 'TR', '{"tr": "Ev"}', true);
INSERT INTO public.services (id, category_id, region, name, hours_min, hours_max, active)
VALUES (pg_temp.u('51'), pg_temp.u('ca'), 'TR', '{"tr": "Temizlik"}', 1, 2, true);
INSERT INTO public.zones (id, region, name, multiplier, active) VALUES (pg_temp.u('21'), 'TR', '{"tr": "Moda"}', 1.00, true);
UPDATE public.platform_settings SET value = 'true' WHERE region = 'TR' AND key = 'payments_enabled';

CREATE FUNCTION pg_temp.as_user(p_user text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated', 'aal', 'aal2')::text, true) $$;
-- A statement run as a signed in user (or anon): its first column as text, the refusal code, or the SQLSTATE.
CREATE FUNCTION pg_temp.call_as(p_user text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  PERFORM set_config('request.jwt.claims',
                     CASE WHEN p_user = 'anon' THEN '{"role": "anon"}'
                          ELSE jsonb_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated', 'aal', 'aal2')::text END, true);
  EXECUTE format('SET LOCAL ROLE %I', CASE WHEN p_user = 'anon' THEN 'anon' ELSE 'authenticated' END);
  BEGIN
    EXECUTE p_sql INTO v;
  EXCEPTION
    WHEN raise_exception THEN v := sqlerrm;
    WHEN others THEN v := sqlstate;
  END;
  RESET ROLE;
  RETURN v;
END $$;

-- A request of c1 with a1's offer chosen; the commission attempt started, then paid; the provider fee attempt started.
INSERT INTO public.requests (id, region, customer_id, client_key, service_id, zone_id, answers, questions_snapshot,
  pricing_snapshot, fixed_price, commission_amount, cash_due, currency, scheduled_start_at, scheduled_end_at)
VALUES (pg_temp.r(1), 'TR', pg_temp.u('c1'), gen_random_uuid(), pg_temp.u('51'), pg_temp.u('21'), '{}', '[]',
  '{"rounding_minor": 100}', 100000, 10000, 90000, 'TRY', now() + interval '3 days', now() + interval '3 days 2 hours');
INSERT INTO public.request_addresses (request_id, region, customer_id, line)
VALUES (pg_temp.r(1), 'TR', pg_temp.u('c1'), 'Moda Cad. No 5');
INSERT INTO public.applications (id, region, request_id, provider_id, message)
VALUES (pg_temp.app(1), 'TR', pg_temp.r(1), pg_temp.u('a1'), 'An offer for the iyzico driver tests, long enough.');

CREATE TEMP TABLE att (kind text PRIMARY KEY, id uuid NOT NULL);
GRANT SELECT ON att TO authenticated, anon;
SELECT pg_temp.as_user('c1');
SELECT public.choose_provider(pg_temp.r(1), pg_temp.app(1), 'draft-2');
INSERT INTO att SELECT 'commission', (public.pay_commission(pg_temp.r(1), 'tr', NULL, 'draft-2') ->> 'attempt_id')::uuid;

-- ══ O-2: checkout_context gives the relay the payer's sign in phone ═════════
SELECT is(public.checkout_context((SELECT id FROM att WHERE kind = 'commission')) ->> 'phone', '+905559460001',
  'O-2: checkout_context gives the payer''s sign in phone');
SELECT ok((public.checkout_context((SELECT id FROM att WHERE kind = 'commission')) ? 'email')
          AND public.checkout_context((SELECT id FROM att WHERE kind = 'commission')) ->> 'email' IS NULL,
  'O-2: a payer with no email gives a null email (the driver falls back)');
SELECT is(public.checkout_context((SELECT id FROM att WHERE kind = 'commission')) ->> 'full_name', 'Ece Müşteri',
  'checkout_context keeps its earlier fields');
SELECT is(pg_temp.call_as('c1', format('SELECT public.checkout_context(%L)::text', (SELECT id FROM att WHERE kind = 'commission'))),
  '42501', 'checkout_context: the payer cannot call it');
SELECT is(pg_temp.call_as('anon', format('SELECT public.checkout_context(%L)::text', (SELECT id FROM att WHERE kind = 'commission'))),
  '42501', 'checkout_context: anon cannot call it');
SELECT ok(has_function_privilege('service_role', 'public.checkout_context(uuid)', 'EXECUTE')
          AND NOT has_function_privilege('authenticated', 'public.checkout_context(uuid)', 'EXECUTE')
          AND NOT has_function_privilege('anon', 'public.checkout_context(uuid)', 'EXECUTE'),
  'checkout_context: service_role only');

-- ══ D234: my_checkout gives the attempt's currency and region ═══════════════
SELECT is(pg_temp.call_as('c1', format('SELECT jsonb_build_array(x ->> %L, x ->> %L, x ->> %L)::text FROM public.my_checkout(%L) x',
                                       'currency', 'region', 'fee_kind', (SELECT id FROM att WHERE kind = 'commission'))),
  '["TRY", "TR", "commission"]', 'D234: my_checkout gives the customer the commission''s currency and region');
SELECT is(pg_temp.call_as('c2', format('SELECT public.my_checkout(%L)::text', (SELECT id FROM att WHERE kind = 'commission'))),
  'not_found', 'D234: a stranger still gets not_found');
SELECT is(pg_temp.call_as('a1', format('SELECT public.my_checkout(%L)::text', (SELECT id FROM att WHERE kind = 'commission'))),
  'not_found', 'D234: the provider cannot read the customer''s attempt');
SELECT is(pg_temp.call_as('anon', format('SELECT public.my_checkout(%L)::text', (SELECT id FROM att WHERE kind = 'commission'))),
  '42501', 'D234: anon cannot call my_checkout');

-- The commission paid, then the provider fee attempt.
SELECT public.apply_fee_paid((SELECT id FROM public.fee_payments WHERE request_id = pg_temp.r(1) AND kind = 'commission'),
                             (SELECT id FROM att WHERE kind = 'commission'), 'pay-46-c1', 10000, 'TRY', 0);
SELECT pg_temp.as_user('a1');
INSERT INTO att SELECT 'provider_fee', (public.pay_provider_fee(pg_temp.app(1), 'tr', NULL, 'draft-2') ->> 'attempt_id')::uuid;

SELECT is(pg_temp.call_as('a1', format('SELECT jsonb_build_array(x ->> %L, x ->> %L, x ->> %L)::text FROM public.my_checkout(%L) x',
                                       'currency', 'region', 'fee_kind', (SELECT id FROM att WHERE kind = 'provider_fee'))),
  '["TRY", "TR", "provider_fee"]', 'D234: my_checkout gives the provider the provider fee''s currency and region');
SELECT is(pg_temp.call_as('c1', format('SELECT public.my_checkout(%L)::text', (SELECT id FROM att WHERE kind = 'provider_fee'))),
  'not_found', 'D234: the customer cannot read the provider''s attempt');
SELECT is(public.checkout_context((SELECT id FROM att WHERE kind = 'provider_fee')) ->> 'phone', '+905559460003',
  'O-2: checkout_context gives the provider''s own phone on a provider fee');
SELECT ok(has_function_privilege('authenticated', 'public.my_checkout(uuid)', 'EXECUTE')
          AND NOT has_function_privilege('anon', 'public.my_checkout(uuid)', 'EXECUTE'),
  'my_checkout: authenticated only');

SELECT * FROM finish();
ROLLBACK;
