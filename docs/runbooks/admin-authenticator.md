# Admin authenticator: enrol, deploy order, recovery

Spec 0011-21 AC-1, D240. Admins sign in with their phone and password (or a code), then a six digit code from an
authenticator app (Supabase Auth MFA, TOTP). The database trusts admin power only on a token whose `aal` is `aal2`.

## The deploy order (once)

0. Before the merge, list every admin in production and keep only the real ones. The first app enrolled on an
   account wins, so an admin account nobody has enrolled yet can be claimed by whoever holds its password or a
   reset code (slice review, 2026-12-16). Demo admins from the client demo must go:
   `select p.id, p.phone, p.full_name from public.profiles p where p.role = 'admin';`
   Demote or delete each demo or unknown admin (ask the owner first; there is no demotion function yet). Each real
   admin enrols in person, with the owner, right after the deploy. Every enrolment raises the alert
   `admin_factor_enrolled` in Sentry: one per admin is expected, any other is checked.
1. Merge PR #80. Vercel deploys the app with `/admin/security`. The database still has the old `is_admin()`, so the
   console keeps working for anyone who passes the new page.
2. Check the cloud project has TOTP on: Supabase dashboard, Authentication, Multi factor (TOTP enrol and verify are on
   by default). The local stack sets them in `supabase/config.toml`.
3. Each admin signs in and opens `/tr/admin/security` (any admin page sends them there). Press "Set up the app", scan
   the QR code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Aegis), type the
   six digit code. The console opens.
4. Only then push the migration `20261210090000_launch_hardening` (it makes `is_admin()` need `aal2`). Because a later
   dated migration is already in the cloud, the push needs `--include-all`. Read it back:
   `select pg_get_functiondef('public.is_admin()'::regprocedure);` shows the `aal` check.
5. Sign out and in again as admin: the code is asked, and the console works after it.

If step 4 runs before an admin enrolled, nothing breaks for good: the admin still reaches `/admin/security` (it only
needs the role), enrols, and the console opens.

## Daily use

- Every new session asks for the code once.
- A wrong code shows an error and can be retried; Supabase rate limits the attempts per IP address. Our own pages
  allow 5 tries a quarter hour per admin, counted before each try reaches Auth; a right code clears the count (D248,
  `mfa_attempts`). This is not a full lock: someone with the password can call Auth's verify endpoint directly, which
  only Supabase's Teams plan hook could count. To lift the cap early, delete the admin's rows in
  `public.mfa_attempts` (SQL editor). A cap that keeps coming back means someone else has the admin's password: change
  it.
- To change the password on the account page, an admin with an app types the current password and the newest code
  from the app (D248): Auth changes a password only on an `aal2` session. The same cap applies.
- An authenticator factor on an account that is not an admin is removed by the daily retention task, which also ends
  that account's sessions and raises the `stray_factor_removed` alert: someone enrolled it from that account's session.
- A promotion (`promote_to_admin`) drops the account's earlier factors and sessions; the new admin signs in again and
  enrols.

## Lost phone or deleted app

The app cannot remove a factor without a code, by design. The owner removes it in the production project, in this
order, every time (the steps between removing the factor and enrolling again are the open window):

1. Supabase dashboard, SQL editor. Find the admin: `select id, phone from auth.users where phone = '90…';`
2. Sign them out everywhere (Authentication, Users, the user, "Sign out") and set a new password for them.
3. Remove their factors: `delete from auth.mfa_factors where user_id = '<id>';`
4. With the owner present, the admin signs in with the new password, is sent to `/admin/security` and enrols a new
   app. The `admin_factor_enrolled` alert fires; it is this one.
5. Record it in the decision log (who, when, why).

An access token already issued keeps its `aal2` until it expires (about an hour); `is_admin()` reads the claim, not
the factor table. Step 2 stops the refresh, so the window ends with the token.

## Adding or removing an admin

Auth needs an email on the sign in record to enrol an app, and admins sign in by phone. `promote_to_admin` gives
each admin `admin-<phone digits>@aldebyani.invalid`, an address that is never confirmed and receives nothing (D243).
Never set an admin's auth email to null by hand: their app could not be enrolled again.

- Add: `select public.promote_to_admin('+90…');` as the owner in the SQL editor; they enrol on their next sign in.
- Remove: there is no demotion function yet (a follow up). Until there is, ask before changing `profiles.role` by
  hand, then remove their factors as above.
