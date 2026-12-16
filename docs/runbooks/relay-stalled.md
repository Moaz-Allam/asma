# Relay stalled or an outbox row failed

Alerts: `relay_stalled` (the oldest due `outbox_events` row waited over 5 minutes), `outbox_failed` (a row ran out of
tries; the record is its id).

The relay is woken by `pg_cron` jobs that call `public.relay_kick(task)`, which posts to Vault's `relay_url`
with the `relay_secret` header: `relay-drain` and `relay-email` (every minute), `relay-heartbeat` (every 5 minutes),
`relay-reconcile-daily` (00:00 to 01:50, every 10 minutes), `relay-retention` (03:41). Since D247 `relay_kick` posts
only when `public.relay_has_work(task)` says the task would find something, so an idle site gets almost no calls; the
heartbeat always posts at minutes 0 and 30 and carries the Sentry cron monitor `relay-heartbeat`. `relay-reconcile-pending`
(every 15 minutes) runs `public.reconcile_pending()` in Postgres and kicks a drain when it queued a check.
To see what a job would do now: `select t, public.relay_has_work(t) from unnest(array['drain','email','heartbeat']) t;`

## Check, in order

1. The site is up: `https://<domain>/api/health` answers 200.
2. The cron jobs run: `select jobname, status, start_time from cron.job_run_details order by start_time desc limit 20;`
3. The calls reach the app: `select status_code, content::text, created from net._http_response order by created desc limit 20;`
   - 401 or 403: the secret differs. `RELAY_SECRET` on Vercel must equal Vault `relay_secret` (see rotate-secret.md).
   - 404 or a connection error: Vault `relay_url` is wrong (it must be `https://<domain>/api/relay`).
   - 5xx: read Vercel's runtime logs for `/api/relay` and Sentry.
4. The queue: `select status, count(*), min(next_attempt_at) from public.outbox_events group by status;`

## Fix

- A wrong secret or URL: fix it (rotate-secret.md), then wait one minute; the drain picks up every due row.
- A failed row (`status = 'failed'`): read its `kind`, `last_error` and payload ids. Fix the cause (iyzico down,
  Resend down, a bad setting), then let the owner decide: a failed payment row usually ends as a failed checkout the
  user can retry; a failed refund is handled in refund-failed.md; a failed email is lost unless it is resent by hand.
  Never set a row back to `pending` by SQL without writing why in the decision log.
