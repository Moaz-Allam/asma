-- Position 21, launch hardening (spec 0011-21). Session A, PR #80.
--
-- 1. AC-1, D240: admin power needs two factors. is_admin() is true only on an `aal2` token (a session that passed the
--    authenticator app code) of a profile whose role is admin. Every admin policy and admin function asks is_admin()
--    (the four older JWT role policies were moved onto it in 20261111120000), so this one body change covers them all.
--    The UI ships in the same PR: an admin enrols at /admin/security with an aal1 session (enrolment is Auth's, not
--    ours), so push this migration after the deploy is live and the first admin has enrolled (runbook
--    docs/runbooks/admin-authenticator.md). Until then the old body stays in force.
-- 2. RLS performance pass (performance advisors 2026-12-16): a covering index for every foreign key the advisors
--    found unindexed. Multiple permissive SELECT policies (own + admin) are kept: is_admin() runs once per query in
--    its subselect. No auth_rls_initplan finding is open.
-- 3. R21 (16's carry overs): I-3 ledger_entries(created_at) and requests(created_at) indexes plus a UTC prefilter in
--    admin_revenue; I-1 a count of this admin's street line views in the last hour, for the door's alert; F2 a count
--    only function for the flag badge.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. is_admin(): the profile's role AND an aal2 token (AC-1).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.is_admin()
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
     and coalesce((select p.role = 'admin' from public.profiles p where p.id = (select auth.uid())), false)
$$;

comment on function public.is_admin() is
  'Spec 0011-21 AC-1: true only for an aal2 token (the authenticator app step passed) of a profile whose role is admin.';

revoke all on function public.is_admin() from public, anon, authenticated, service_role;
grant execute on function public.is_admin() to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Covering indexes for the foreign keys the performance advisors found unindexed.
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists agreement_acceptances_application_idx on public.agreement_acceptances (application_id, request_id);
create index if not exists applications_provider_region_idx on public.applications (provider_id, region);
create index if not exists applications_request_region_idx on public.applications (request_id, region);
create index if not exists probation_waivers_provider_region_idx on public.probation_waivers (provider_id, region);
create index if not exists provider_availability_provider_region_idx on public.provider_availability (provider_id, region);
create index if not exists provider_services_provider_region_idx on public.provider_services (provider_id, region);
create index if not exists provider_zones_provider_region_idx on public.provider_zones (provider_id, region);
create index if not exists quality_flags_provider_region_idx on public.quality_flags (provider_id, region);
create index if not exists rating_hides_rating_region_idx on public.rating_hides (rating_id, region);
create index if not exists ratings_application_request_idx on public.ratings (application_id, request_id);
-- The composite leads with application_id, so 17's single column index is redundant (code review R-6).
drop index if exists public.ratings_application_idx;
create index if not exists ratings_request_region_customer_idx on public.ratings (request_id, region, customer_id);
create index if not exists service_agreements_application_idx on public.service_agreements (application_id, request_id);
create index if not exists test_phones_region_idx on public.test_phones (region);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. R21 I-3: date range reads of revenue and the admin request list.
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists ledger_entries_created_idx on public.ledger_entries (created_at);
create index if not exists requests_created_idx on public.requests (created_at);

-- R21 I-3: admin_revenue, unchanged but for the UTC prefilter in `entries`.

create or replace function public.admin_revenue(p_from date, p_to date, p_grain text)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_from  date;
  v_to    date;
  v_rows  jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_grain is null or p_grain not in ('day', 'month') then
    raise exception 'validation_failed';
  end if;
  if p_grain = 'day' then
    if p_to - p_from + 1 > 92 then
      raise exception 'validation_failed';
    end if;
    v_from := p_from;
    v_to := p_to;
  else
    v_from := date_trunc('month', p_from)::date;
    v_to := (date_trunc('month', p_to) + interval '1 month - 1 day')::date;
    if (extract(year from p_to)::integer * 12 + extract(month from p_to)::integer)
       - (extract(year from p_from)::integer * 12 + extract(month from p_from)::integer) + 1 > 24 then
      raise exception 'validation_failed';
    end if;
  end if;

  with entries as (
    select e.region, e.currency, e.account, e.amount,
           case p_grain when 'day' then (e.created_at at time zone g.timezone)::date
                        else date_trunc('month', e.created_at at time zone g.timezone)::date end as bucket,
           (e.created_at at time zone g.timezone)::date as local_day
      from public.ledger_entries e
      join public.regions g on g.code = e.region
     -- R21 I-3: a UTC window a day wider than the asked range on each side (every region's offset is under 14 hours)
     -- lets ledger_entries_created_idx pick the rows; the exact local day filter below still decides.
     where e.created_at >= ((v_from - 1)::timestamp at time zone 'UTC')
       and e.created_at <  ((v_to + 2)::timestamp at time zone 'UTC')
  ), sums as (
    select x.region, x.currency, x.bucket,
           coalesce(-sum(x.amount) filter (where x.account = 'commission_revenue'), 0)::bigint as commission_revenue,
           coalesce(-sum(x.amount) filter (where x.account = 'provider_fee_revenue'), 0)::bigint as provider_fee_revenue,
           coalesce(sum(x.amount) filter (where x.account = 'commission_refunds'), 0)::bigint as commission_refunds,
           coalesce(sum(x.amount) filter (where x.account = 'provider_fee_refunds'), 0)::bigint as provider_fee_refunds,
           coalesce(sum(x.amount) filter (where x.account = 'psp_fees'), 0)::bigint as psp_fees,
           coalesce(-sum(x.amount) filter (where x.account = 'refunds_due' and x.amount < 0), 0)::bigint as late_received,
           coalesce(sum(x.amount) filter (where x.account = 'refunds_due' and x.amount > 0), 0)::bigint as late_refunded
      from entries x
     where x.local_day between v_from and v_to
     group by x.region, x.currency, x.bucket
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'region', s.region, 'currency', s.currency, 'bucket', to_char(s.bucket, 'YYYY-MM-DD'),
           'commission_revenue', s.commission_revenue, 'provider_fee_revenue', s.provider_fee_revenue,
           'commission_refunds', s.commission_refunds, 'provider_fee_refunds', s.provider_fee_refunds,
           'psp_fees', s.psp_fees,
           'net', s.commission_revenue + s.provider_fee_revenue - s.commission_refunds - s.provider_fee_refunds - s.psp_fees,
           'late_received', s.late_received, 'late_refunded', s.late_refunded)
           order by s.region, s.currency, s.bucket), '[]'::jsonb)
    into v_rows
    from sums s;
  return jsonb_build_object('from', to_char(v_from, 'YYYY-MM-DD'), 'to', to_char(v_to, 'YYYY-MM-DD'), 'grain', p_grain,
                            'rows', v_rows);
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════════
-- 4. R21 I-1: how many street lines this admin opened in the last hour. The door raises `address_views_high` past
--    its threshold; the count is the caller's own, nothing else.
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists audit_log_address_viewed_idx on public.audit_log (actor_id, created_at)
  where action = 'request.address_viewed';

