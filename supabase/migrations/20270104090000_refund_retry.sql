-- R17 (security review of 12, S12-2), D249: a failed refund may still have reached the card, so admin retries it
-- through the relay before anything is done by hand.
--   1. fee_refunds keeps why a refund failed: `psp_refused` (the PSP answered no on the last try, after reading no
--      refund on the payment) or `unknown` (a timeout, an unreadable answer, a fault after the call). Advisory only:
--      under reporting lag a refusal can still mean "already refunded", so admin checks the PSP panel either way.
--   2. admin_retry_refund re-queues a failed refund as a new outbox row (the driver reads the payment's refunds first
--      on every try, so a refund that did land is found, never doubled). At most 5 retries.
--   3. admin_mark_refund_done needs at least one retry first.
--   4. mark_refund_failed acts only for the refund's latest outbox row, so an old failed row (the heartbeat's sweep)
--      never knocks a retried refund back to failed; outbox_health passes the row and names the stale ones.
--   5. The fee_refunds guard lets the two new columns move (retries only by one, on a retry), and a late success on a
--      failed refund clears its cause (apply_fee_refunded).

-- ══ 1. Why a refund failed, and how often admin retried it ══════════════════════

alter table public.fee_refunds
  add column fail_cause text,
  add column retries    integer not null default 0;

-- The guard lets status, psp_refund_id, finished_at and now fail_cause move; retries only by one, on a retry
-- (failed to queued). Everything else on a refund stays as written.
create or replace function public.fee_refunds_guard()
  returns trigger
  language plpgsql
  security invoker
  set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'fee_refund_immutable';
  end if;
  if (to_jsonb(new) - array['status', 'psp_refund_id', 'finished_at', 'fail_cause', 'retries'])
     is distinct from (to_jsonb(old) - array['status', 'psp_refund_id', 'finished_at', 'fail_cause', 'retries'])
     or (new.status is distinct from old.status and old.status in ('done', 'done_by_hand'))
     or (old.psp_refund_id is not null and new.psp_refund_id is distinct from old.psp_refund_id)
     or (new.retries is distinct from old.retries
         and not (new.retries = old.retries + 1 and old.status = 'failed' and new.status = 'queued')) then
    raise exception 'fee_refund_immutable';
  end if;
  return new;
end;
$$;

update public.fee_refunds set fail_cause = 'unknown' where status = 'failed';

alter table public.fee_refunds
  add constraint fee_refunds_fail_cause_valid check (fail_cause is null or fail_cause in ('psp_refused', 'unknown')),
  add constraint fee_refunds_fail_cause_failed check ((fail_cause is not null) = (status = 'failed')),
  add constraint fee_refunds_retries_range check (retries between 0 and 5);

-- ══ 2. The relay's give up, bound to the latest outbox row ══════════════════════

drop function public.mark_refund_failed(uuid);

create function public.mark_refund_failed(p_fee_refund_id uuid, p_cause text default 'unknown',
                                          p_outbox_id uuid default null)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_request  uuid;
  v_fee      uuid;
  v_status   text;
  v_latest   uuid;
  v_retries  integer;
begin
  if p_fee_refund_id is null or p_cause is null or p_cause not in ('psp_refused', 'unknown') then
    raise exception 'validation_failed';
  end if;
  select x.request_id, x.fee_payment_id into v_request, v_fee from public.fee_refunds x where x.id = p_fee_refund_id;
  if not found then
    raise exception 'not_found';
  end if;
  perform 1 from public.requests r where r.id = v_request for update;
  if v_fee is not null then
    perform 1 from public.fee_payments f where f.id = v_fee for update;
  end if;
  select x.status, x.retries into v_status, v_retries from public.fee_refunds x where x.id = p_fee_refund_id for update;
  if v_status <> 'queued' then
    return jsonb_build_object('changed', false, 'status', v_status);
  end if;
  -- Once retried, only the current row may fail the refund: a caller without a row is too old to know.
  if p_outbox_id is null and v_retries > 0 then
    return jsonb_build_object('changed', false, 'status', v_status, 'stale', true);
  end if;
  if p_outbox_id is not null then
    -- The refund's current relay row: the first one, or the one of its latest retry.
    select o.id into v_latest from public.outbox_events o
     where o.idempotency_key = 'refund:' || p_fee_refund_id
                               || case when v_retries > 0 then ':retry:' || v_retries else '' end;
    if v_latest is distinct from p_outbox_id then
      return jsonb_build_object('changed', false, 'status', v_status, 'stale', true);
    end if;
  end if;
  update public.fee_refunds set status = 'failed', fail_cause = p_cause where id = p_fee_refund_id;
  return jsonb_build_object('changed', true, 'status', 'failed');
