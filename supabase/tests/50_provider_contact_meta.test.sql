-- R20 G-3 (docs/reviews/2026-11-20-feat-15-provider-history-security.md): a meta test over every provider facing
-- function. A provider who applied and was picked, but has not paid, calls each one; none may return a contact key or
-- carry the customer's or another provider's name, phone or address anywhere in its answer (rule 2). The coverage
-- check fails when a new provider_* or my_provider_* function is callable by signed in users without being listed here
-- or in the named exemptions, so a new reader cannot skip this test.
--
-- Run: supabase test db

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(9);

SET CONSTRAINTS ALL IMMEDIATE;

CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000005000' || p)::uuid $$;

CREATE FUNCTION pg_temp.as_user(p_user text) RETURNS text LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', jsonb_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated', 'aal', 'aal2')::text, true) $$;

-- ── fixtures ───────────────────────────────────────────────────────────────
-- c1 the customer, a1 the picked provider, a2 another applicant. Distinctive names, phones and streets, so any leak
-- shows up in a plain text search of an answer.
INSERT INTO auth.users (id, aud, role, phone, phone_confirmed_at, email)
SELECT pg_temp.u(c), 'authenticated', 'authenticated', p, now(), e
  FROM (VALUES ('c1', '905559500011', 'zumrut.gizli@example.com'), ('a1', '905559500022', NULL),
               ('a2', '905559500033', 'oteki.usta@example.com')) AS t(c, p, e);
INSERT INTO public.profiles (id, role, region, phone, full_name, locale)
SELECT pg_temp.u(c), r, 'TR', '+' || p, n, 'en'
  FROM (VALUES ('c1', 'customer', '905559500011', 'Zümrüt Gizlisoyad'), ('a1', 'provider', '905559500022', 'Seçilen Usta'),
               ('a2', 'provider', '905559500033', 'Ötekiusta Saklıad')) AS t(c, r, p, n);
UPDATE public.providers SET status = 'approved', approved_at = now(), approved_name = 'Usta'
 WHERE id IN (pg_temp.u('a1'), pg_temp.u('a2'));
INSERT INTO public.service_categories (id, region, name, active) VALUES (pg_temp.u('ca'), 'TR', '{"tr": "Elli"}', true);
INSERT INTO public.services (id, category_id, region, name, hours_min, hours_max, active)
VALUES (pg_temp.u('51'), pg_temp.u('ca'), 'TR', '{"tr": "Temizlik", "en": "Cleaning"}', 1, 2, true);
INSERT INTO public.zones (id, region, name, multiplier, active) VALUES (pg_temp.u('21'), 'TR', '{"tr": "Moda"}', 1.00, true);
INSERT INTO public.provider_services (provider_id, service_id, region)
SELECT pg_temp.u(p), pg_temp.u('51'), 'TR' FROM unnest(ARRAY['a1', 'a2']) p;
INSERT INTO public.provider_zones (provider_id, zone_id, region)
SELECT pg_temp.u(p), pg_temp.u('21'), 'TR' FROM unnest(ARRAY['a1', 'a2']) p;
INSERT INTO public.provider_availability (provider_id, region, work_days, start_hour, end_hour)
SELECT pg_temp.u(p), 'TR', ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[], 0, 24 FROM unnest(ARRAY['a1', 'a2']) p;

-- e1: picked a1, not paid. e2: open, in a1's feed. Both carry the customer's street.
INSERT INTO public.requests (id, region, customer_id, client_key, service_id, zone_id, answers, questions_snapshot,
  pricing_snapshot, fixed_price, commission_amount, cash_due, currency, scheduled_start_at, scheduled_end_at)
SELECT pg_temp.u(r), 'TR', pg_temp.u('c1'), gen_random_uuid(), pg_temp.u('51'), pg_temp.u('21'), '{}', '[]',
  '{"rounding_minor": 100}', 100000, 10000, 90000, 'TRY', now() + interval '3 days', now() + interval '3 days 2 hours'
  FROM unnest(ARRAY['e1', 'e2']) r;
