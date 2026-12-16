# Staging project plan (AC-2, S34)

Status: **plan only**. Creating the project is an owner step and may cost money (a second project in an org on Pro is
billed for its compute), so it waits for the owner's yes.

## Why

Until staging exists, previews and production share one database (R4). Test runs, demos and load checks then write
into production, and the pre launch wipe has to remove them.

## Steps (owner)

1. Supabase: create `aldebyani-staging` in `eu-central-1`, in org `aldebyani`.
2. Push every migration to it (`npx supabase link --project-ref <staging ref>`, then `db push`), and link back to
   production afterwards. From then on every migration is pushed twice: staging first, then production.
3. Vault on staging: `relay_secret` and `relay_url` (the preview URL's `/api/relay`, or leave the relay off on
   previews).
4. Vercel, Preview scope: the staging `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, the iyzico sandbox keys, `PSP_DRIVER` (`fake` or `iyzico` with sandbox keys),
   `EMAIL_DRIVER=off` or a test domain.
5. Vercel, both scopes: `SUPABASE_STAGING_REF` and `SUPABASE_PRODUCTION_REF`. From then on `lib/deployment.ts`
   refuses a production deployment on the staging project and a preview on the production project.
6. Redeploy a preview and production; both boot. Then wipe production (wipe-test-data.md).

Load checks (AC-5) and any test with many users run on staging only.

## Limits of the ref check

`lib/deployment.ts` reads the project ref from `NEXT_PUBLIC_SUPABASE_URL` only when it is `https://<ref>.supabase.co`.
A custom Supabase domain gives no ref, and the check passes it (code review 2026-12-16). If a custom domain is ever
set, extend the check before relying on it.
