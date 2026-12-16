# Load check (spec 0011-21 AC-5)

Runs on **staging only** (S34), with the fake PSP. `scripts/load.mjs` refuses the production site and the production
Supabase project.

## Before

1. Staging is live: its own Supabase project, `PSP_DRIVER=fake`, payments on for `TR`, the fake fence open.
2. Seed fixture accounts on staging (customers and approved providers with a setup covering one service and zone).
   Write them to a local JSON file outside the repo: `[{ "phone": "+90…", "password": "…", "role": "customer" }]`.
3. Write a journey file for that service: `serviceId`, `zoneId`, `addonIds`, `answers`, `startDate`, `startHour`,
   `address` (the structured shape of 20b), `notes`, `message`, `agreementVersion`, `locale`.
4. Seed volume for the explain plans: at least 10,000 requests, 50,000 applications and 5,000 unlocked jobs.

## Run

```powershell
$env:LOAD_BASE_URL = 'https://<staging site>'
$env:LOAD_SUPABASE_URL = 'https://<staging ref>.supabase.co'
$env:LOAD_SUPABASE_KEY = '<staging publishable key>'
$env:LOAD_USERS = 'C:\path\outside\repo\load-users.json'
$env:LOAD_JOURNEY = 'C:\path\outside\repo\load-journey.json'
node scripts/load.mjs
```

It runs 50 virtual users for 10 minutes (`LOAD_VUS`, `LOAD_MINUTES`) and writes `docs/reviews/<date>-load.md`. It
exits 1 when any page or action has a p95 of 1 second or more, or any 5xx.

## Explain plans

On the seeded staging database (SQL editor, as `postgres`, with the claims of a real fixture user set), run
`explain (analyze, buffers)` for each RLS heavy read and paste the plans under the results:

- `request_applicants` and `request_offers` (a customer with many offers)
- `provider_feed` (a provider with a wide setup)
- `request_contacts` (an unlocked job)
- `provider_jobs` (each tab) and the customer's requests list
- `admin_requests` and `admin_revenue` (a month and a day grain)

Any sequential scan on a large table gets an index in a migration, then the plan is run again.