create function public.admin_address_views_last_hour()
  returns integer
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return (select count(*)::integer from public.audit_log a
           where a.action = 'request.address_viewed'
             and a.actor_id = (select auth.uid())
             and a.created_at > now() - interval '1 hour');
end;
$$;

comment on function public.admin_address_views_last_hour() is
  'R21 I-1, spec 0011-21: the caller''s own request.address_viewed rows of the last hour, for the address_views_high alert. Admin only (is_admin(), so aal2).';
revoke all on function public.admin_address_views_last_hour() from public, anon, authenticated, service_role;
grant execute on function public.admin_address_views_last_hour() to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. R21 F2: the flag badge reads a count, not a page of flags.
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists deadline_flags_open_idx on public.deadline_flags (raised_at, id) where cleared_at is null;

create function public.admin_flags_open_count()
  returns integer
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  return (select count(*)::integer from public.deadline_flags d where d.cleared_at is null);
end;
$$;

comment on function public.admin_flags_open_count() is
  'R21 F2, spec 0011-21: the number of open deadline flags, for the admin rail''s badge. Admin only (is_admin(), so aal2).';
revoke all on function public.admin_flags_open_count() from public, anon, authenticated, service_role;
grant execute on function public.admin_flags_open_count() to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- R26 (1): admin reads each application's message, or its answers and their snapshot, on the request page, so a
-- report about an offer's text can be reviewed there. 16's body (20261128090000), three keys added to each
-- application. Admin sees the text as written: the contact scanner's hiding is for the customer's card.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.admin_request_detail(p_request_id uuid)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_req   public.requests%rowtype;
  v_out   jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  select r.* into v_req from public.requests r where r.id = p_request_id;
  if not found then
    raise exception 'not_found';
  end if;

  with fees as (
    select f.* from public.fee_payments f where f.request_id = v_req.id
  ), refunds as (
    select x.* from public.fee_refunds x where x.request_id = v_req.id
  ), journals as (
    select j.* from public.ledger_journals j
     where j.fee_payment_id in (select id from fees)
        or j.idempotency_key in (select 'late:' || x.psp_payment_id || ':received' from refunds x where x.kind = 'late'
                                 union all
                                 select 'late:' || x.psp_payment_id || ':refund' from refunds x where x.kind = 'late')
  )
  select jsonb_build_object(
    'request', jsonb_build_object(
      'id', v_req.id, 'region', v_req.region, 'status', v_req.status, 'customer_id', v_req.customer_id,
      'service_name', (select s.name from public.services s where s.id = v_req.service_id),
      'zone_name', (select z.name from public.zones z where z.id = v_req.zone_id),
      'timezone', (select g.timezone from public.regions g where g.code = v_req.region),
      'fixed_price', v_req.fixed_price, 'commission_amount', v_req.commission_amount, 'cash_due', v_req.cash_due,
      'currency', v_req.currency, 'scheduled_start_at', v_req.scheduled_start_at,
      'scheduled_end_at', v_req.scheduled_end_at, 'created_at', v_req.created_at,
      'selected_application_id', v_req.selected_application_id, 'selected_at', v_req.selected_at,
      'payment_deadline', v_req.payment_deadline, 'fee_deadline', v_req.fee_deadline,
      'failed_picks', v_req.failed_picks, 'cancelled_at', v_req.cancelled_at, 'cancelled_by', v_req.cancelled_by,
      'cancel_reason', v_req.cancel_reason, 'closed_at', v_req.closed_at, 'closed_by', v_req.closed_by,
      'actual_started_at', v_req.actual_started_at, 'actual_completed_at', v_req.actual_completed_at,
      'confirm_deadline', v_req.confirm_deadline),
    'applications', coalesce((select jsonb_agg(jsonb_build_object(
        'id', a.id, 'provider_id', a.provider_id, 'provider_name', pr.approved_name, 'status', a.status,
        'selected', coalesce(a.id = v_req.selected_application_id, false), 'created_at', a.created_at,
        'status_changed_at', a.status_changed_at, 'unlocked_at', a.unlocked_at,
        'provider_fee_amount', a.provider_fee_amount,
        'message', a.message, 'answers', a.answers, 'questions_snapshot', a.questions_snapshot)
        order by a.created_at, a.id)
      from public.applications a left join public.providers pr on pr.id = a.provider_id
     where a.request_id = v_req.id), '[]'::jsonb),
    'fees', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'kind', f.kind, 'provider_id', f.provider_id, 'application_id', f.application_id,
        'amount', f.amount, 'currency', f.currency, 'status', f.status, 'paid_at', f.paid_at,
        'psp_payment_id', f.psp_payment_id, 'psp_fee_amount', f.psp_fee_amount, 'created_at', f.created_at)
        order by f.created_at, f.id) from fees f), '[]'::jsonb),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'kind', x.kind, 'fee_payment_id', x.fee_payment_id, 'psp_payment_id', x.psp_payment_id,
        'amount', x.amount, 'currency', x.currency, 'reason', x.reason, 'status', x.status,
        'requested_by', x.requested_by, 'created_at', x.created_at, 'finished_at', x.finished_at)
        order by x.created_at, x.id) from refunds x), '[]'::jsonb),
    'ledger', coalesce((select jsonb_agg(jsonb_build_object(
        'journal_id', j.id, 'kind', j.kind, 'key', j.idempotency_key, 'fee_payment_id', j.fee_payment_id,
        'currency', j.currency, 'created_at', j.created_at,
        'entries', (select jsonb_agg(jsonb_build_object('account', e.account, 'amount', e.amount) order by e.id)
                      from public.ledger_entries e where e.journal_id = j.id))
        order by j.created_at, j.id) from journals j), '[]'::jsonb),
    'flags', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'raised_at', d.raised_at, 'cleared_at', d.cleared_at, 'cleared_by', d.cleared_by,
        'note', d.note) order by d.raised_at, d.id)
      from public.deadline_flags d where d.request_id = v_req.id), '[]'::jsonb),
    'timeline', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'action', l.action, 'actor_id', l.actor_id, 'entity_type', l.entity_type, 'entity_id', l.entity_id,
        'old_value', l.old_value, 'new_value', l.new_value, 'created_at', l.created_at) order by l.created_at, l.id)
      from public.audit_log l
     where (l.entity_type = 'requests' and l.entity_id = v_req.id::text)
        or (l.entity_type = 'fee_payments' and l.entity_id in (select id::text from fees))
        or (l.entity_type = 'fee_refunds' and l.entity_id in (select id::text from refunds))), '[]'::jsonb))
    into v_out;
  return v_out;
