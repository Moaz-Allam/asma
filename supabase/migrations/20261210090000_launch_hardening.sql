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

revoke all on function public.admin_flags_open_count() from public, anon, authenticated, service_role;
grant execute on function public.admin_flags_open_count() to authenticated;
