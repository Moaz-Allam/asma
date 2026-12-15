-- R18, the email carry overs owed before S43 turns mail on (security review
-- `docs/reviews/2026-11-19-feat-13-transactional-email-security.md`, items 3 and 4).
--
-- 1. emails_housekeeping also ends every pending `email.send` row whose `send_until` has passed, as `done` with
--    `stale`, so a confirmation token never waits in a pending row when the relay is not kicked (item 3).
--    outbox_strip_token drops the token on that update. The job runs hourly instead of daily.
-- 2. profiles.email refuses the characters Resend refuses in an address: angle brackets, quotes, commas,
--    semicolons, parentheses, square brackets and backslash (item 4). Added NOT VALID, then validated only when
--    no existing row breaks it, so the push never fails on a row already stored; a row that does keeps being
--    refused by Resend, and that refusal alerts as before.
--
-- The third R18 item, an alert when emails_enabled is on but the driver is `off`, lives in lib/relay/email.ts.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. The housekeeping (R18 item 3).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.emails_housekeeping()
  returns integer
  language plpgsql
  volatile
  security definer
  set search_path = ''
as $$
declare
  v_stale    integer;
  v_deleted  integer;
begin
  -- A mail past its send_until never makes sense again (email_context answers `stale`), so it ends here without a
  -- send. Only pending rows: a claimed row belongs to a run, and its lease ends it.
  update public.outbox_events o
     set status = 'done', done_at = now(), next_attempt_at = null, last_error = 'stale'
   where o.kind = 'email.send'
     and o.status = 'pending'
     and o.payload ? 'send_until'
     and (o.payload ->> 'send_until')::timestamptz <= now();
  get diagnostics v_stale = row_count;

  -- R-9: a confirmation ends at the first of its use, its revoke and its expiry; 30 days later it is deleted.
  delete from public.email_confirmations c
   where least(c.used_at, c.revoked_at, c.expires_at) < now() - interval '30 days';
  get diagnostics v_deleted = row_count;

  return v_stale + v_deleted;
end;
$$;

revoke all on function public.emails_housekeeping() from public, anon, authenticated, service_role;

-- cron.schedule replaces a job of the same name, so this is safe to run again.
select cron.schedule('emails-housekeeping', '17 * * * *', $$select public.emails_housekeeping()$$);

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. The address characters (R18 item 4).
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.profiles
  add constraint profiles_email_plain check (email is null or email !~ '[<>"'',;()\[\]\\]') not valid;

do $$
begin
  if not exists (select 1 from public.profiles p where p.email ~ '[<>"'',;()\[\]\\]') then
    alter table public.profiles validate constraint profiles_email_plain;
  else
    raise notice 'profiles_email_plain left not valid: a stored address breaks it';
  end if;
end;
$$;

-- email_confirmations copies the address from the profile, so it can hold only what the profile allowed.
