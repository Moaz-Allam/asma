-- R18, the email carry overs owed before S43 (migration 20261230090000_email_before_s43).
--
-- emails_housekeeping ends pending email.send rows past send_until as `stale` and strips the token, and leaves every
-- other row alone; it runs hourly. profiles.email refuses the characters Resend refuses, and the check is validated.
--
-- Run: supabase test db

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(14);

SET CONSTRAINTS ALL IMMEDIATE;

CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000004600' || p)::uuid $$;

-- ── The housekeeping (R18 item 3) ────────────────────────────────────────────
INSERT INTO public.outbox_events (id, region, kind, idempotency_key, payload, status, claimed_at, claimed_by) VALUES
  -- a confirmation past send_until, still pending: ended, token dropped
  (pg_temp.u('01'), 'TR', 'email.send', 'email:46:stale-confirm',
   jsonb_build_object('template', 'confirm_email', 'recipient_id', pg_temp.u('c1'), 'entity_id', pg_temp.u('e1'),
                      'send_until', now() - interval '1 minute', 'token', 'tok-46'), 'pending', NULL, NULL),
  -- another template past send_until: ended
  (pg_temp.u('02'), 'TR', 'email.send', 'email:46:stale-offer',
   jsonb_build_object('template', 'new_offer', 'recipient_id', pg_temp.u('c1'), 'entity_id', pg_temp.u('e2'),
                      'send_until', now() - interval '2 days'), 'pending', NULL, NULL),
  -- still inside send_until: kept
  (pg_temp.u('03'), 'TR', 'email.send', 'email:46:fresh',
   jsonb_build_object('template', 'confirm_email', 'recipient_id', pg_temp.u('c1'), 'entity_id', pg_temp.u('e3'),
                      'send_until', now() + interval '1 hour', 'token', 'tok-46-fresh'), 'pending', NULL, NULL),
  -- past send_until but claimed under a live lease: its run ends it
  (pg_temp.u('04'), 'TR', 'email.send', 'email:46:claimed',
   jsonb_build_object('template', 'new_offer', 'recipient_id', pg_temp.u('c1'), 'entity_id', pg_temp.u('e4'),
                      'send_until', now() - interval '1 minute'), 'claimed', now(), 'worker-46'),
  -- a confirmation past send_until, claimed by a run that died (lease out): ended, token dropped
  (pg_temp.u('07'), 'TR', 'email.send', 'email:46:dead-claim',
   jsonb_build_object('template', 'confirm_email', 'recipient_id', pg_temp.u('c1'), 'entity_id', pg_temp.u('e7'),
                      'send_until', now() - interval '1 minute', 'token', 'tok-46-dead'), 'claimed',
   now() - interval '3 minutes', 'worker-46'),
  -- a queue failure row has no send_until: kept
  (pg_temp.u('05'), 'TR', 'email.send', 'email:46:queue-failure',
   jsonb_build_object('audit_id', pg_temp.u('a5'), 'sqlstate', 'P0001'), 'pending', NULL, NULL);
-- a payment row is never the mail housekeeping's
INSERT INTO public.outbox_events (id, region, kind, idempotency_key, payload, status) VALUES
  (pg_temp.u('06'), 'TR', 'refund.request', 'refund:46:other', jsonb_build_object('send_until', now() - interval '1 day'), 'pending');

SELECT is(public.emails_housekeeping() >= 2, true, 'R18: the housekeeping counts what it ended');
SELECT results_eq(
  $$ SELECT status, last_error, done_at IS NOT NULL, next_attempt_at IS NULL FROM public.outbox_events
      WHERE id IN (pg_temp.u('01'), pg_temp.u('02')) ORDER BY id $$,
  $$ VALUES ('done'::text, 'stale'::text, true, true), ('done', 'stale', true, true) $$,
  'R18: a pending mail past send_until ends as done, stale');
SELECT is((SELECT payload ? 'token' FROM public.outbox_events WHERE id = pg_temp.u('01')), false,
  'R18: the ended confirmation drops its token');
SELECT is((SELECT status FROM public.outbox_events WHERE id = pg_temp.u('03')), 'pending', 'R18: a mail inside send_until waits');
SELECT is((SELECT payload ? 'token' FROM public.outbox_events WHERE id = pg_temp.u('03')), true, 'R18: and keeps its token');
SELECT is((SELECT status FROM public.outbox_events WHERE id = pg_temp.u('04')), 'claimed', 'R18: a mail under a live claim is left to its run');
SELECT results_eq(
  $$ SELECT status, last_error, payload ? 'token' FROM public.outbox_events WHERE id = pg_temp.u('07') $$,
  $$ VALUES ('done'::text, 'stale'::text, false) $$,
  'R18: a mail whose claim ran out ends stale and drops its token');
SELECT is((SELECT status FROM public.outbox_events WHERE id = pg_temp.u('05')), 'pending', 'R18: a row without send_until is left alone');
SELECT is((SELECT status FROM public.outbox_events WHERE id = pg_temp.u('06')), 'pending', 'R18: a payment row is never touched');
SELECT results_eq(
  $$ SELECT schedule::text, command::text FROM cron.job WHERE jobname = 'emails-housekeeping' $$,
  $$ VALUES ('17 * * * *'::text, 'select public.emails_housekeeping()'::text) $$,
  'R18: the housekeeping runs hourly');
SELECT is(has_function_privilege('service_role', 'public.emails_housekeeping()', 'EXECUTE'), false,
  'R18: still no API role may run it');

-- ── The address characters (R18 item 4) ──────────────────────────────────────
INSERT INTO auth.users (id, aud, role, phone, phone_confirmed_at)
VALUES (pg_temp.u('c1'), 'authenticated', 'authenticated', '905559460001', now());

SELECT is((SELECT convalidated FROM pg_constraint WHERE conname = 'profiles_email_plain' AND conrelid = 'public.profiles'::regclass),
  true, 'R18: the address check is validated');
-- One insert per refused character (the same eleven as NOT_PLAIN in lib/account/profile.ts and its unit test).
CREATE FUNCTION pg_temp.refused(p_char text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.profiles (id, role, region, phone, full_name, locale, email)
  VALUES (pg_temp.u('c1'), 'customer', 'TR', '+905559460001', 'Kırk Altı', 'tr', 'a' || p_char || 'b@example.com');
  RETURN 'kept';
EXCEPTION WHEN check_violation THEN
  GET STACKED DIAGNOSTICS p_char = CONSTRAINT_NAME;
  RETURN p_char;
END;
$$;
SELECT results_eq(
  $$ SELECT c, pg_temp.refused(c) FROM unnest(ARRAY['<', '>', '"', '''', ',', ';', '(', ')', '[', ']', E'\\']) AS c $$,
  $$ SELECT c, 'profiles_email_plain'::text FROM unnest(ARRAY['<', '>', '"', '''', ',', ';', '(', ')', '[', ']', E'\\']) AS c $$,
  'R18: each of the eleven characters is refused by profiles_email_plain');
SELECT lives_ok(
  $$ INSERT INTO public.profiles (id, role, region, phone, full_name, locale, email)
     VALUES (pg_temp.u('c1'), 'customer', 'TR', '+905559460001', 'Kırk Altı', 'tr', 'kirk.alti+46@example.com') $$,
  'R18: a plain address is kept');

SELECT * FROM finish();
ROLLBACK;
