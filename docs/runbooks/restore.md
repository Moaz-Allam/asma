# Restore a backup, and the restore drill

Spec 0011-21 AC-3. A backup is proven only by restoring it. Production data never goes into staging (previews read
staging).

## Status

**The drill is owed.** It needs Supabase Pro (daily backups, from the launch, D63) or a downloaded backup and Docker
on the owner's machine. Record each drill below.

## The drill

1. Supabase dashboard of production, Database, Backups: note the latest daily backup's time.
2. Restore it **into a new temporary project** (the dashboard's restore to a new project, where the plan offers it),
   or download it and restore into the local stack:
   ```
   npx supabase start
   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f <downloaded backup>
   ```
   Never into staging, never over production.
3. Check it:
   - The migrations list matches the repo's `supabase/migrations`.
   - `ledger_check` for each region (see ledger-unbalanced.md for the SQL) reports no imbalance.
   - Row counts of `profiles`, `requests`, `fee_payments`, `ledger_entries` match production's at the backup time.
   - On a local restore, `npm run db:test` runs pgTAP against the restored schema (the tests create and roll back
     their own rows).
4. Delete the temporary project (or `npx supabase stop --no-backup` locally) the same day: it holds personal data.
5. Write a row below: date, backup time, how long the restore took, the checks, who ran it.

## A real restore

Only the owner decides it, after reading the incident. Restoring production rolls back every payment fact after the
backup: list the iyzico payments and refunds after the backup time first, so they can be re-applied through the
reconcile path. Then restore, run the checks above, and reconcile.

## Drill log

| Date | Backup time | Target | Duration | Checks | By |
| --- | --- | --- | --- | --- | --- |
| (none yet) | | | | | |