INSERT INTO public.request_addresses (request_id, region, customer_id, line)
SELECT pg_temp.u(r), 'TR', pg_temp.u('c1'), 'Gizlisokak Caddesi 77' FROM unnest(ARRAY['e1', 'e2']) r;
INSERT INTO public.applications (id, region, request_id, provider_id, message)
VALUES (pg_temp.u('b1'), 'TR', pg_temp.u('e1'), pg_temp.u('a1'), 'An offer for the contact meta test, long enough.'),
       (pg_temp.u('b2'), 'TR', pg_temp.u('e1'), pg_temp.u('a2'), 'Another offer for the contact meta test, also long.');
ALTER TABLE public.applications DISABLE TRIGGER applications_guard;
UPDATE public.applications SET status = 'SELECTED', provider_fee_amount = 5000, provider_fee_kind = 'fixed' WHERE id = pg_temp.u('b1');
ALTER TABLE public.applications ENABLE TRIGGER applications_guard;
ALTER TABLE public.requests DISABLE TRIGGER USER;
UPDATE public.requests SET status = 'SELECTED', selected_application_id = pg_temp.u('b1'), selected_at = now(),
       payment_deadline = now() + interval '1 day' WHERE id = pg_temp.u('e1');
ALTER TABLE public.requests ENABLE TRIGGER USER;

