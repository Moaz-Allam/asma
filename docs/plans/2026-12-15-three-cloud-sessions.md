# Three parallel cloud sessions to launch (plan, 2026-12-15)

Status: **draft, waiting for the owner's go.** Nothing here has started.

## Where we are

- Built and merged: positions 00 to 20b, plus 01b and 19a/19b; the design restyle (PR #79); the Turkish translation
  (PR #78); the map worker fix (PR #82). PR #84 (the iyzico pay page and logo band) is in CI.
- Left to build: **21** (launch hardening, PR #80, conflicting) and **08b** (the real iyzico driver, waits on S1).
- Left before launch: gates G1, G2 and G3, review carry-overs (R12 to R26), real calls owed (AC-13, AC-16, AC-17,
  AC-21, AC-25, AC-26, AC-27, AC-29), owner steps (S1, S20, S22, S43, Vercel Pro), and the blockers B2, B3, B5, B6, B9,
  B10.
- Rough figures: **code about 91% done** (25 of 27 positions, plus the pay page); **launch readiness about 72%**
  (the rest is mostly owner steps, legal text, and real calls against live services).

## Rules for all three sessions

1. **Workflow** (AGENTS.md): spec or spec amendment → build → tests → `npm run verify` → PR → GitHub CI green
   (`checks`, `database`, `e2e`) → `/check review` on a different model + `slice-reviewer` (+ `security-reviewer` on
   money, auth, PII or storage) → fixes → migration pushed to the cloud by the main session (the CLI is logged in here,
   not in the cloud) → merge.
2. **Start point:** `master` after PR #84 merges. Each session works on its own branch (named below), never on
   another session's branch, never force pushes.
3. **No local Docker** in the cloud either: pgTAP and e2e run on GitHub only.
4. **File fences.** Each session touches only its own paths (below). `messages/{ar,en,tr}.json` is shared: each
   session adds or changes keys **only in its own namespaces**, keeps CRLF, and rebases on `master` right before its
   PR. `package.json` / `package-lock.json` belong to session C only. `proxy.ts`, `next.config.ts` and
   `lib/security/csp.ts` belong to session A only.
5. **Migration timestamps** (so names never collide): A `20261210000000`–`20261219235959`, B
   `20261220000000`–`20261229235959`, C `20261230000000`–`20261231235959`.
6. **Merge order:** C's first PR (small UI fixes) → A → B. Whoever merges second rebases.
7. Commit messages in a file, `git commit -F`; PR bodies end with the Claude Code line. Ask the owner before anything
   that costs money, changes an account setting, or touches live data.

## Session A: 21, launch hardening (branch `feat/21-launch-hardening`, PR #80)

**Goal:** spec 0011-21 done and merged; G1 review evidence written.

1. Rebase PR #80 on `master` (it conflicts with #82 and #84: `SiteFooter`, messages, e2e). Keep #84's footer band and
   pay pages as they are.
2. Finish the spec's items: STRIDE security review of auth, the reveal, fees and PSP callbacks
   (`security-reviewer`, written to `docs/reviews/`); RLS performance pass (`get_advisors`, indexes on policy columns);
   admin two-step sign-in (D96) through `lib/auth` and the admin guards; backups and a tested restore runbook; wipe
   test data runbook; staging project plan; error, not-found and loading pages.
3. The iyzico merchant site pages (iyzico help centre rules, `context/library-docs.md`): **Hakkımızda**, an
   **İletişim** section reachable from the home page (trade name, MERSİS, head office address, KEP, email, phone),
   **mesafeli satış sözleşmesi**, **teslimat ve iade** terms for a service, next to the existing privacy and terms
   pages. Text marked `[draft]` until legal sign-off (B10). Footer links in all three locales.
4. Carry-overs that sit in its files: R21 (admin operations), R25/R26 admin items, R22 (01b auth items).

**Paths:** `app/[locale]/(public)/**`, `app/[locale]/(admin)/**`, `app/[locale]/(auth)/**`, `app/**/error.tsx`,
`not-found.tsx`, `loading.tsx`, `lib/auth/**`, `lib/admin-*/**`, `proxy.ts`, `next.config.ts`, `lib/security/**`,
`components/features/admin/**`, `components/features/auth/**`, `docs/runbooks/**`, its migrations.

**Owner inputs:** company details for İletişim (trade name, MERSİS, address, KEP, phone); admin two-step method;
Vercel Pro and a staging project (both cost money: ask first).

## Session B: 08b, the real iyzico driver (branch `feat/08b-iyzico`)

**Goal:** `lib/psp/iyzico` works against recorded sandbox fixtures; ready to switch on once S1 keys arrive.

1. Spec 0011-08b with `/architect` (cross check on another model): IYZWSv2 signing, Checkout Form initialize and
   retrieve, the retrieve signature check, webhook `X-IYZ-SIGNATURE-V3`, refund by `paymentTransactionId`, same-day
   cancel, no idempotency key on iyzico's side (our outbox key and a retrieve-before-retry stand in), `tr`/`en` locale
   only, `paymentGroup` `PRODUCT`, no sub-merchants. Facts in `context/library-docs.md`; confirm each in the sandbox
   (B3).
2. Build the driver behind the existing contract suite (`tests/psp-contract.test.ts`), fixture tests for every
   response shape, the 15 s timeout, and the relay handlers' error mapping.
3. Fix the review debt from PR #84: `my_checkout` returns the attempt's `currency` and `region`; the pay and return
   pages read them instead of the session (migration in B's range, pgTAP, `lib/requests/schemas.ts`).
4. `docs/launch-setup.md`: the iyzico go-live steps (merchant application documents, marketplace model notice through
   "Bize Ulaşın", webhook switch-on mail, 1 TRY live test and same-day cancel).

**Paths:** `lib/psp/**`, `lib/relay/handlers*`, `lib/relay/callback*`, `lib/relay/webhook*`, `lib/relay/reconcile*`,
`lib/payments/**`, `app/[locale]/(payments)/**`, `app/api/psp/**`, `lib/requests/schemas.ts` (checkout part),
`docs/specs/0011-choose-to-launch/0011-08b-*.md`, its migrations, `tests/psp-*`, `tests/relay-*`.

**Owner inputs (blocking the live half only):** S1 sandbox keys; the `buyer.identityNumber` decision (iyzico requires
it: collect the TC number, or send a fixed placeholder iyzico accepts for non-KYC fees; a privacy and KYC question);
the iyzico merchant application.

## Session C: UI fixes, email readiness, dependencies (branch `feat/c-ui-email-deps`)

**Goal:** small, safe PRs that clear the queue.

1. Rebase and finish PR #81 (map, provider navigation, locale persistence). Leave `proxy.ts` to A: if #81 needs a
   proxy change, hand it to A.
2. The `[draft]` label removal kept in `stash@{0}` on the owner's machine is **not** in the cloud: redo it from the
   handover (`docs/handover-2026-12-15-pay-page-design.md`, part B) where the legal text is final, else leave it.
3. R18, the email carry-overs needed before mail goes on (S43): `emails_housekeeping` marks stale `email.send` rows;
   a tighter `profiles.email` check or a quiet `validation_error`; an alert when `emails_enabled` is on but the driver
   is `off`. Then S43 is the owner's switch.
4. Dependencies: close the stale Dependabot PRs (#1–#15, #23) or fold the safe ones into one PR; never TypeScript 7
   (#4) or ESLint 10; `next` group (#83) checked against the advisories; every version pinned and recorded in
   AGENTS.md's stack table.
5. Carry-overs in its files: R19 (reports), R24 (notifications), R23 (ratings UI items).

**Paths:** `components/layout/**` (except the footer band, owned by #84), `lib/maps/**`, `lib/navigation/**`,
`lib/i18n/**`, `lib/email/**`, `lib/relay/email*`, `lib/reports/**`, `lib/notifications/**`, `package*.json`,
`.github/dependabot.yml`, its migrations.

**Owner inputs:** the S43 go (mail on, then `apply_needs_email` a day later).

## What only the owner can do (any time, in parallel)

- Cloudflare Turnstile: add `aldebyanigroup.com` and `www.aldebyanigroup.com` to the widget's hostnames.
- MapTiler: add the new domain to the key's allowed origins (S46).
- Supabase Auth: set Site URL to `https://aldebyanigroup.com` (sign-in is by phone, so low impact).
- S1 (iyzico sandbox and merchant application), S20/S22 (Twilio Verify and the Phone provider), B2/B9/B10 (legal and
  tax sign-off), B5/B6 (launch categories and pricing).
- Rotate the Supabase access token (it appeared in a chat transcript), then update `.mcp.json` and
  `.claude/settings.local.json`.
