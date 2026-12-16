-- Position 08b, spec 0011-08b (D234, D239): the real iyzico driver's two database needs.
--
-- 1. checkout_context, replaced: adds the payer's sign in phone (profiles.phone, E.164, fixed since 01b), which the
--    card page request sends as buyer.gsmNumber (O-2). Read by the relay only (service_role); the relay never logs it.
-- 2. my_checkout, replaced: adds the attempt's currency and region (PR #84 review, D234), so the pay and return pages
--    format the amount from the attempt and never from the session. Same payer filter, same grant.
--
-- No table, policy or grant changes. Both functions keep their definer, empty search_path and grants.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. checkout_context
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.checkout_context(p_attempt_id uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_out  jsonb;
begin
  select jsonb_build_object(
           'attempt_id', a.id, 'attempt_status', a.status, 'failure_reason', a.failure_reason,
           'locale', coalesce(a.locale, g.default_locale), 'psp_token', a.psp_token, 'region', a.region,
           'attempt_age_seconds', floor(extract(epoch from now() - a.started_at))::bigint,
           'finished_seconds_ago', floor(extract(epoch from now() - a.finished_at))::bigint,
           'payer_ip', host(a.payer_ip),
           'fee_payment_id', f.id, 'fee_kind', f.kind, 'fee_status', f.status, 'amount', f.amount,
           'currency', f.currency, 'payer_id', f.payer_id, 'full_name', p.full_name, 'email', p.email,
           'phone', p.phone,
           'settings', public.checkout_settings(a.region))
    into v_out
    from public.checkout_attempts a
    join public.fee_payments f on f.id = a.fee_payment_id
    left join public.profiles p on p.id = f.payer_id
    join public.regions g on g.code = a.region
   where a.id = p_attempt_id;
  if v_out is null then
    raise exception 'not_found';
  end if;
  return v_out;
end;
$$;

revoke all on function public.checkout_context(uuid) from public, anon, authenticated, service_role;
grant execute on function public.checkout_context(uuid) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. my_checkout
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.my_checkout(p_attempt_id uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_out  jsonb;
begin
  select jsonb_build_object(
           'attempt_id', a.id,
           'request_id', f.request_id,
           'fee_kind', f.kind,
           'fee_status', f.status,
           'status', a.status,
           'reason', case when a.failure_reason is null then null
                          when a.failure_reason = 'late_payment' then 'late'
                          when a.failure_reason = 'payments_disabled' then 'paused'
                          else 'failed' end,
           'url', case when a.status = 'ready'
                        and a.started_at > now() - make_interval(mins => (public.checkout_settings(a.region) ->> 'hold_minutes')::integer)
                       then a.url end,
           'locale', a.locale,
           'fee_id', f.id,
           'amount', f.amount,
           -- 08b (D234): the attempt's own currency and region, so the pay and return pages never take them from
           -- the session.
           'currency', f.currency,
           'region', a.region,
           -- S10-1: a provider fee's window ends at the start too. S10-2: the fee's own application, never the
           -- request's current pick (a later re-pick must not hand an old payer the new provider's ids).
           'deadline', case f.kind when 'commission' then r.payment_deadline
                                   else least(r.fee_deadline, r.scheduled_start_at) end,
           'application_id', case when f.kind = 'provider_fee' then f.application_id end,
           -- R-3 of 09, narrowed by security review S09-1: a late refund of a payment made on this attempt.
           'late_refund', exists (select 1 from public.fee_refunds x
                                   join public.ledger_journals j
                                     on j.idempotency_key = 'late:' || x.psp_payment_id || ':received'
                                  where x.request_id = f.request_id and x.kind = 'late'
                                    and j.response ->> 'attempt_id' = a.id::text))
    into v_out
    from public.checkout_attempts a
    join public.fee_payments f on f.id = a.fee_payment_id
    join public.requests r on r.id = f.request_id
   where a.id = p_attempt_id and f.payer_id = (select auth.uid());
  if v_out is null then
    raise exception 'not_found';
  end if;
  return v_out;
end;
$$;

revoke all on function public.my_checkout(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_checkout(uuid) to authenticated;