-- ── the calls ──────────────────────────────────────────────────────────────
-- Every provider facing reader, called as a1. A refusal is recorded as its error, so it is visible, not skipped.
CREATE TEMP TABLE answers (fn text PRIMARY KEY, answer jsonb, err text);
CREATE FUNCTION pg_temp.run(p_fn text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v jsonb;
BEGIN
  PERFORM pg_temp.as_user('a1');
  BEGIN
    EXECUTE 'SELECT to_jsonb((' || p_sql || '))' INTO v;
    INSERT INTO answers VALUES (p_fn, v, NULL);
  EXCEPTION WHEN others THEN
    INSERT INTO answers VALUES (p_fn, NULL, sqlerrm);
  END;
END $$;

SELECT pg_temp.run('provider_setup', 'public.provider_setup()');
SELECT pg_temp.run('provider_feed', 'public.provider_feed(NULL, NULL, NULL, NULL, NULL, NULL, NULL)');
SELECT pg_temp.run('provider_request', format('public.provider_request(%L)', pg_temp.u('e1')));
SELECT pg_temp.run('provider_request:open', format('public.provider_request(%L)', pg_temp.u('e2')));
SELECT pg_temp.run('provider_applications', 'public.provider_applications(NULL, NULL)');
SELECT pg_temp.run('provider_home_counts', 'public.provider_home_counts()');
SELECT pg_temp.run('provider_jobs', 'public.provider_jobs(''applied'', NULL, NULL)');
SELECT pg_temp.run('provider_jobs:chosen', 'public.provider_jobs(''chosen'', NULL, NULL)');
SELECT pg_temp.run('provider_jobs:active', 'public.provider_jobs(''active'', NULL, NULL)');
SELECT pg_temp.run('provider_jobs:done', 'public.provider_jobs(''done'', NULL, NULL)');
SELECT pg_temp.run('provider_history', 'public.provider_history(date_trunc(''month'', now())::date)');
SELECT pg_temp.run('my_provider_rating', 'public.my_provider_rating()');
SELECT pg_temp.run('my_provider_quality', 'public.my_provider_quality()');
SELECT pg_temp.run('my_report', format('public.my_report(%L)', pg_temp.u('e1')));
SELECT pg_temp.run('my_warning', 'public.my_warning()');
SELECT pg_temp.run('my_agreement', format('public.my_agreement(%L)', pg_temp.u('e1')));
SELECT pg_temp.run('request_close_info', format('public.request_close_info(%L)', pg_temp.u('e1')));
SELECT pg_temp.run('request_contacts', format('public.request_contacts(%L)', pg_temp.u('e1')));

-- ── coverage ───────────────────────────────────────────────────────────────
-- Exempt, each for a stated reason: provider_can_apply, provider_standing and provider_required_types are helpers that
-- return a flag, a status or a list of document types; provider_fee_for returns an amount; provider_may_store returns
-- a flag; provider_cancel_job is a write; my_provider_address returns the caller's own address.
SELECT is(
  (SELECT string_agg(p.proname, ',' ORDER BY p.proname)
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (p.proname LIKE 'provider\_%' OR p.proname LIKE 'my\_provider\_%')
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND p.proname NOT IN ('provider_can_apply', 'provider_standing', 'provider_required_types', 'provider_fee_for',
                            'provider_may_store', 'provider_cancel_job', 'my_provider_address')
      AND p.proname NOT IN (SELECT split_part(fn, ':', 1) FROM answers)),
  NULL,
  'R20 G-3: every provider facing reader callable by signed in users is called here or named as exempt');

-- ── the fixture is real, so the checks below are not vacuous ─────────────
SELECT is(
  (SELECT string_agg(fn, ',' ORDER BY fn) FROM answers
    WHERE err IS NOT NULL
      AND fn IN ('provider_setup', 'provider_feed', 'provider_request', 'provider_request:open', 'provider_applications',
                 'provider_home_counts', 'provider_jobs', 'provider_jobs:chosen', 'provider_jobs:active', 'provider_jobs:done',
                 'provider_history', 'my_provider_rating', 'my_provider_quality', 'my_warning')),
  NULL, 'every reader answered the picked provider (none refused)');
SELECT ok((SELECT answer::text FROM answers WHERE fn = 'provider_feed') LIKE '%' || pg_temp.u('e2') || '%',
  'the feed shows the open request, so its answer is real');
SELECT ok((SELECT answer::text FROM answers WHERE fn = 'provider_request') LIKE '%' || pg_temp.u('e1') || '%',
  'the picked job reads back, so its answer is real');
SELECT ok((SELECT answer::text FROM answers WHERE fn = 'provider_applications') LIKE '%' || pg_temp.u('b1') || '%',
  'My applications lists the provider''s own offer');

-- ── no contact anywhere ────────────────────────────────────────────────────
-- Keys, at any depth. `note` is left out on purpose: provider_setup returns each service's catalog note (admin text);
-- the customer's job notes go out as `notes`, through the contact scanner (04, 06).
SELECT is(
  (SELECT string_agg(DISTINCT a.fn || ':' || k, ',' ORDER BY a.fn || ':' || k)
     FROM answers a
     CROSS JOIN LATERAL jsonb_path_query(a.answer, 'lax $.**') AS o(v)
     CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(o.v) = 'object' THEN o.v ELSE '{}'::jsonb END) AS k
    WHERE k IN ('full_name', 'phone', 'street', 'address', 'district', 'email', 'line')),
  NULL, 'R20 G-3: no provider facing answer carries a contact key before both have paid');
SELECT is(
  (SELECT string_agg(fn, ',' ORDER BY fn) FROM answers
    WHERE coalesce(answer::text, '') || coalesce(err, '')
          ~* '(Zümrüt|Gizlisoyad|5559500011|555 950 00 11|Gizlisokak|zumrut\.gizli)'),
  NULL, 'rule 2: the customer''s name, phone, email and street appear in no answer before both have paid');
SELECT is(
  (SELECT string_agg(fn, ',' ORDER BY fn) FROM answers
    WHERE coalesce(answer::text, '') || coalesce(err, '')
          ~* ('(Ötekiusta|Saklıad|5559500033|555 950 00 33|oteki\.usta|' || pg_temp.u('b2') || ')')),
  NULL, 'rule 2: no provider reads another provider''s name, phone, email or offer');
SELECT is((SELECT coalesce(err, answer::text) FROM answers WHERE fn = 'request_contacts'), 'not_found',
  'the contact door itself stays shut until both fees are paid');

SELECT * FROM finish();
ROLLBACK;
