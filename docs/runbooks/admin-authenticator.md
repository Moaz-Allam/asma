# Admin authenticator: enrol, deploy order, recovery

Spec 0011-21 AC-1, D240. Admins sign in with their phone and password (or a code), then a six digit code from an
authenticator app (Supabase Auth MFA, TOTP). The database trusts admin power only on a token whose `aal` is `aal2`.

## The deploy order (once)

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

- Every new session asks for the code once. Verifying the code signs out the admin's other sessions.
- A wrong code shows an error and can be retried; Supabase rate limits the attempts.

## Lost phone or deleted app

The app cannot remove a factor without a code, by design. The owner removes it in the production project:

1. Supabase dashboard, SQL editor. Find the admin: `select id, phone from auth.users where phone = '90…';`
2. Remove their factors: `delete from auth.mfa_factors where user_id = '<id>';`
3. Tell the admin to sign in again: they are sent to `/admin/security` and enrol a new app.
4. Record it in the decision log (who, when, why). If the phone may be in someone else's hands, also change the
   admin's password and sign them out everywhere (Authentication, Users, the user, "Sign out").

## Adding or removing an admin

- Add: `select public.promote_to_admin('+90…');` as the owner in the SQL editor; they enrol on their next sign in.
- Remove: there is no demotion function yet (a follow up). Until there is, ask before changing `profiles.role` by
  hand, then remove their factors as above.
