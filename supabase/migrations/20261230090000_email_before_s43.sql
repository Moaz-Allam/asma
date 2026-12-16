-- R18, the email carry overs owed before S43 turns mail on (security review
-- `docs/reviews/2026-11-19-feat-13-transactional-email-security.md`, items 3 and 4).
--
-- 1. emails_housekeeping also ends every pending `email.send` row whose `send_until` has passed, as `done` with
--    `stale`, so a confirmation token never waits in a pending row when the relay is not kicked (item 3).
--    A claimed row whose 2 minute lease ran out (a run that died and was never kicked again) ends the same way; a late
--    finish_email then finds it no longer claimed and answers stale. outbox_strip_token drops the token on that
--    update. The job runs hourly instead of daily.
-- 2. profiles.email refuses the characters Resend refuses in an address: angle brackets, quotes, commas,
--    semicolons, parentheses, square brackets and backslash (item 4). Added validated: a NOT VALID check would still
--    refuse every later update of a row that breaks it, freezing that profile. A read only count on the cloud
--    (2026-12-15) found no such row; if one appears before the push, the push fails and nothing changes.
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
  -- send: a pending row, or a claimed row whose lease (claim_email_outbox's 2 minutes) ran out. A live claim belongs
  -- to its run.
  update public.outbox_events o
     set status = 'done', done_at = now(), next_attempt_at = null, last_error = 'stale'
   where o.kind = 'email.send'
     and (o.status = 'pending' or (o.status = 'claimed' and o.claimed_at < now() - interval '2 minutes'))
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
  add constraint profiles_email_plain check (email is null or email !~ '[<>"'',;()\[\]\\]');

-- email_confirmations copies the address from the profile, so it can hold only what the profile allowed.
