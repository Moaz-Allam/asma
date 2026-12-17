-- R29 (D248): the wrong authenticator code lock (mfa_failures, mfa_locked, mfa_record) and the retention task's list
-- of app factors on accounts that are not admins.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(17);

CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000005200' || p)::uuid $$;

CREATE FUNCTION pg_temp.as_user(p_user uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    coalesce(jsonb_build_object('sub', p_user, 'role', 'authenticated'), jsonb_build_object('role', 'authenticated'))::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO v;
    v := coalesce(v, 'none');
  EXCEPTION
    WHEN raise_exception THEN v := sqlerrm;
    WHEN others THEN v := sqlstate;
  END;
  RESET ROLE;
  RETURN v;
END $$;

CREATE FUNCTION pg_temp.as_aal2(p_user uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql INTO v;
    v := coalesce(v, 'none');
  EXCEPTION
    WHEN raise_exception THEN v := sqlerrm;
    WHEN others THEN v := sqlstate;
  END;
  RESET ROLE;
  RETURN v;
END $$;

CREATE FUNCTION pg_temp.as_anon(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  SET LOCAL ROLE anon;
  BEGIN
    EXECUTE p_sql INTO v;
    v := coalesce(v, 'none');
  EXCEPTION
    WHEN others THEN v := sqlstate;
  END;
  RESET ROLE;
  RETURN v;
END $$;

INSERT INTO auth.users (id, aud, role, phone, phone_confirmed_at, created_at, updated_at)
SELECT pg_temp.u(c), 'authenticated', 'authenticated', p, now(), now(), now()
  FROM (VALUES ('c1', '905559520001'), ('ad', '905559520002')) v(c, p);
INSERT INTO public.profiles (id, role, region, phone, full_name, locale)
SELECT pg_temp.u(c), r, 'TR', '+' || p, n, 'en'
  FROM (VALUES ('c1', 'customer', '905559520001', 'Elli İki'), ('ad', 'admin', '905559520002', 'Yönetici İki')) v(c, r, p, n);

-- ══ The table is closed to the API ══════════════════════════════════════════════
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.mfa_failures'::regclass), 'RLS is on for mfa_failures');
SELECT is(pg_temp.as_user(pg_temp.u('c1'), 'SELECT count(*)::text FROM public.mfa_failures'), '42501',
  'a signed in user cannot read mfa_failures');
SELECT is(pg_temp.as_user(pg_temp.u('c1'), format('INSERT INTO public.mfa_failures (user_id) VALUES (%L) RETURNING 1', pg_temp.u('ad'))),
  '42501', 'a signed in user cannot write a failure for anyone');
SELECT is(pg_temp.as_anon('SELECT public.mfa_locked()::text'), '42501', 'anon cannot ask mfa_locked');
SELECT is(pg_temp.as_anon('SELECT public.mfa_record(false)::text'), '42501', 'anon cannot call mfa_record');

-- ══ Five wrong codes in 15 minutes lock ═════════════════════════════════════════
SELECT is(pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_locked()::text'), 'false', 'no failures, not locked');
SELECT is(pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_record(false)::text'), 'false', 'wrong code 1');
SELECT pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_record(false)::text') FROM generate_series(1, 3);
SELECT is(pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_locked()::text'), 'false', 'four wrong codes do not lock');
SELECT is(pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_record(false)::text'), 'true', 'the fifth wrong code locks');
SELECT is(pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_locked()::text'), 'false', 'another account is not locked');

-- ══ A right code clears; a script cannot grow the table; old failures age out ═══
SELECT is(pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_record(true)::text'), 'true',
  'a direct call on an aal1 token cannot clear the lock');
SELECT is(pg_temp.as_aal2(pg_temp.u('c1'), 'SELECT public.mfa_record(true)::text'), 'false', 'a right code (aal2) clears the lock');
SELECT is((SELECT count(*)::int FROM public.mfa_failures WHERE user_id = pg_temp.u('c1')), 0, 'and the failures go');
SELECT pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_record(false)::text') FROM generate_series(1, 30);
SELECT is((SELECT count(*)::int FROM public.mfa_failures WHERE user_id = pg_temp.u('c1')), 20,
  'at most 20 failures are kept a quarter hour');
INSERT INTO public.mfa_failures (user_id, failed_at) SELECT pg_temp.u('ad'), now() - interval '20 minutes' FROM generate_series(1, 6);
SELECT is(pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_locked()::text'), 'false', 'failures older than 15 minutes do not count');
SELECT is(pg_temp.as_user(NULL, 'SELECT public.mfa_record(false)::text'), 'validation_failed', 'no signed in user, no record');

-- ══ The retention task lists app factors of accounts that are not admins ════════
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
VALUES (pg_temp.u('f1'), pg_temp.u('c1'), 'customer app', 'totp', 'verified', now(), now()),
       (pg_temp.u('f2'), pg_temp.u('ad'), 'admin app', 'totp', 'verified', now(), now());
SELECT ok(public.retention_candidates(1000) -> 'factors' @> jsonb_build_array(jsonb_build_object('id', pg_temp.u('f1'), 'user_id', pg_temp.u('c1')))
          AND NOT (public.retention_candidates(1000) -> 'factors' @> jsonb_build_array(jsonb_build_object('id', pg_temp.u('f2'), 'user_id', pg_temp.u('ad')))),
  'a customer''s app factor is listed for removal; the admin''s is kept');

SELECT * FROM finish();
ROLLBACK;
