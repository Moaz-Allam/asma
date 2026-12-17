-- R29 (security review of 21, S21-2, S21-3), on the free plan (owner, 2026-12-17, D248). Supabase's MFA
-- verification attempt hook is a Teams plan feature, so the two follow ups are built here instead:
--   1. A lock on wrong authenticator codes: 5 wrong codes in 15 minutes lock the account's codes until the oldest of
--      them is 15 minutes old. Our own forms ask mfa_locked() first and report each answer to mfa_record(). Auth's
--      own per IP limit still bounds a caller that skips our forms; the lock is the app level layer the review asked.
--   2. App factors only on admins: the daily retention task (relay) removes every authenticator factor whose user is
--      not an admin, through Auth's admin API. A stolen customer session that enrols one loses it within a day.

-- ══ 1. Wrong code lock ══════════════════════════════════════════════════════════

create table public.mfa_failures (
  id         bigint generated always as identity primary key,
  user_id    uuid        not null references auth.users (id) on delete cascade,
  failed_at  timestamptz not null default now()
);

create index mfa_failures_user_idx on public.mfa_failures (user_id, failed_at);

alter table public.mfa_failures enable row level security;
-- No API role reads or writes the table; only the two functions below touch it.
create policy mfa_failures_none on public.mfa_failures for all to anon, authenticated using (false) with check (false);
revoke all on table public.mfa_failures from public, anon, authenticated, service_role;

comment on table public.mfa_failures is
  'R29, D248: wrong authenticator codes per user, for the 5 in 15 minutes lock. Written only by mfa_record().';

create function public.mfa_locked()
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select (select count(*) from public.mfa_failures f
           where f.user_id = (select auth.uid()) and f.failed_at > now() - interval '15 minutes') >= 5;
$$;

revoke all on function public.mfa_locked() from public, anon, authenticated, service_role;
grant execute on function public.mfa_locked() to authenticated;

-- A right code clears the caller's failures, but only on an aal2 token: the session a right code just produced, so a
-- direct call cannot wipe the count. A wrong one is recorded (at most 20 kept a quarter hour, so a script cannot grow
-- the table) and rows older than a day go. Answers whether the caller is locked now.
create function public.mfa_record(p_ok boolean)
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_aal2  boolean := coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
begin
  if v_user is null or p_ok is null then
    raise exception 'validation_failed';
  end if;
  delete from public.mfa_failures f
   where f.user_id = v_user and ((p_ok and v_aal2) or f.failed_at < now() - interval '1 day');
  if not p_ok and (select count(*) from public.mfa_failures f
                    where f.user_id = v_user and f.failed_at > now() - interval '15 minutes') < 20 then
    insert into public.mfa_failures (user_id) values (v_user);
  end if;
  return public.mfa_locked();
end;
$$;

revoke all on function public.mfa_record(boolean) from public, anon, authenticated, service_role;
grant execute on function public.mfa_record(boolean) to authenticated;

-- ══ 2. Stray app factors in the daily retention task ════════════════════════════

create or replace function public.retention_candidates(p_limit integer default 200)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 1000);
begin
  return jsonb_build_object(
    'signups', coalesce((
      select jsonb_agg(x.id) from (
        select u.id from auth.users u
         where greatest(u.created_at, u.last_sign_in_at, u.updated_at) < now() - interval '30 days'
           and not exists (select 1 from public.profiles p where p.id = u.id)
         order by u.created_at limit v_limit) x), '[]'::jsonb),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'bucket', x.bucket, 'path', x.path)) from (
        select d.id, d.bucket, d.path from public.retention_due_documents() d
         order by d.id limit v_limit) x), '[]'::jsonb),
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'path', x.path)) from (
        select d.id, d.path from public.retention_due_photos() d order by d.id limit v_limit) x), '[]'::jsonb),
    'orphans', coalesce((
      select jsonb_agg(x.name) from (
        select o.name from storage.objects o
         where o.bucket_id = 'report-photos'
           and o.created_at < now() - interval '24 hours'
           and not exists (select 1 from public.report_photos ph where ph.object_path = o.name)
         order by o.created_at limit v_limit) x), '[]'::jsonb),
    'factors', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'user_id', x.user_id)) from (
        select f.id, f.user_id from auth.mfa_factors f
         where not exists (select 1 from public.profiles p where p.id = f.user_id and p.role = 'admin')
         order by f.created_at limit v_limit) x), '[]'::jsonb));
end;
$$;
