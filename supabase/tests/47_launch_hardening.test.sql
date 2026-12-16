-- Position 21, spec 0011-21 (D240): launch hardening.
--
-- AC-1: is_admin() is true only on an aal2 token of an admin profile. An aal1 admin (password or code only, no
-- authenticator app step) is refused by every admin function and reads no admin rows through any admin policy; no
-- policy decides admin power from the token's app_metadata. R21: the two new count functions refuse everyone but an
-- aal2 admin, and the new indexes exist.
--
-- Run: supabase test db

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(31);

SET CONSTRAINTS ALL IMMEDIATE;

CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000004700' || p)::uuid $$;

-- c1 a customer, ad an admin.
INSERT INTO auth.users (id, aud, role, phone, phone_confirmed_at)
SELECT pg_temp.u(c), 'authenticated', 'authenticated', p, now()
  FROM (VALUES ('c1', '905559470001'), ('ad', '905559470002')) AS t(c, p);
INSERT INTO public.profiles (id, role, region, phone, full_name, locale)
SELECT pg_temp.u(c), r, 'TR', '+' || p, n, 'tr'
  FROM (VALUES ('c1', 'customer', '905559470001', 'Sertleştirme Müşteri'),
               ('ad', 'admin', '905559470002', 'Yönetici')) AS t(c, r, p, n);
INSERT INTO public.audit_log (actor_id, action, entity_type, entity_id, region)
VALUES (pg_temp.u('ad'), 'test.row', 'tests', '47', 'TR');

