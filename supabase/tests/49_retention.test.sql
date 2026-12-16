-- The retention jobs (migration 20270101090000_retention_jobs, spec 0011-21 AC-6).
--
-- The database names what is due: abandoned sign ups (no profile after 30 days), rejected or abandoned provider files
-- after provider_file_retention_days, photos of reports handled longer ago than report_photo_retention_days, and
-- report-photos objects never registered after 24 hours. Nothing for a kind while its period is unset. A row is
-- forgotten only once its object is gone. The report-photos guard lets service_role remove only what is due.
--
-- Run: supabase test db

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT plan(35);

SET CONSTRAINTS ALL IMMEDIATE;

CREATE FUNCTION pg_temp.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-0000-0000-0000004900' || p)::uuid $$;

CREATE FUNCTION pg_temp.as_service(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);
  SET LOCAL ROLE service_role;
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

CREATE FUNCTION pg_temp.due() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.retention_candidates(1000) $$;

CREATE FUNCTION pg_temp.ids(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(string_agg(x ->> 'id', ',' ORDER BY x ->> 'id'), '') FROM jsonb_array_elements(p) x $$;

-- ── fixtures ───────────────────────────────────────────────────────────────
-- c1 customer, a1 approved provider, a2 draft provider, ad admin: all onboarded, all created 40 days ago.
-- e1 a sign up with no profile from 31 days ago, e2 one from 10 days ago.
INSERT INTO auth.users (id, aud, role, phone, phone_confirmed_at, created_at)
SELECT pg_temp.u(c), 'authenticated', 'authenticated', p, now(), now() - d
  FROM (VALUES ('c1', '905559490001', interval '40 days'), ('a1', '905559490002', interval '40 days'),
               ('a2', '905559490003', interval '40 days'), ('ad', '905559490004', interval '40 days'),
               ('e1', '905559490005', interval '31 days'), ('e2', '905559490006', interval '10 days')) AS t(c, p, d);
INSERT INTO public.profiles (id, role, region, phone, full_name, locale)
SELECT pg_temp.u(c), r, 'TR', '+' || p, n, 'en'
  FROM (VALUES ('c1', 'customer', '905559490001', 'Kırk Dokuz'), ('a1', 'provider', '905559490002', 'Usta Bir'),
               ('a2', 'provider', '905559490003', 'Usta İki'), ('ad', 'admin', '905559490004', 'Yönetici')) AS t(c, r, p, n);
UPDATE public.providers SET status = 'approved', approved_at = now(), approved_name = 'Usta' WHERE id = pg_temp.u('a1');
ALTER TABLE public.providers DISABLE TRIGGER USER;
UPDATE public.providers SET updated_at = now() - interval '40 days' WHERE id = pg_temp.u('a2');
ALTER TABLE public.providers ENABLE TRIGGER USER;

-- Provider files: d1 a rejected ID of a1 (reviewed 40 days ago), d2 an approved selfie of a1, d3 a2's photo.
CREATE TEMP TABLE obj (k text PRIMARY KEY, id uuid);
WITH o AS (
  INSERT INTO storage.objects (bucket_id, name, metadata)
  VALUES ('provider-documents', pg_temp.u('a1') || '/id_front/d1.jpg', '{"mimetype": "image/jpeg", "size": 2048}'),
         ('provider-documents', pg_temp.u('a1') || '/selfie/d2.jpg', '{"mimetype": "image/jpeg", "size": 2048}'),
         ('provider-photos', pg_temp.u('a2') || '/profile_photo/d3.jpg', '{"mimetype": "image/jpeg", "size": 2048}')
  RETURNING id, name)
INSERT INTO obj SELECT split_part(split_part(name, '/', 3), '.', 1), id FROM o;
INSERT INTO public.provider_documents (id, provider_id, region, type, storage_path, object_id, mime_type, size_bytes,
  status, rejection_code, reviewed_at, created_at)
VALUES
  (pg_temp.u('d1'), pg_temp.u('a1'), 'TR', 'id_front', pg_temp.u('a1') || '/id_front/d1.jpg', (SELECT id FROM obj WHERE k = 'd1'),
   'image/jpeg', 2048, 'rejected', 'document_unclear', now() - interval '40 days', now() - interval '41 days'),
  (pg_temp.u('d2'), pg_temp.u('a1'), 'TR', 'selfie', pg_temp.u('a1') || '/selfie/d2.jpg', (SELECT id FROM obj WHERE k = 'd2'),
   'image/jpeg', 2048, 'approved', NULL, now() - interval '40 days', now() - interval '41 days'),
  (pg_temp.u('d3'), pg_temp.u('a2'), 'TR', 'profile_photo', pg_temp.u('a2') || '/profile_photo/d3.jpg', (SELECT id FROM obj WHERE k = 'd3'),
   'image/jpeg', 2048, 'pending', NULL, NULL, now() - interval '40 days');

-- A report handled 40 days ago with one registered photo, and two unregistered objects (26 hours and 1 hour old).
INSERT INTO public.service_categories (id, region, name, active) VALUES (pg_temp.u('ca'), 'TR', '{"tr": "Kırk"}', true);
INSERT INTO public.services (id, category_id, region, name, hours_min, hours_max, active)
VALUES (pg_temp.u('51'), pg_temp.u('ca'), 'TR', '{"tr": "Temizlik"}', 1, 2, true);
INSERT INTO public.zones (id, region, name, multiplier, active) VALUES (pg_temp.u('21'), 'TR', '{"tr": "Moda"}', 1.00, true);
INSERT INTO public.requests (id, region, customer_id, client_key, service_id, zone_id, answers, questions_snapshot,
  pricing_snapshot, fixed_price, commission_amount, cash_due, currency, scheduled_start_at, scheduled_end_at)
VALUES (pg_temp.u('f1'), 'TR', pg_temp.u('c1'), gen_random_uuid(), pg_temp.u('51'), pg_temp.u('21'), '{}', '[]',
  '{"rounding_minor": 100}', 100000, 10000, 90000, 'TRY', now() + interval '3 days', now() + interval '3 days 2 hours');
INSERT INTO public.problem_reports (id, region, request_id, reporter_id, against_id, side, reason, text, status, outcome,
  admin_note, handled_by, handled_at, created_at)
VALUES (pg_temp.u('b1'), 'TR', pg_temp.u('f1'), pg_temp.u('c1'), pg_temp.u('a1'), 'customer', 'poor_work',
  'The job was left half done, the tiles are loose.', 'handled', 'no_action', 'Checked both sides of it.',
  pg_temp.u('ad'), now() - interval '40 days', now() - interval '41 days');
WITH o AS (
  INSERT INTO storage.objects (bucket_id, name, metadata, created_at)
  VALUES ('report-photos', 'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('a9') || '.jpg', '{"mimetype": "image/jpeg", "size": 2048}', now() - interval '41 days'),
         ('report-photos', 'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('aa') || '.jpg', '{"mimetype": "image/jpeg", "size": 2048}', now() - interval '26 hours'),
         ('report-photos', 'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('ab') || '.jpg', '{"mimetype": "image/jpeg", "size": 2048}', now() - interval '1 hour')
  RETURNING id, name)
INSERT INTO obj SELECT CASE WHEN name LIKE '%a9.jpg' THEN 'p1' WHEN name LIKE '%aa.jpg' THEN 'old' ELSE 'new' END, id FROM o;
INSERT INTO public.report_photos (id, region, report_id, object_id, object_path, created_at)
VALUES (pg_temp.u('c9'), 'TR', pg_temp.u('b1'), (SELECT id FROM obj WHERE k = 'p1'),
        'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('a9') || '.jpg', now() - interval '41 days');

-- ── who may call it ────────────────────────────────────────────────────────
SELECT ok(NOT has_function_privilege('authenticated', 'public.retention_candidates(integer)', 'EXECUTE'), 'signed in users cannot list what is due');
SELECT ok(NOT has_function_privilege('authenticated', 'public.retention_forget(uuid[], uuid[])', 'EXECUTE'), 'signed in users cannot forget rows');
SELECT ok(NOT has_function_privilege('authenticated', 'public.retention_signup_due(uuid)', 'EXECUTE'), 'signed in users cannot ask about a sign up');
SELECT ok(NOT has_function_privilege('anon', 'public.retention_candidates(integer)', 'EXECUTE'), 'anon cannot list what is due');
SELECT ok(NOT has_function_privilege('service_role', 'public.retention_due_documents()', 'EXECUTE'), 'the rule functions are internal');
SELECT ok(NOT has_function_privilege('service_role', 'public.report_photo_object_due(text, timestamptz)', 'EXECUTE'), 'the guard''s question is internal');
SELECT is(pg_temp.as_service($$ SELECT jsonb_typeof(public.retention_candidates(10)) $$), 'object', 'the relay (service_role) lists what is due');

-- ── abandoned sign ups ─────────────────────────────────────────────────────
SELECT ok(pg_temp.due() -> 'signups' ? pg_temp.u('e1')::text, 'D101: a sign up with no profile after 30 days is due');
SELECT ok(NOT (pg_temp.due() -> 'signups' ? pg_temp.u('e2')::text), 'D101: one from 10 days ago is not');
SELECT ok(NOT (pg_temp.due() -> 'signups' ? pg_temp.u('c1')::text), 'D101: an onboarded account never is, however old');
SELECT is(public.retention_signup_due(pg_temp.u('e1')), true, 'the check before each delete agrees: due');
SELECT is(public.retention_signup_due(pg_temp.u('e2')), false, 'and not due when young');
SELECT is(public.retention_signup_due(pg_temp.u('c1')), false, 'and not due with a profile');

-- ── provider files ─────────────────────────────────────────────────────────
SELECT is(pg_temp.ids(pg_temp.due() -> 'documents'), '', 'D114: no provider file is due while the period is unset');

SELECT throws_ok($$ INSERT INTO public.platform_settings (region, key, value) VALUES ('TR', 'provider_file_retention_days', '0') $$,
  '23514', NULL, 'a period of 0 days is refused');
SELECT throws_ok($$ INSERT INTO public.platform_settings (region, key, value) VALUES ('TR', 'provider_file_retention_days', '1.5') $$,
  '23514', NULL, 'a fractional period is refused');
SELECT throws_ok($$ INSERT INTO public.platform_settings (region, key, value) VALUES ('TR', 'report_photo_retention_days', '"30"') $$,
  '23514', NULL, 'a period written as text is refused');
SELECT lives_ok($$ INSERT INTO public.platform_settings (region, key, value) VALUES ('TR', 'provider_file_retention_days', '30') $$,
  'a period of 30 days is kept');

SELECT is(pg_temp.ids(pg_temp.due() -> 'documents'), pg_temp.u('d1') || ',' || pg_temp.u('d3'),
  'D114: the rejected file and the abandoned draft''s file are due; the approved provider''s approved file is not');
SELECT is((SELECT x ->> 'bucket' FROM jsonb_array_elements(pg_temp.due() -> 'documents') x WHERE x ->> 'id' = pg_temp.u('d3')::text),
  'provider-photos', 'the bucket comes from what Storage recorded');
SELECT is(public.retention_forget(ARRAY[pg_temp.u('d1'), pg_temp.u('d3')], NULL) ->> 'documents', '0',
  'a row is never forgotten while its object still exists');
DELETE FROM storage.objects WHERE id = (SELECT id FROM obj WHERE k = 'd1');
SELECT is(public.retention_forget(ARRAY[pg_temp.u('d1'), pg_temp.u('d2')], NULL) ->> 'documents', '1',
  'once the object is gone the due row is forgotten, and a row that is not due is not');
SELECT is((SELECT string_agg(id::text, ',' ORDER BY id) FROM public.provider_documents WHERE provider_id IN (pg_temp.u('a1'), pg_temp.u('a2'))),
  pg_temp.u('d2') || ',' || pg_temp.u('d3'), 'the approved file and the file whose object remains are kept');

-- ── report photos ──────────────────────────────────────────────────────────
SELECT is(pg_temp.ids(pg_temp.due() -> 'photos'), '', 'no report photo is due while the period is unset');
SELECT ok(pg_temp.due() -> 'orphans' ? ('TR/' || pg_temp.u('b1') || '/' || pg_temp.u('aa') || '.jpg'),
  'X-6: an object never registered after 24 hours is due');
SELECT ok(NOT (pg_temp.due() -> 'orphans' ? ('TR/' || pg_temp.u('b1') || '/' || pg_temp.u('ab') || '.jpg')),
  'X-6: a fresh one is not: its upload may still be registered');
SELECT is(pg_temp.as_service(format($q$DELETE FROM storage.objects WHERE bucket_id = 'report-photos' AND name = %L RETURNING 'removed'$q$,
                                    'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('ab') || '.jpg')),
  'upload_refused', 'the guard refuses removing a fresh unregistered object, even as service role');
SELECT is(pg_temp.as_service(format($q$DELETE FROM storage.objects WHERE bucket_id = 'report-photos' AND name = %L RETURNING 'removed'$q$,
                                    'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('aa') || '.jpg')),
  'removed', 'the guard lets service role remove an aged unregistered object');
SELECT is(pg_temp.as_service(format($q$DELETE FROM storage.objects WHERE bucket_id = 'report-photos' AND name = %L RETURNING 'removed'$q$,
                                    'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('a9') || '.jpg')),
  'upload_refused', 'a registered photo cannot be removed while its period is unset');

INSERT INTO public.platform_settings (region, key, value) VALUES ('TR', 'report_photo_retention_days', '30');
SELECT is(pg_temp.ids(pg_temp.due() -> 'photos'), pg_temp.u('c9')::text, 'with a period, the photo of the long handled report is due');
SELECT is(pg_temp.as_service(format($q$DELETE FROM storage.objects WHERE bucket_id = 'report-photos' AND name = %L RETURNING 'removed'$q$,
                                    'TR/' || pg_temp.u('b1') || '/' || pg_temp.u('a9') || '.jpg')),
  'removed', 'and the guard lets the relay remove its object');
SELECT is(public.retention_forget(NULL, ARRAY[pg_temp.u('c9')]) ->> 'photos', '1', 'then its row is forgotten');
SELECT is((SELECT text FROM public.problem_reports WHERE id = pg_temp.u('b1')), 'The job was left half done, the tiles are loose.',
  'the report text stays');

-- ── the schedule ───────────────────────────────────────────────────────────
SELECT is((SELECT schedule FROM cron.job WHERE jobname = 'relay-retention'), '41 3 * * *', 'the task runs once a day');
SELECT is(public.relay_kick('retention'), NULL, 'relay_kick knows the task and does nothing without the Vault secrets');

SELECT * FROM finish();
ROLLBACK;
