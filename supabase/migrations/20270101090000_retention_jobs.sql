-- Spec 0011-21 AC-6: the retention jobs. One daily relay task (`retention`, pg_cron through relay_kick) removes:
--   * abandoned sign ups: an Auth user with no profile 30 days after sign up (D101), through the Auth admin API;
--   * rejected or abandoned provider files after `provider_file_retention_days` (D114), nothing while it is unset;
--   * report photos `report_photo_retention_days` after their report was handled (the object and its row; the
--     report text stays), nothing while it is unset;
--   * `report-photos` objects never registered after 24 hours (0011-14 X-6).
-- Storage objects and Auth users go only through their APIs, so the database names what is due and forgets a row
-- only once its object is gone. Every function here is the relay's (service_role), none is on the API for users.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. The two periods: whole days, 30 to 3650, per region (one typo cannot wipe evidence a day after handling). Unset means the job does nothing for that kind.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.platform_settings
  add constraint platform_settings_retention_days_valid check (
    case when key not in ('provider_file_retention_days', 'report_photo_retention_days') then true
         when jsonb_typeof(value) <> 'number' then false
         -- Digits only, so `30.0` (kept as written by jsonb) can never reach the integer cast below.
         when (value #>> '{}') !~ '^[0-9]{1,4}$' then false
         else (value #>> '{}')::integer between 30 and 3650 end);

create function public.retention_days(p_region text, p_key text)
  returns integer
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select (s.value #>> '{}')::integer
    from public.platform_settings s
   where s.region = p_region and s.key = p_key and jsonb_typeof(s.value) = 'number';
$$;

revoke all on function public.retention_days(text, text) from public, anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. What is due. Each reads the rules once, so the list and the forget agree.
-- ═══════════════════════════════════════════════════════════════════════════

-- An Auth user with no profile, 30 days after its last sign up attempt, sign in or change (a code sent long ago and
-- verified today must not be removed mid onboarding). profiles.id references auth.users on delete restrict, so an
-- onboarded account cannot be removed even if this were wrong.
create function public.retention_signup_due(p_user uuid)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
     where u.id = p_user
       and greatest(u.created_at, u.last_sign_in_at, u.updated_at) < now() - interval '30 days'
       and not exists (select 1 from public.profiles p where p.id = u.id));
$$;

revoke all on function public.retention_signup_due(uuid) from public, anon, authenticated;
grant execute on function public.retention_signup_due(uuid) to service_role;

-- A file older than the period that is either rejected (its period after review), or belongs to a provider who never
-- submitted (draft) or was rejected, with no change, decision or upload inside the period. Approved, pending and
-- suspended providers keep every file that is not itself rejected.
create function public.retention_due_documents()
  returns table (id uuid, bucket text, path text)
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select d.id, o.bucket_id::text, d.storage_path::text
    from public.provider_documents d
    join public.providers p on p.id = d.provider_id
    left join storage.objects o on o.id = d.object_id
    cross join lateral (select public.retention_days(d.region, 'provider_file_retention_days') as days) k
   where k.days is not null
     and d.uploaded_at < now() - make_interval(days => k.days)
     and (   (d.status = 'rejected' and d.reviewed_at < now() - make_interval(days => k.days))
          or (p.status in ('draft', 'rejected')
              and greatest(p.updated_at, p.decided_at) < now() - make_interval(days => k.days)
              -- A provider who came back and uploaded inside the period is active again: keep all their files.
              and not exists (select 1 from public.provider_documents d2
                               where d2.provider_id = p.id
                                 and d2.uploaded_at >= now() - make_interval(days => k.days))));
$$;

revoke all on function public.retention_due_documents() from public, anon, authenticated, service_role;

-- A photo of a report handled longer ago than the period of the report's region.
create function public.retention_due_photos()
  returns table (id uuid, path text)
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select ph.id, ph.object_path::text
    from public.report_photos ph
    join public.problem_reports r on r.id = ph.report_id
    cross join lateral (select public.retention_days(r.region, 'report_photo_retention_days') as days) k
   where k.days is not null
     and r.status = 'handled'
     and r.handled_at < now() - make_interval(days => k.days);
$$;

revoke all on function public.retention_due_photos() from public, anon, authenticated, service_role;

-- The storage guard's question: may the retention job remove this report-photos object now?
create function public.report_photo_object_due(p_name text, p_created_at timestamptz)
  returns boolean
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select case
    when exists (select 1 from public.report_photos ph where ph.object_path = p_name)
      then exists (
        select 1
          from public.report_photos ph
          join public.problem_reports r on r.id = ph.report_id
         where ph.object_path = p_name
           and r.status = 'handled'
           and r.handled_at < now() - make_interval(days => coalesce(
                 public.retention_days(r.region, 'report_photo_retention_days'), 1000000)))
    else p_created_at < now() - interval '24 hours'
  end;
$$;

revoke all on function public.report_photo_object_due(text, timestamptz) from public, anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. The relay's two calls: the list, then the forget once the objects are gone.
-- ═══════════════════════════════════════════════════════════════════════════

create function public.retention_candidates(p_limit integer default 200)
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
         order by o.created_at limit v_limit) x), '[]'::jsonb));