end;
$$;

revoke all on function public.admin_request_detail(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_request_detail(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. AC-1, D243: an admin's sign in record carries an email address that can receive nothing. Supabase Auth names a
--    TOTP key after the user's email (`AccountName: user.GetEmail()` in its enrolment) and refuses to enrol a user
--    with none, and our admins sign in by phone. `admin-<phone digits>@aldebyani.invalid` (RFC 2606 reserves
--    `.invalid`) is never confirmed, so it signs nobody in and no mail reaches it; the contact email stays in
--    profiles. promote_to_admin sets it; the admins already promoted get it here.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.admin_auth_email(p_phone text)
  returns text
  language sql
  immutable
  set search_path = ''
as $$
  select 'admin-' || regexp_replace(p_phone, '[^0-9]', '', 'g') || '@aldebyani.invalid'
$$;

comment on function public.admin_auth_email(text) is
  'Spec 0011-21 AC-1, D243: the unreachable auth email an admin needs for an authenticator app (Auth names the TOTP key after it).';
revoke all on function public.admin_auth_email(text) from public, anon, authenticated, service_role;

create or replace function public.promote_to_admin(p_phone text)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles where phone = p_phone;
  if not found then
    raise exception 'no_profile';
  end if;

  update public.profiles set role = 'admin' where id = v_profile.id;

  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb,
         email = coalesce(nullif(email, ''), public.admin_auth_email(v_profile.phone))
   where id = v_profile.id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, region, old_value, new_value)
  values (auth.uid(), 'account.promoted', 'profile', v_profile.id::text, v_profile.region,
          jsonb_build_object('role', v_profile.role), '{"role": "admin"}'::jsonb);
end;
$$;

revoke all on function public.promote_to_admin(text) from public, anon, authenticated, service_role;

update auth.users u
   set email = public.admin_auth_email(p.phone)
  from public.profiles p
 where p.id = u.id
   and p.role = 'admin'
   and coalesce(u.email, '') = '';
