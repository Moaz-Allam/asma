-- The relay is called only when it has work (owner, 2026-12-17, D247). Vercel Hobby's Fluid Active CPU ran out:
-- pg_cron called /api/relay about 3,300 times a day, nearly every call to an empty queue. relay_kick now asks
-- Postgres first, which costs nothing, and posts only when the task would find something:
--   drain      a non email outbox row that claim_outbox would take (due, or a claim whose lease ran out);
--   email      the same for the email lane (claim_email_outbox);
--   heartbeat  a due row waiting over 5 minutes (relay_stalled), a failed row not yet alerted, an agreement gap,
--              or the liveness beat at minutes 0 and 30, which carries the Sentry cron check in, so a dead
--              schedule, pg_net or route still alerts within the hour;
--   the rest   always (reconcile_daily, retention: a few calls a day; reconcile_pending if anyone kicks it).
-- The immediate kicks inside a transaction (start_checkout, psp_callback, psp_webhook, queue_audit_email,
-- queue_fee_refund, request_email_confirmation, reconcile_pending) still post: their row is visible to them and
-- next_attempt_at defaults to now(). The cron latency is unchanged: work queued now is posted within the minute.
-- reconcile_pending is SQL only (the relay route only calls it), so pg_cron runs it directly.

-- ══ 1. What a task would find ═══════════════════════════════════════════════════

create or replace function public.relay_has_work(p_task text, p_at timestamptz default now())
  returns boolean
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if p_task = 'drain' or p_task = 'email' then
    return exists (
      select 1 from public.outbox_events o
       where (case when p_task = 'email' then o.kind = 'email.send' else o.kind <> 'email.send' end)
         and ((o.status = 'pending' and o.next_attempt_at <= p_at)
              or (o.status = 'claimed' and o.claimed_at < p_at - interval '2 minutes')));
  elsif p_task = 'heartbeat' then
    return extract(minute from p_at)::integer % 30 = 0
        or exists (select 1 from public.outbox_events o
                    where o.status = 'pending' and o.next_attempt_at < p_at - interval '5 minutes')
        or exists (select 1 from public.outbox_events o where o.status = 'failed' and o.alerted_at is null)
        or public.agreement_gaps() <> '[]'::jsonb;
  end if;
  return true;
end;
$$;

revoke all on function public.relay_has_work(text, timestamptz) from public, anon, authenticated, service_role;

-- ══ 2. relay_kick asks first ════════════════════════════════════════════════════

create or replace function public.relay_kick(p_task text)
  returns bigint
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_url     text;
  v_secret  text;
begin
  if p_task is null or p_task not in ('drain', 'reconcile_pending', 'reconcile_daily', 'heartbeat', 'email', 'retention') then
    raise exception 'validation_failed';
  end if;
  if not public.relay_has_work(p_task) then
    return null;
  end if;
  begin
    select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'relay_url';
    select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'relay_secret';
  exception when undefined_table or invalid_schema_name or insufficient_privilege then
    return null;
  end;
  if v_url is null or v_secret is null or v_url !~ '^https://' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    body := jsonb_build_object('task', p_task),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-relay-secret', v_secret),
    timeout_milliseconds := 10000);
end;
$$;

-- ══ 3. reconcile_pending runs in Postgres ═══════════════════════════════════════

select cron.unschedule('relay-reconcile-pending');
select cron.schedule('relay-reconcile-pending', '*/15 * * * *', $$select public.reconcile_pending()$$);
