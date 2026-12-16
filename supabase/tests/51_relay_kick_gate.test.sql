-- D247: relay_kick posts only when the task would find work. relay_has_work(task, at) answers for a given time,
-- so each case below pins its own clock in the past, where only the rows this test writes can qualify.
BEGIN;
SELECT plan(20);

-- ══ An empty lane is skipped ════════════════════════════════════════════════════
SELECT is(public.relay_has_work('drain', '2000-01-01 10:07+00'), false, 'drain: nothing due, no call');
SELECT is(public.relay_has_work('email', '2000-01-01 10:07+00'), false, 'email: nothing due, no call');
SELECT is(public.relay_has_work('heartbeat', '2000-01-01 10:07+00'), false, 'heartbeat: nothing to alert at minute 7, no call');
SELECT is(public.relay_has_work('heartbeat', '2000-01-01 10:00+00'), true, 'heartbeat: the liveness beat at minute 0 always calls');
SELECT is(public.relay_has_work('heartbeat', '2000-01-01 10:30+00'), true, 'heartbeat: the liveness beat at minute 30 always calls');
SELECT ok(public.relay_has_work('reconcile_daily', '2000-01-01 10:07+00')
          AND public.relay_has_work('retention', '2000-01-01 10:07+00')
          AND public.relay_has_work('reconcile_pending', '2000-01-01 10:07+00'),
  'the rare tasks always call');

-- ══ A due row in each lane ══════════════════════════════════════════════════════
INSERT INTO public.outbox_events (region, kind, idempotency_key, payload, next_attempt_at)
VALUES ('TR', 'email.send', 'gate:e1', '{}', '2000-01-01 10:06+00');
SELECT is(public.relay_has_work('email', '2000-01-01 10:07+00'), true, 'email: a due mail calls');
SELECT is(public.relay_has_work('drain', '2000-01-01 10:07+00'), false, 'drain: a mail is not the drain''s work');
SELECT is(public.relay_has_work('email', '2000-01-01 10:05+00'), false, 'email: a mail not yet due does not call');

INSERT INTO public.outbox_events (region, kind, idempotency_key, payload, next_attempt_at)
VALUES ('TR', 'payment.verify', 'gate:d1', '{}', '2000-01-01 10:06:30+00');
SELECT is(public.relay_has_work('drain', '2000-01-01 10:07+00'), true, 'drain: a due payment row calls');
SELECT is(public.relay_has_work('heartbeat', '2000-01-01 10:07+00'), false, 'heartbeat: a row due for a minute is not a stall');
SELECT is(public.relay_has_work('heartbeat', '2000-01-01 10:12+00'), true, 'heartbeat: a row due over 5 minutes calls (relay_stalled)');

-- ══ A claim whose lease ran out ═════════════════════════════════════════════════
INSERT INTO public.outbox_events (region, kind, idempotency_key, payload, status, attempts, next_attempt_at, claimed_at, claimed_by)
VALUES ('TR', 'refund.request', 'gate:c1', '{}', 'claimed', 1, NULL, '1999-06-01 10:00+00', 'relay:test');
SELECT is(public.relay_has_work('drain', '1999-06-01 10:01+00'), false, 'drain: a live lease does not call');
SELECT is(public.relay_has_work('drain', '1999-06-01 10:03+00'), true, 'drain: a lease past 2 minutes calls, to retry or fail it');

-- ══ A failed row not yet alerted ════════════════════════════════════════════════
SELECT is(public.relay_has_work('heartbeat', '1999-06-01 10:07+00'), false, 'heartbeat: nothing to alert before the failure');
INSERT INTO public.outbox_events (region, kind, idempotency_key, payload, status, attempts, next_attempt_at, last_error)
VALUES ('TR', 'checkout.initialize', 'gate:f1', '{}', 'failed', 6, NULL, 'test');
SELECT is(public.relay_has_work('heartbeat', '1999-06-01 10:07+00'), true, 'heartbeat: a failed row not yet alerted calls');

-- ══ relay_kick follows the answer ═══════════════════════════════════════════════
SELECT vault.create_secret('https://relay.example.test/api/relay', 'relay_url');
SELECT vault.create_secret('relay-test-secret', 'relay_secret');
SELECT ok(public.relay_kick('email') IS NOT NULL, 'relay_kick posts when the lane has work');
UPDATE public.outbox_events SET status = 'done', next_attempt_at = NULL, done_at = now()
 WHERE kind = 'email.send' AND status = 'pending';
SELECT is(public.relay_kick('email'), NULL, 'relay_kick skips the call when the lane is empty');
DELETE FROM vault.secrets WHERE name IN ('relay_url', 'relay_secret');

-- ══ Grants and the schedule ═════════════════════════════════════════════════════
SELECT ok(NOT has_function_privilege('anon', 'public.relay_has_work(text, timestamptz)', 'EXECUTE')
          AND NOT has_function_privilege('authenticated', 'public.relay_has_work(text, timestamptz)', 'EXECUTE')
          AND NOT has_function_privilege('service_role', 'public.relay_has_work(text, timestamptz)', 'EXECUTE'),
  'relay_has_work is internal: no API role may call it');
SELECT is((SELECT command::text FROM cron.job WHERE jobname = 'relay-reconcile-pending'), 'select public.reconcile_pending()',
  'reconcile_pending runs in Postgres, with no call to the site');

SELECT * FROM finish();
ROLLBACK;
