-- R29 (D248): the authenticator code cap (mfa_attempts, mfa_attempt, mfa_clear), the retention task's stray factors
-- and their sessions, and a promotion that drops older factors and sessions.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(20);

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
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.mfa_attempts'::regclass), 'RLS is on for mfa_attempts');
SELECT is(pg_temp.as_user(pg_temp.u('ad'), 'SELECT count(*)::text FROM public.mfa_attempts'), '42501',
  'a signed in user cannot read mfa_attempts');
SELECT is(pg_temp.as_user(pg_temp.u('ad'), format('DELETE FROM public.mfa_attempts WHERE user_id = %L RETURNING 1', pg_temp.u('ad'))),
  '42501', 'a signed in user cannot delete tries');
SELECT is(pg_temp.as_anon('SELECT public.mfa_attempt()::text'), '42501', 'anon cannot call mfa_attempt');
SELECT is(pg_temp.as_anon('SELECT public.mfa_clear()::text'), '42501', 'anon cannot call mfa_clear');
SELECT is(pg_temp.as_user(pg_temp.u('c1'), 'SELECT public.mfa_attempt()::text'), 'forbidden', 'a customer has no tries to count');
SELECT is(pg_temp.as_user(NULL, 'SELECT public.mfa_attempt()::text'), 'validation_failed', 'no signed in user, no try');

-- ══ Five tries in 15 minutes, counted before Auth ═══════════════════════════════
SELECT is(pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_attempt()::text'), 'true', 'try 1 may go to Auth');
SELECT pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_attempt()::text') FROM generate_series(1, 3);
SELECT is(pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_attempt()::text'), 'true', 'try 5 may go to Auth');
SELECT is(pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_attempt()::text'), 'false', 'try 6 is refused');
SELECT is((SELECT count(*)::int FROM public.mfa_attempts WHERE user_id = pg_temp.u('ad')), 5, 'a refused try is not stored');

-- ══ Only a right code (aal2) clears ═════════════════════════════════════════════
SELECT pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_clear()::text');
SELECT is((SELECT count(*)::int FROM public.mfa_attempts WHERE user_id = pg_temp.u('ad')), 5,
  'a direct call on an aal1 token clears nothing');
SELECT pg_temp.as_aal2(pg_temp.u('ad'), 'SELECT public.mfa_clear()::text');
SELECT is((SELECT count(*)::int FROM public.mfa_attempts WHERE user_id = pg_temp.u('ad')), 0, 'a right code (aal2) clears');

-- ══ Old tries age out ═══════════════════════════════════════════════════════════
INSERT INTO public.mfa_attempts (user_id, region, attempted_at) SELECT pg_temp.u('ad'), 'TR', now() - interval '20 minutes' FROM generate_series(1, 6);
SELECT is(pg_temp.as_user(pg_temp.u('ad'), 'SELECT public.mfa_attempt()::text'), 'true', 'tries older than 15 minutes do not count');
SELECT is((SELECT count(*)::int FROM public.mfa_attempts WHERE user_id = pg_temp.u('ad')), 1, 'and are pruned');

-- ══ Stray factors: listed, sessions ended, never an admin's ═════════════════════
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
VALUES (pg_temp.u('f1'), pg_temp.u('c1'), 'customer app', 'totp', 'verified', now(), now()),
       (pg_temp.u('f2'), pg_temp.u('ad'), 'admin app', 'totp', 'verified', now(), now());
INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
VALUES (pg_temp.u('e1'), pg_temp.u('c1'), now(), now()), (pg_temp.u('e2'), pg_temp.u('ad'), now(), now());
SELECT ok(public.retention_candidates(1000) -> 'factors' @> jsonb_build_array(jsonb_build_object('id', pg_temp.u('f1'), 'user_id', pg_temp.u('c1')))
          AND NOT (public.retention_candidates(1000) -> 'factors' @> jsonb_build_array(jsonb_build_object('id', pg_temp.u('f2'), 'user_id', pg_temp.u('ad')))),
  'a customer''s app factor is listed for removal; the admin''s is kept');
SELECT ok(NOT has_function_privilege('authenticated', 'public.retention_end_sessions(uuid)', 'EXECUTE')
          AND has_function_privilege('service_role', 'public.retention_end_sessions(uuid)', 'EXECUTE'),
  'only the relay may end sessions');
SELECT is(public.retention_end_sessions(pg_temp.u('ad')), 0, 'an admin''s sessions are never ended');
SELECT is(public.retention_end_sessions(pg_temp.u('c1')), 1, 'the customer''s sessions end');

-- ══ A promotion drops older factors and sessions ════════════════════════════════
SELECT public.promote_to_admin('+905559520001');
SELECT ok(NOT EXISTS (SELECT 1 FROM auth.mfa_factors WHERE user_id = pg_temp.u('c1'))
          AND NOT EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = pg_temp.u('c1')),
  'the promoted account keeps no factor and no session');

SELECT * FROM finish();
ROLLBACK;
