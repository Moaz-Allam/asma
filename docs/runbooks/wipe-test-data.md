# Wipe test data from production (AC-8)

Before launch, the production project still holds test and demo accounts (R4: previews shared it until staging). The
**owner** runs this, not an agent: the bash guard blocks linked resets and data wipes by design.

## Before

1. Staging exists and previews point at it (staging.md), so no preview writes to production again.
2. Take a backup (Database, Backups) and note its time.
3. Confirm the target: the dashboard shows project `aldebyani` and the ref in `docs/launch-setup.md`; the CLI's linked
   ref (`npx supabase projects list`) is the same.

## Wipe

1. Reset the database to the migrations, **without the seed**: `npx supabase db reset --linked --no-seed`. This drops
   every table and reapplies every migration in `supabase/migrations`. Never leave out `--no-seed`: `config.toml`
   turns seeding on, and `supabase/seed.sql` is for the local stack only. It turns payments and mail on for TR and
   creates the Vault secret `fake_psp_allowed = 'true'`, the one fence that stops a fake payment from booking a real
   fee (reviews 2026-12-16).
2. Remove the test sign ins: Authentication, Users, delete every user (the reset does not clear `auth.users` on every
   CLI version; check the list is empty).
3. Empty the private buckets in Storage (`provider-documents`, `report-photos`, `service-agreements`): the reset
   removes the object rows but not always the files.
4. Seed the launch settings from S17 (fees, windows, retention days, the catalog from B5 and B6) through the admin
   console, never by copying from staging.
5. Set the relay's Vault secrets again if the reset removed them (`relay_secret`, `relay_url`, S33), and check the
   schedules run (relay-stalled.md).
6. Promote the first admin and enrol their app (admin-authenticator.md).

## Check

First the fences. Both must hold before anything else:

```sql
-- No row: the fake payment fence is closed.
select name from vault.secrets where name = 'fake_psp_allowed';
-- Each value as S17 says (payments and mail stay 'false' until S37 and S43).
select region, key, value from public.platform_settings
 where key in ('payments_enabled', 'emails_enabled') order by 1, 2;
```

Then every public table. Every count but the seeded settings, regions and catalog must be 0. This lists every table,
so a table added later is never missed:

```sql
select format('select %L t, count(*) from %I.%I', schemaname || '.' || tablename, schemaname, tablename)
  from pg_tables where schemaname = 'public' order by tablename;
```

Run the statements it prints (joined with `union all`). The quick check for the most important ones:

```sql
select 'profiles' t, count(*) from public.profiles
union all select 'providers', count(*) from public.providers
union all select 'requests', count(*) from public.requests
union all select 'applications', count(*) from public.applications
union all select 'fee_payments', count(*) from public.fee_payments
union all select 'ledger_entries', count(*) from public.ledger_entries
union all select 'outbox_events', count(*) from public.outbox_events
union all select 'audit_log', count(*) from public.audit_log
union all select 'ratings', count(*) from public.ratings
union all select 'problem_reports', count(*) from public.problem_reports
union all select 'service_agreements', count(*) from public.service_agreements
union all select 'auth.users', count(*) from auth.users;
```

`profiles` and `auth.users` hold only the admin(s). Record the wipe in the decision log.
