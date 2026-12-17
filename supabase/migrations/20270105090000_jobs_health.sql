-- Carry overs R16 (S11-3), R17 (S12-3) and R13 (S10): the scheduled jobs and the money tables' triggers, seen by the
-- relay's heartbeat (lib/relay/heartbeat.ts, every 5 minutes).
--
-- auto_close_jobs and expire_windows catch a failing row, log a warning and try it again next run, so a row that
-- always fails was silent. Instead of counting errors per run, jobs_health reads the state those jobs should have
-- moved: a job waiting for confirmation an hour past its deadline in a region where the auto close is on (and no open
-- report holds it), and a pick an hour past its window plus the card page's hold. Either is a job that keeps failing.
-- It also lists every trigger on a money table that is disabled (S10): a guard switched off by hand and never back on.
--
-- Service role only (the relay). Read only.

create function public.jobs_health()
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_auto      jsonb;
  v_expiry    jsonb;
  v_triggers  jsonb;
begin
  select coalesce(jsonb_object_agg(x.region, x.n), '{}'::jsonb) into v_auto
    from (select r.region, count(*)::integer as n
            from public.requests r
           where r.status = 'AWAITING_CONFIRMATION'
             and r.confirm_deadline < now() - interval '1 hour'
             and public.auto_close_enabled(r.region)
             and not exists (select 1 from public.problem_reports p where p.request_id = r.id and p.status = 'open')
           group by r.region) x;

  -- expire_windows moves a pick at its start or once its window and the card page's hold have passed.
  select coalesce(jsonb_object_agg(x.region, x.n), '{}'::jsonb) into v_expiry
    from (select r.region, count(*)::integer as n
            from public.requests r
           where (r.status = 'SELECTED'
                  and least(r.scheduled_start_at, r.payment_deadline)
                      + make_interval(mins => coalesce((public.checkout_settings(r.region) ->> 'hold_minutes')::integer, 0))
                      < now() - interval '1 hour')
              or (r.status = 'COMMISSION_PAID'
                  and least(r.scheduled_start_at, r.fee_deadline)
                      + make_interval(mins => coalesce((public.checkout_settings(r.region) ->> 'hold_minutes')::integer, 0))
                      < now() - interval '1 hour')
           group by r.region) x;

  select coalesce(jsonb_agg(c.relname || '.' || t.tgname order by c.relname, t.tgname), '[]'::jsonb) into v_triggers
    from pg_catalog.pg_trigger t
    join pg_catalog.pg_class c on c.oid = t.tgrelid
   where c.relnamespace = 'public'::regnamespace
     and c.relname in ('fee_payments', 'checkout_attempts', 'fee_refunds', 'ledger_journals', 'ledger_entries',
                       'outbox_events', 'psp_events', 'requests', 'applications')
     and not t.tgisinternal
     and t.tgenabled = 'D';

  return jsonb_build_object('auto_close_stuck', v_auto, 'expiry_stuck', v_expiry, 'disabled_money_triggers', v_triggers);
end;
$$;

revoke all on function public.jobs_health() from public, anon, authenticated, service_role;
grant execute on function public.jobs_health() to service_role;

comment on function public.jobs_health() is
  'R16 S11-3, R17 S12-3, R13 S10: per region, jobs the auto close or the expiry should have moved an hour ago, and the disabled triggers on money tables. Service role (the relay heartbeat) only.';
