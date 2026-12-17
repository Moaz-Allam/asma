-- R29 (security review of 21, S21-2, S21-3, S21-4), on the Pro plan without added cost (owner, 2026-12-17, D248).
-- Supabase's MFA verification attempt hook needs the Teams plan, so what is built here is narrower:
--   1. A cap on authenticator codes through our own forms: each try is counted BEFORE it goes to Auth, at most 5 a
--      quarter hour per admin, and a right code (an aal2 token) clears the count. A caller who skips our forms and
--      calls Auth's verify endpoint directly is NOT counted; only Auth's per IP limit bounds that (S21-2 stays open
--      for the hook). The cap stops a slow guesser using our pages and a burst of parallel submits.
--   2. App factors only on admins: the daily retention task (relay) removes every authenticator factor whose user is
--      not an admin, ends that user's sessions and raises an alert (a factor on a customer means a stolen session).
--   3. promote_to_admin drops the account's existing factors and sessions, so a factor enrolled before the promotion
--      never becomes an admin's second step.

-- ══ 1. The code cap ═════════════════════════════════════════════════════════════

create table public.mfa_attempts (
  id            bigint generated always as identity primary key,
  user_id       uuid        not null references auth.users (id) on delete cascade,
  -- D14: the admin's own region, from the profile.
  region        text        not null references public.regions (code) on delete restrict,
  attempted_at  timestamptz not null default now()
);

create index mfa_attempts_user_idx on public.mfa_attempts (user_id, attempted_at);

alter table public.mfa_attempts enable row level security;
-- No API role reads or writes the table; only the two functions below touch it.
create policy mfa_attempts_none on public.mfa_attempts for all to anon, authenticated using (false) with check (false);
revoke all on table public.mfa_attempts from public, anon, authenticated, service_role;

comment on table public.mfa_attempts is
  'R29, D248: authenticator code tries per admin in the last 15 minutes, counted before each try goes to Auth.';

-- Reserves one try for the calling admin: true when the try may go to Auth, false when 5 tries were made in the last
-- 15 minutes. Serialised per user, so parallel submits cannot all pass. Older rows are pruned on every call.
create function public.mfa_attempt()
  returns boolean
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_region text;
begin
  if v_user is null then
    raise exception 'validation_failed';
  end if;
  select p.region into v_region from public.profiles p where p.id = v_user and p.role = 'admin';
  if not found then
    raise exception 'forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('mfa_attempts:' || v_user::text, 0));
  delete from public.mfa_attempts a where a.user_id = v_user and a.attempted_at <= now() - interval '15 minutes';
  if (select count(*) from public.mfa_attempts a where a.user_id = v_user) >= 5 then
    return false;
  end if;
  insert into public.mfa_attempts (user_id, region) values (v_user, v_region);
  return true;
end;
$$;

revoke all on function public.mfa_attempt() from public, anon, authenticated, service_role;
grant execute on function public.mfa_attempt() to authenticated;

-- Clears the caller's tries, only on an aal2 token: the session a right code just produced. A direct call on an aal1
-- token changes nothing.
create function public.mfa_clear()
  returns void
  language sql
  volatile
  security definer
  set search_path = ''
as $$
  delete from public.mfa_attempts a
   where a.user_id = (select auth.uid())
     and coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
$$;

revoke all on function public.mfa_clear() from public, anon, authenticated, service_role;
grant execute on function public.mfa_clear() to authenticated;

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

-- Ends every session of an account whose stray app factor the retention task removed; refuses an admin.
create function public.retention_end_sessions(p_user uuid)
  returns integer
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_count integer;
begin
  if exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin') then
    return 0;
  end if;
  delete from auth.sessions s where s.user_id = p_user;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.retention_end_sessions(uuid) from public, anon, authenticated, service_role;
grant execute on function public.retention_end_sessions(uuid) to service_role;

-- ══ 3. A promotion starts from no factor and no session ═════════════════════════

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

  -- R29 (D248): a factor enrolled before the promotion (perhaps from a stolen session) must not become the admin's
  -- second step, and no older session carries over. The new admin signs in again and enrols.
  delete from auth.mfa_factors f where f.user_id = v_profile.id;
  delete from auth.sessions s where s.user_id = v_profile.id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, region, old_value, new_value)
  values (auth.uid(), 'account.promoted', 'profile', v_profile.id::text, v_profile.region,
          jsonb_build_object('role', v_profile.role), '{"role": "admin"}'::jsonb);
end;
$$;

revoke all on function public.promote_to_admin(text) from public, anon, authenticated, service_role;