end;
$$;

revoke all on function public.retention_candidates(integer) from public, anon, authenticated;
grant execute on function public.retention_candidates(integer) to service_role;

-- Deletes the named rows that are still due and whose object no longer exists; a row whose object the relay could
-- not remove stays for the next run. Returns counts only.
create function public.retention_forget(p_documents uuid[], p_photos uuid[])
  returns jsonb
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_documents integer;
  v_photos    integer;
begin
  delete from public.provider_documents d
   where d.id = any (coalesce(p_documents, '{}'::uuid[]))
     and d.id in (select x.id from public.retention_due_documents() x)
     and not exists (select 1 from storage.objects o where o.id = d.object_id);
  get diagnostics v_documents = row_count;

  delete from public.report_photos ph
   where ph.id = any (coalesce(p_photos, '{}'::uuid[]))
     and ph.id in (select x.id from public.retention_due_photos() x)
     and not exists (select 1 from storage.objects o
                      where o.bucket_id = 'report-photos' and o.name = ph.object_path);
  get diagnostics v_photos = row_count;

  return jsonb_build_object('documents', v_documents, 'photos', v_photos);
end;
$$;

revoke all on function public.retention_forget(uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.retention_forget(uuid[], uuid[]) to service_role;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. The report-photos guard lets the retention job remove what is due, and nothing else.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.report_photos_storage_guard()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_role  text := coalesce(current_setting('role', true), '');
  v_id    text;
  v_user  uuid;
begin
  if v_role not in ('authenticated', 'service_role', 'anon') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'INSERT' then
    if new.bucket_id <> 'report-photos' then
      return new;
    end if;
    v_id := split_part(coalesce(new.name, ''), '/', 2);
    if v_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      -- X-4: one upload at a time per report, so two cannot both pass the count.
      perform pg_advisory_xact_lock(hashtextextended('report-photos:' || v_id, 14));
    end if;
    -- Only the reporter. A direct upload arrives as authenticated and is checked against the signed in user.
    -- Storage (v1.96) first runs the caller's policies and this trigger in a probe as the caller, then writes the
    -- row as service_role with `owner` taken from the caller's token: that write is checked against its owner.
    -- A service role write with no owner carries no user and is refused; anon is always refused.
    v_user := case v_role when 'authenticated' then (select auth.uid())
                          when 'service_role'  then new.owner
              end;
    if v_user is null
       or not public.report_photo_store_allowed(v_user, new.name) then
      raise exception 'upload_refused' using errcode = '42501';
    end if;
    return new;
  end if;
  -- Spec 0011-21 AC-6: the retention job (the relay, as service_role) may remove a photo that is due: never
  -- registered after 24 hours, or registered on a report handled longer ago than the region's period.
  if tg_op = 'DELETE' and old.bucket_id = 'report-photos' and v_role = 'service_role'
     and public.report_photo_object_due(old.name, old.created_at) then
    return old;
  end if;
  if (tg_op = 'UPDATE' and (old.bucket_id = 'report-photos' or new.bucket_id = 'report-photos'))
     or (tg_op = 'DELETE' and old.bucket_id = 'report-photos') then
    raise exception 'upload_refused' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4b. The provider buckets get a delete guard for service_role: a file a document row points to goes only when it is
--     due, so a provider who submits between the list and the remove keeps their files. Objects no row points to stay
--     removable, as for their owner (D114). Signed in users are still governed by the bucket policies.
-- ═══════════════════════════════════════════════════════════════════════════

create function public.provider_files_delete_guard()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if old.bucket_id in ('provider-documents', 'provider-photos')
     and coalesce(current_setting('role', true), '') = 'service_role'
     and exists (select 1 from public.provider_documents d where d.object_id = old.id)
     and not exists (select 1 from public.retention_due_documents() x
                      join public.provider_documents d on d.id = x.id
                     where d.object_id = old.id) then
    raise exception 'delete_refused' using errcode = '42501';
  end if;
  return old;
end;
$$;

revoke all on function public.provider_files_delete_guard() from public, anon, authenticated, service_role;

create trigger provider_files_delete_guard
  before delete on storage.objects
  for each row execute function public.provider_files_delete_guard();

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. The task and its schedule: once a day, 03:41 UTC.
-- ═══════════════════════════════════════════════════════════════════════════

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


select cron.schedule('relay-retention', '41 3 * * *', $$select public.relay_kick('retention')$$);