-- Runs p_sql as p_user (or anon) with the given aal claim ('none' leaves it out); returns the first column as text,
-- the exception message, or the SQLSTATE.
CREATE FUNCTION pg_temp.call_as(p_user text, p_aal text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
  v_claims jsonb;
BEGIN
  IF p_user <> 'anon' THEN
    v_claims := jsonb_build_object('sub', pg_temp.u(p_user), 'role', 'authenticated');
  END IF;
  IF p_user <> 'anon' AND p_aal <> 'none' THEN
    v_claims := v_claims || jsonb_build_object('aal', p_aal);
  END IF;
  PERFORM set_config('request.jwt.claims',
                     CASE WHEN p_user = 'anon' THEN '{"role": "anon"}' ELSE v_claims::text END, true);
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

-- ── 1. is_admin() ────────────────────────────────────────────────────────────
SELECT is(pg_temp.call_as('ad', 'aal2', 'SELECT public.is_admin()::text'), 'true', 'an aal2 admin is admin');
SELECT is(pg_temp.call_as('ad', 'aal1', 'SELECT public.is_admin()::text'), 'false', 'an aal1 admin is not admin');
SELECT is(pg_temp.call_as('ad', 'none', 'SELECT public.is_admin()::text'), 'false', 'a token with no aal is not admin');
SELECT is(pg_temp.call_as('ad', 'AAL2', 'SELECT public.is_admin()::text'), 'false', 'the aal match is exact');
SELECT is(pg_temp.call_as('c1', 'aal2', 'SELECT public.is_admin()::text'), 'false', 'an aal2 customer is not admin');

-- ── 2. Every admin function refuses an aal1 admin ────────────────────────────
-- Each admin_* function an authenticated user may call, called with NULL arguments as an aal1 admin, must answer
-- 'forbidden' (every one checks is_admin() first). The list names any that does not.
CREATE FUNCTION pg_temp.admin_functions_not_refusing() RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE
  f record;
  v_sql text;
  v_out text;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname,
           (SELECT string_agg('NULL::' || format_type(t, NULL), ', ' ORDER BY o)
              FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS a(t, o)) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname LIKE 'admin\_%'
       -- A storage read check: it answers false, never raises; tested on its own below.
       AND p.proname <> 'admin_may_read'
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  LOOP
    v_sql := format('SELECT public.%I(%s)::text', f.proname, coalesce(f.args, ''));
    v_out := pg_temp.call_as('ad', 'aal1', v_sql);
    IF v_out IS DISTINCT FROM 'forbidden' THEN
      RETURN NEXT f.proname || ' -> ' || coalesce(v_out, 'null');
    END IF;
  END LOOP;
END $$;

SELECT ok((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname LIKE 'admin\_%') >= 25,
          'the admin function sweep covers the admin functions (25 or more)');
SELECT is_empty($$ SELECT * FROM pg_temp.admin_functions_not_refusing() $$,
                'every admin_* function refuses an aal1 admin with forbidden');
SELECT is(pg_temp.call_as('ad', 'aal1', 'SELECT public.admin_may_read(NULL::uuid, NULL::text)::text'), 'false',
          'admin_may_read answers false to an aal1 admin, so no admin document link is signed');
SELECT is(pg_temp.call_as('ad', 'aal1', 'SELECT public.handle_report(NULL::uuid, NULL::text, NULL::text, NULL::uuid, NULL::text)::text'), 'forbidden',
          'handle_report refuses an aal1 admin');
SELECT is(pg_temp.call_as('ad', 'aal1', 'SELECT public.publish_pricing_formula(NULL::uuid, NULL::integer, NULL::bigint, NULL::jsonb)::text'), 'forbidden',
          'publish_pricing_formula refuses an aal1 admin');

-- Every other function an authenticated user may call whose body asks is_admin() (slice and security reviews): called
-- with NULL arguments as an aal1 admin, each answers 'forbidden', or 'false' for a storage read check
-- (agreement_read_allowed, report_photo_allowed; admin_may_read is proved for aal1 on its own above).
CREATE FUNCTION pg_temp.is_admin_callers_not_refusing() RETURNS SETOF text LANGUAGE plpgsql AS $$
DECLARE
  f record;
  v_out text;
BEGIN
  FOR f IN
    SELECT p.proname,
           (SELECT string_agg('NULL::' || format_type(t, NULL), ', ' ORDER BY o)
              FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY AS a(t, o)) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prosrc LIKE '%is_admin()%'
       AND p.proname <> 'is_admin'
       AND p.prokind = 'f'
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  LOOP
    v_out := pg_temp.call_as('ad', 'aal1', format('SELECT public.%I(%s)::text', f.proname, coalesce(f.args, '')));
    IF v_out IS NULL OR v_out NOT IN ('forbidden', 'false') THEN
      RETURN NEXT f.proname || ' -> ' || coalesce(v_out, 'null');
    END IF;
  END LOOP;
END $$;

SELECT ok((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prosrc LIKE '%is_admin()%' AND p.proname NOT LIKE 'admin\_%'
              AND has_function_privilege('authenticated', p.oid, 'EXECUTE')) >= 8,
          'the is_admin() sweep reaches beyond the admin_* names (8 or more)');
SELECT is_empty($$ SELECT * FROM pg_temp.is_admin_callers_not_refusing() $$,
  'every function that asks is_admin() refuses an aal1 admin (forbidden, or false for a read check)');

-- ── 3. Every admin policy refuses an aal1 admin ──────────────────────────────
SELECT is_empty(
  $$ SELECT schemaname || '.' || tablename || '.' || policyname FROM pg_policies
      WHERE coalesce(qual, '') || coalesce(with_check, '') LIKE '%app_metadata%' $$,
  'no policy decides admin power from the token''s app_metadata (all go through is_admin())');
SELECT is_empty(
  $$ SELECT schemaname || '.' || tablename || '.' || policyname FROM pg_policies
      WHERE coalesce(qual, '') || coalesce(with_check, '') ~ '''admin''' $$,
  'no policy (public or storage) compares a role with ''admin'' itself: admin power is only is_admin(), so aal2');
SELECT is(pg_temp.call_as('ad', 'aal1', 'SELECT count(*)::text FROM public.profiles'), '1',
          'an aal1 admin reads only their own profile');
SELECT ok(pg_temp.call_as('ad', 'aal2', 'SELECT count(*)::text FROM public.profiles')::integer >= 2,
          'an aal2 admin reads every profile');
SELECT is(pg_temp.call_as('ad', 'aal1', 'SELECT count(*)::text FROM public.audit_log'), '0',
          'an aal1 admin reads no audit row');
SELECT ok(pg_temp.call_as('ad', 'aal2', 'SELECT count(*)::text FROM public.audit_log')::integer >= 1,
          'an aal2 admin reads the audit log');
SELECT is(pg_temp.call_as('ad', 'aal1',
          $$ WITH x AS (UPDATE public.platform_settings SET value = value WHERE region = 'TR' RETURNING 1)
             SELECT count(*)::text FROM x $$), '0',
          'an aal1 admin changes no platform setting');
SELECT is(pg_temp.call_as('ad', 'aal1', 'SELECT count(*)::text FROM public.providers'), '0',
          'an aal1 admin reads no provider row');

-- ── 4. R21: the two count functions ──────────────────────────────────────────
SELECT is(pg_temp.call_as('ad', 'aal2', 'SELECT public.admin_flags_open_count()::text'), '0',
          'admin_flags_open_count answers an aal2 admin');
SELECT is(pg_temp.call_as('c1', 'aal2', 'SELECT public.admin_flags_open_count()::text'), 'forbidden',
          'admin_flags_open_count refuses a customer');
SELECT is(pg_temp.call_as('anon', 'none', 'SELECT public.admin_flags_open_count()::text'), '42501',
          'admin_flags_open_count is not granted to anon');
SELECT is(pg_temp.call_as('ad', 'aal2', 'SELECT public.admin_address_views_last_hour()::text'), '0',
          'admin_address_views_last_hour starts at 0');
INSERT INTO public.audit_log (actor_id, action, entity_type, entity_id, region)
VALUES (pg_temp.u('ad'), 'request.address_viewed', 'requests', '47', 'TR'),
       (pg_temp.u('ad'), 'request.address_viewed', 'requests', '47', 'TR'),
       (pg_temp.u('c1'), 'request.address_viewed', 'requests', '47', 'TR');
UPDATE public.audit_log SET created_at = now() - interval '2 hours'
 WHERE id = (SELECT max(id) FROM public.audit_log WHERE actor_id = pg_temp.u('ad') AND action = 'request.address_viewed');
SELECT is(pg_temp.call_as('ad', 'aal2', 'SELECT public.admin_address_views_last_hour()::text'), '1',
          'admin_address_views_last_hour counts only the caller''s views of the last hour');
SELECT is(pg_temp.call_as('c1', 'aal2', 'SELECT public.admin_address_views_last_hour()::text'), 'forbidden',
          'admin_address_views_last_hour refuses a customer');

-- ── 5. Indexes ───────────────────────────────────────────────────────────────
SELECT has_index('public', 'ledger_entries', 'ledger_entries_created_idx', 'ledger_entries(created_at) is indexed (R21 I-3)');
SELECT has_index('public', 'applications', 'applications_provider_region_idx',
                 'applications(provider_id, region) covers its foreign key');

-- ── 6. An admin's auth email, for the authenticator app (D243) ─────────────
-- Last: it makes c1 an admin.
SELECT lives_ok($$ SELECT public.promote_to_admin('+905559470001') $$, 'promote_to_admin runs on a phone only user');
SELECT is((SELECT email FROM auth.users WHERE id = pg_temp.u('c1')), 'admin-905559470001@aldebyani.invalid',
          'a promoted admin gets the unreachable auth email Auth needs to enrol an app');
SELECT is((SELECT email_confirmed_at FROM auth.users WHERE id = pg_temp.u('c1')), NULL,
          'the address is never confirmed, so it signs nobody in');

SELECT * FROM finish();
ROLLBACK;