end;
$$;

revoke all on function public.mark_refund_failed(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_refund_failed(uuid, text, uuid) to service_role;

-- ══ 3. Admin's retry ════════════════════════════════════════════════════════════

create function public.admin_retry_refund(p_refund_id uuid, p_note text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_note     text := btrim(coalesce(p_note, ''));
  v_request  uuid;
  v_fee_id   uuid;
  v_fee      public.fee_payments%rowtype;
  v_ref      public.fee_refunds%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if char_length(v_note) not between 10 and 500 then
    raise exception 'reason_required';
  end if;
  select x.request_id, x.fee_payment_id into v_request, v_fee_id from public.fee_refunds x where x.id = p_refund_id;
  if not found then
    raise exception 'not_found';
  end if;
  -- The lock order of apply_fee_refunded: request, fee, refund.
  perform 1 from public.requests r where r.id = v_request for update;
  if v_fee_id is not null then
    select f.* into v_fee from public.fee_payments f where f.id = v_fee_id for update;
  end if;
  select x.* into v_ref from public.fee_refunds x where x.id = p_refund_id for update;
  if v_ref.status = 'queued' and v_ref.retries > 0 then
    return jsonb_build_object('status', 'ok', 'replayed', true);
  end if;
  if v_ref.status <> 'failed' then
    raise exception 'invalid_state';
  end if;
  -- Never two live relay rows for one refund: a row still pending or claimed may yet refund it.
  if exists (select 1 from public.outbox_events o
              where o.kind = 'refund.request' and o.status in ('pending', 'claimed')
                and (o.idempotency_key = 'refund:' || v_ref.id or o.idempotency_key like 'refund:' || v_ref.id || ':retry:%')) then
    raise exception 'invalid_state';
  end if;
  if v_ref.retries >= 5 then
    raise exception 'retry_limit';
  end if;
  if v_ref.kind = 'fee' and (v_fee.status <> 'paid' or v_ref.psp_payment_id is distinct from v_fee.psp_payment_id) then
    raise exception 'invalid_state';
  end if;

  update public.fee_refunds
     set status = 'queued', fail_cause = null, retries = v_ref.retries + 1
   where id = v_ref.id;
  perform public.enqueue_outbox('refund.request', 'refund:' || v_ref.id || ':retry:' || (v_ref.retries + 1),
                                jsonb_build_object('fee_refund_id', v_ref.id, 'psp_payment_id', v_ref.psp_payment_id,
                                                   'amount', v_ref.amount, 'currency', v_ref.currency),
                                v_ref.region);

  insert into public.audit_log (actor_id, action, entity_type, entity_id, region, old_value, new_value)
  values (v_uid, 'fee.refund_retried', 'fee_refunds', v_ref.id::text, v_ref.region,
          jsonb_build_object('status', 'failed', 'fail_cause', v_ref.fail_cause),
          jsonb_build_object('status', 'queued', 'retry', v_ref.retries + 1, 'note', v_note));

  perform public.relay_kick('drain');
  return jsonb_build_object('status', 'ok', 'replayed', false);
end;
$$;

revoke all on function public.admin_retry_refund(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_retry_refund(uuid, text) to authenticated;

-- What the admin request page shows beside each refund: the cause and the retries. Its own read, so the strict
-- admin_request_detail shape does not change.
create function public.admin_refund_states(p_request_id uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'fail_cause', x.fail_cause, 'retries', x.retries)
                                    order by x.created_at)
                     from public.fee_refunds x where x.request_id = p_request_id), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_refund_states(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_refund_states(uuid) to authenticated;

-- ══ 4. Done by hand only after a retry ══════════════════════════════════════════

create or replace function public.admin_mark_refund_done(p_refund_id uuid, p_note text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_note     text := btrim(coalesce(p_note, ''));
  v_request  uuid;
  v_fee_id   uuid;
  v_fee      public.fee_payments%rowtype;
  v_ref      public.fee_refunds%rowtype;
  v_key      text;
  v_legs     jsonb;
  v_result   jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if char_length(v_note) not between 10 and 500 then
    raise exception 'reason_required';
  end if;
  select x.request_id, x.fee_payment_id into v_request, v_fee_id from public.fee_refunds x where x.id = p_refund_id;
  if not found then
    raise exception 'not_found';
  end if;
  -- The lock order of apply_fee_refunded: request, fee, refund.
  perform 1 from public.requests r where r.id = v_request for update;
  if v_fee_id is not null then
    select f.* into v_fee from public.fee_payments f where f.id = v_fee_id for update;
  end if;
  select x.* into v_ref from public.fee_refunds x where x.id = p_refund_id for update;
  if v_ref.status = 'done_by_hand' then
    return jsonb_build_object('status', 'ok', 'replayed', true);
  end if;
  if v_ref.status <> 'failed' then
    raise exception 'invalid_state';
  end if;
  -- D249: a failed refund may have reached the card; the relay retries it (reading the payment's refunds first)
  -- before anything is recorded as done by hand.
  if v_ref.retries < 1 then
    raise exception 'retry_first';
  end if;

  v_key := case v_ref.kind when 'fee' then 'fee:' || v_ref.fee_payment_id || ':refund'
                           else 'late:' || v_ref.psp_payment_id || ':refund' end;
  if v_ref.kind = 'fee' then
    if v_fee.status <> 'paid' or v_ref.amount <> v_fee.amount or v_ref.currency <> v_fee.currency
       or v_ref.psp_payment_id is distinct from v_fee.psp_payment_id then
      raise exception 'invalid_state';
    end if;
    update public.fee_payments set status = 'refunded' where id = v_fee.id;
    v_legs := jsonb_build_array(
      jsonb_build_object('account', case v_fee.kind when 'commission' then 'commission_refunds' else 'provider_fee_refunds' end,
                         'amount', v_ref.amount),
      jsonb_build_object('account', 'psp_clearing', 'amount', -v_ref.amount));
  else
    v_legs := jsonb_build_array(
      jsonb_build_object('account', 'refunds_due', 'amount', v_ref.amount),
      jsonb_build_object('account', 'psp_clearing', 'amount', -v_ref.amount));
  end if;
  update public.fee_refunds set status = 'done_by_hand', finished_at = now(), fail_cause = null where id = v_ref.id;

  v_result := jsonb_build_object('status', 'refunded', 'fee_refund_id', v_ref.id, 'kind', v_ref.kind,
                                 'fee_payment_id', v_ref.fee_payment_id, 'psp_payment_id', v_ref.psp_payment_id,
                                 'psp_refund_id', null, 'by_hand', true, 'amount', v_ref.amount,
                                 'currency', v_ref.currency, 'alerts', '[]'::jsonb);
  v_result := public.post_journal(case v_ref.kind when 'fee' then 'fee_refund' else 'late_refund' end, v_key,
                                  v_ref.currency, v_ref.region, v_legs, v_ref.fee_payment_id, v_result);

  insert into public.audit_log (actor_id, action, entity_type, entity_id, region, old_value, new_value)
  values (v_uid, 'fee.refund_done_by_hand', 'fee_refunds', v_ref.id::text, v_ref.region,
          jsonb_build_object('status', 'failed', 'fail_cause', v_ref.fail_cause, 'retries', v_ref.retries),
          jsonb_build_object('status', 'done_by_hand', 'fee_payment_id', v_ref.fee_payment_id,
                             'journal_id', (v_result ->> 'journal_id')::uuid, 'note', v_note));
  return jsonb_build_object('status', 'ok', 'replayed', false, 'journal_id', (v_result ->> 'journal_id')::uuid);
end;
$$;

revoke all on function public.admin_mark_refund_done(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.admin_mark_refund_done(uuid, text) to authenticated;

-- ══ 5. The heartbeat's sweep and a late success ════════════════════════════════
-- outbox_health passes each failed refund row to mark_refund_failed, so an older row of a retried refund is a no op,
-- and returns those rows as stale_refund_rows (the heartbeat does not alert them). Grants are kept by replace.

create or replace function public.outbox_health()
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_oldest  bigint;
  v_failed  jsonb;
  v_row     jsonb;
  v_marked  jsonb;
  v_stale   jsonb := '[]'::jsonb;
begin
  select coalesce(floor(extract(epoch from now() - min(o.next_attempt_at)))::bigint, 0) into v_oldest
    from public.outbox_events o
   where o.status = 'pending' and o.next_attempt_at <= now();

  with picked as (
    select o.id from public.outbox_events o
     where o.status = 'failed' and o.alerted_at is null
     order by o.id
     limit 100
       for update skip locked),
  stamped as (
    update public.outbox_events o set alerted_at = now()
      from picked where o.id = picked.id
    returning o.id, o.kind, o.region, o.payload)
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'region', s.region, 'payload', s.payload)
                            order by s.id), '[]'::jsonb)
    into v_failed
    from stamped s;

  for v_row in select x from jsonb_array_elements(v_failed) x loop
    if v_row ->> 'kind' = 'refund.request' then
      begin
        -- D249: bound to this row, so an older row of a retried refund changes nothing; it is named as stale.
        v_marked := public.mark_refund_failed((v_row -> 'payload' ->> 'fee_refund_id')::uuid, 'unknown',
                                              (v_row ->> 'id')::uuid);
        if (v_marked ->> 'stale')::boolean is true then
          v_stale := v_stale || jsonb_build_array(v_row ->> 'id');
        end if;
      exception when others then
        null;
      end;
    end if;
  end loop;

  return jsonb_build_object('oldest_due_seconds', v_oldest, 'failed', v_failed, 'stale_refund_rows', v_stale);
end;
$$;


-- apply_fee_refunded, as in 20261119090000_money_core, but a late success on a failed refund clears its cause
-- (fee_refunds_fail_cause_failed). Grants are kept by replace.

create or replace function public.apply_fee_refunded(p_fee_refund_id uuid, p_psp_refund_id text)
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_request  uuid;
  v_fee_id   uuid;
  v_fee      public.fee_payments%rowtype;
  v_ref      public.fee_refunds%rowtype;
  v_key      text;
  v_stored   jsonb;
  v_legs     jsonb;
  v_result   jsonb;
begin
  if p_fee_refund_id is null or p_psp_refund_id is null or char_length(p_psp_refund_id) not between 1 and 200 then
    raise exception 'validation_failed';
  end if;

  -- The lock order: request, fee, refund.
  select x.request_id, x.fee_payment_id into v_request, v_fee_id from public.fee_refunds x where x.id = p_fee_refund_id;
  if not found then
    raise exception 'not_found';
  end if;
  perform 1 from public.requests r where r.id = v_request for update;
  if v_fee_id is not null then
    select f.* into v_fee from public.fee_payments f where f.id = v_fee_id for update;
  end if;
  select x.* into v_ref from public.fee_refunds x where x.id = p_fee_refund_id for update;

  v_key := case v_ref.kind when 'fee' then 'fee:' || v_ref.fee_payment_id || ':refund'
                           else 'late:' || v_ref.psp_payment_id || ':refund' end;
  if v_ref.status = 'done' then
    if v_ref.psp_refund_id is distinct from p_psp_refund_id then
      raise exception 'idempotency_conflict';
    end if;
    select j.response into v_stored from public.ledger_journals j where j.idempotency_key = v_key;
    return v_stored || '{"replayed": true}'::jsonb;
  end if;
  if v_ref.status not in ('queued', 'failed') then
    raise exception 'invalid_state';
  end if;

  if v_ref.kind = 'fee' then
    if v_fee.status <> 'paid' or v_ref.amount <> v_fee.amount or v_ref.currency <> v_fee.currency
       or v_ref.psp_payment_id is distinct from v_fee.psp_payment_id then
      raise exception 'invalid_state';
    end if;
    update public.fee_payments set status = 'refunded' where id = v_fee.id;
    v_legs := jsonb_build_array(
      jsonb_build_object('account', case v_fee.kind when 'commission' then 'commission_refunds' else 'provider_fee_refunds' end,
                         'amount', v_ref.amount),
      jsonb_build_object('account', 'psp_clearing', 'amount', -v_ref.amount));
  else
    v_legs := jsonb_build_array(
      jsonb_build_object('account', 'refunds_due', 'amount', v_ref.amount),
      jsonb_build_object('account', 'psp_clearing', 'amount', -v_ref.amount));
  end if;
  -- D249: a late success on a failed refund clears its cause.
  update public.fee_refunds set status = 'done', psp_refund_id = p_psp_refund_id, finished_at = now(), fail_cause = null
   where id = v_ref.id;

  v_result := jsonb_build_object('status', 'refunded', 'fee_refund_id', v_ref.id, 'kind', v_ref.kind,
                                 'fee_payment_id', v_ref.fee_payment_id, 'psp_payment_id', v_ref.psp_payment_id,
                                 'psp_refund_id', p_psp_refund_id, 'amount', v_ref.amount, 'currency', v_ref.currency,
                                 'alerts', '[]'::jsonb);
  v_result := public.post_journal(case v_ref.kind when 'fee' then 'fee_refund' else 'late_refund' end, v_key,
                                  v_ref.currency, v_ref.region, v_legs, v_ref.fee_payment_id, v_result);

  insert into public.audit_log (actor_id, action, entity_type, entity_id, region, old_value, new_value)
  values ((select auth.uid()), 'fee.refunded', 'fee_refunds', v_ref.id::text, v_ref.region, null,
          jsonb_build_object('fee_refund_id', v_ref.id, 'fee_payment_id', v_ref.fee_payment_id,
                             'journal_id', (v_result ->> 'journal_id')::uuid));

  return v_result || '{"replayed": false}'::jsonb;
end;
$$;

