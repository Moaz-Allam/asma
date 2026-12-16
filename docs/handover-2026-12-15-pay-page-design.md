# Handover, 2026-12-15: iyzico pay page design, and the `[draft]` label removal

For the next Claude Code session in `D:\work\web\asma`. Read this, then `AGENTS.md`. Do not reread the context docs;
the map below is what you need. Part A was committed on 2026-12-15 (`94a6139` plus the review fixes) and goes out as its own PR; part B is still in `stash@{0}`.

## Owner rules in force (memory)

- Full autonomy: take the recommended option, record it, list the choices in the final report. Batch gated actions
  into as few prompts as possible.
- Commit or push only when the owner asks. Commit messages go in a file in this session's scratchpad
  (`git commit -F <file>`), never a fixed name in shared temp. Never force push.
- CI is GitHub only: locally run only `npm run typecheck`, `npm run lint`, `npm run lint:rtl`, `npm test`
  (and Prettier). No local Docker, pgTAP, e2e or builds. GitHub's `checks`, `database`, `e2e` gate merges; merge
  with auto merge once green (memory `auto-merge-when-green`). The repo stays public until launch (D228).
- Chat in caveman mode; code, commits, docs in normal prose.
- UI work reads the live Claude Design project through the `claude_design` MCP. **It failed to connect on
  2026-12-07 (HTTP 403, login has no Claude Design access): the owner runs `/design-login`.** Fallback used:
  `docs/design/` (screen `docs/design/screens/customer/s7.jpg`, logo `docs/design/logo.jpg`).

## Where it stands

`origin/master` is `568308d` (fix(map): load MapLibre worker in production, #82), unchanged since 2026-12-07.
Two pieces of work are open, both uncommitted.

| Work | Where | State |
| --- | --- | --- |
| A. iyzico pay page design | branch `feat/pay-page-design` (checked out), working tree | ✅ built, local checks green, **not seen rendered**, not committed |
| B. Remove the `[draft] ` label | `git stash` entry `stash@{0}` ("remove-draft-markers"), made on branch `feat/remove-draft-markers` | ✅ done, unit tests green at the time, parked; owner decisions open |

`stash@{1}` ("pre-08-amend: local tracker R11 branch protection row + .mcp.json") is old and unrelated: leave it, and
never commit `.mcp.json`.

## A. iyzico pay page design (owner request 2026-12-07)

The owner asked to read iyzico's integration docs and design the payment page with the iyzico logo and ours.

### What iyzico's docs say (read 2026-12-07)

- CheckoutForm initialize: `POST https://api.iyzipay.com/payment/iyzipos/checkoutform/initialize/auth/ecom`. The
  answer carries `paymentPageUrl` (iyzico's hosted page, a redirect) and `checkoutFormContent` (an embeddable script),
  plus `token`. `locale` is `tr` (default) or `en`. `callbackUrl` is required, SSL only.
- **The hosted form cannot be styled**: no logo, colour or theme options are documented.
- **iyzico requires the "iyzico ile Öde", Visa and Mastercard logos on the merchant's website** and offers one logo
  package: https://docs.iyzico.com/ek-bilgiler/iyzico-logo-paketi (the attachment is `/files/atvFPw0JlPZTWxpJvenn`
  on that site). Downloads from the shell failed (curl error 43, PowerShell connection closed): the owner downloads it.
- Sources: https://docs.iyzico.com/en/payment-methods/direct-charge/checkoutform/cf-implementation/cf-initialize ,
  https://docs.iyzico.com/odeme-metotlari/odeme-formu

### Owner decisions (asked 2026-12-07)

1. **Our page, then iyzico** (recommended, chosen): keep the redirect to iyzico's hosted page (D93) and design our
   own pay page around it. Embedding `checkoutFormContent` was declined (an iyzico script on our page, CSP, spec
   0011-09 and 08b changes).
2. **Logo band in the footer and on the pay pages** (recommended, chosen), so the site meets iyzico's rule.

Neither is in the decision log yet: add a D row for each when committing (next free number after the last D in
`context/progress-tracker.md`; D232 was the last seen).

### What was built

| File | Change |
| --- | --- |
| `lib/payments/logos.ts` (new) | `PAYMENT_LOGOS_READY = false`, `PAYMENT_LOGO_BAND = '/payments/iyzico-logo-band.svg'`, `BRAND_LOGO = '/brand/aldebyani-logo.jpg'` |
| `components/shared/PaymentLogos.tsx` (new) | The required band. Ready: iyzico's file through `next/image` (`unoptimized`, sizes `sm` 180×24, `md` 260×34). Not ready: three plain text chips ("iyzico ile Öde", "Visa", "Mastercard"), never a redrawn logo. `dir="ltr"`, `aria-label` from `Payment.brand.logosAlt` |
| `components/features/payments/PaymentHandoff.tsx` (new) | `PaymentHandoff({ kind, amount, currency })`: our logo (56px, round), a dashed line with a lock, then "iyzico ile Öde"; below, the fee kind (`Payment.receipt.kinds`), the attempt's amount through `MoneyDisplay` (never computed, rule 4) and a cash line for each side. `SecurePaymentPanel()`: "Secure payment with iyzico", the card details line, `PaymentLogos` |
| `app/[locale]/(payments)/pay/[attemptId]/page.tsx` | Handoff above `CheckoutWaiter`, panel below, only when the payer's region uses iyzico (`REGION_CONFIG[user.region].psp === 'iyzico'`); currency from `REGION_CONFIG[...].currency` |
| `app/[locale]/(payments)/pay/[attemptId]/return/page.tsx` | Same layout, `mode="return"` |
| `components/layout/SiteFooter.tsx` | `PaymentLogos size="sm"` beside the language switcher. Note: `SiteFooter` is on public pages only; `AppShell` (signed in) has no footer |
| `public/brand/aldebyani-logo.jpg` (new) | Copy of `docs/design/logo.jpg` (807×807 JPG, 57 KB, blue circle) |
| `public/payments/` (new, empty) | Where iyzico's band goes |
| `messages/{ar,en,tr}.json` | New `Payment.brand`: `handoff`, `iyzico`, `visa`, `mastercard`, `logosAlt`, `cashNoteCustomer`, `cashNoteProvider`, `secureTitle`, `secureBody`. Turkish written directly (D232 allows it) |
| `context/ui-registry.md` | Rows `PaymentHandoff`, `SecurePaymentPanel`, `PaymentLogos` after `CheckoutWaiter` |

Unchanged on purpose: `CheckoutWaiter` (polling, redirect, states), the money path, `lib/psp`, the relay, CSP.

### Checks run (2026-12-07)

`npm run typecheck`, `npm run lint`, `npm run lint:rtl`, Prettier check, `npm test` (78 files, 1887 passed): all green.
**Not done:** a visual check. The pay page needs a real payment attempt: payments are off in the cloud
(`payments_enabled` off), and local Docker is off limits. The e2e journeys that open the pay page
(`e2e/commission-payment.spec.ts`, `e2e/provider-fee-reveal.spec.ts`) run on GitHub's `e2e` job and will render it.
The footer can be checked now on the dev server landing page (`asma-dev`, port 3000) at 390 and 1280px, `ar` `tr` `en`.

### Next steps for A

1. ✅ Done 2026-12-15: the official `iyzico-logo-pack.zip` (1.2 MB, linked from docs.iyzico.com/en/add-ons/iyzico-logo-pack)
   was read and its SVGs checked (no script, no external reference). `public/payments/` holds the colour band
   (429×32: iyzico ile Öde, Mastercard, Visa, American Express, troy), the white band, and the horizontal checkout
   marks (`iyzico-ile-ode.svg` for `tr`, `pay-with-iyzico.svg` otherwise). `PAYMENT_LOGOS_READY` and the text chip
   fallback are gone; `PaymentHandoff` shows iyzico's mark. Footer checked in the browser at 390 and 1280px in
   `ar`, `tr`, `en`. The iyzico API facts for 08b are in `context/library-docs.md` (Payments, iyzico).
2. Optional, ask: a transparent PNG or SVG of our logo would look sharper than the JPG circle at 56px.
3. Consider: an e2e assertion that the pay page shows the secure panel (`Payment.brand.secureTitle`) in all three
   locales, and that the band is in the footer. Not written yet.
4. Commit (owner asks first), PR `feat/pay-page-design` against `master`, PR body ends with the Claude Code line.
   Reviews: `slice-reviewer`; `/check review` on a different model. No money logic changed, so no security review is
   strictly owed, but the page sits on the payment path: say so in the PR.
5. Possible follow ups, ask first: the s7 design's step bar (Offers → Chosen → **Pay** → Contacts) on the pay page;
   iyzico's site rule also lists pages a merchant must have (privacy, distance selling contract, delivery and
   returns, about, contact; from iyzico's help centre, unverified for our model): check with the owner and B10.

## B. Remove the `[draft] ` label (owner request 2026-12-07, parked in `stash@{0}`)

The owner asked to remove every `[draft]` label from the content.

- Done in the stash: `[draft] ` stripped from all 168 strings in each of `messages/ar.json`, `en.json`, `tr.json`
  (none left). `tests/launch-gate.test.ts`: the test that required the label on four legal keys now requires that
  no `[draft]` remains. `tests/seo.test.ts`: "holds a draft out of search" became "lets the legal pages into search
  once no draft marker remains" (`legalPageIsFinal` now true). Unit tests and `npm run launch:gate` passed on
  2026-12-07 (the gate still fails for other reasons: `SAMPLE_DATA`, borrowed photos D109, empty `APP_SITE_URL`).
- Consequences to tell the owner (already told once, no answer yet):
  1. `/terms` and `/privacy` become indexable (`lib/seo/site.ts`, `legalPageIsFinal`), yet their bodies still say
     they are drafts ("These terms are a draft and are being reviewed.", and the same in `ar`, `tr`). Ask: remove
     that sentence in all three locales? B10 (legal text from the lawyer) is still open.
  2. The service agreement PDF still prints `[draft] ` on every heading and paragraph: the template lives in the
     database (`agreement_templates` versions `draft-1`, `draft-2`, seeded by migrations
     `20261204090000_service_agreement.sql` and `20261206090000_structured_address.sql`, both in the cloud). Old
     migrations are never edited. Removing it needs a new migration with a new template version, pgTAP changes
     (`supabase/tests/42_service_agreement.test.sql` line ~178 and `45_structured_address.test.sql` line ~340 assert
     the label), `tests/agreements-render.test.ts`, and the e2e specs that pass `'draft-2'` as the version
     (`e2e/*.spec.ts`), then a cloud push. Ask before building it.
  3. Docs still describe the marker: `AGENTS.md` (launch:gate row), `context/i18n.md` §7, `context/code-standards.md`,
     comments in `app/[locale]/(public)/terms/page.tsx`, `privacy/page.tsx`, `components/features/ratings/RatingSummary.tsx`.
     Update them with a decision row overriding D100 for `[draft]`.
- To restore: commit A first (both touch `messages/*.json`), then `git checkout feat/remove-draft-markers`,
  `git rebase master` if master moved, `git stash pop stash@{0}`. Different lines change, so it should apply
  cleanly; if not, re-run the strip instead of hand-merging:
  `node -e` reading each file, `s.split('"[draft] ').join('"')`, `JSON.parse` check, write back.

## Gotchas found this session

- `messages/*.json` are CRLF in the working tree. A script that rewrites them must write CRLF
  (`(JSON.stringify(j, null, 2) + '\n').replace(/\n/g, '\r\n')`) or every line shows as changed.
- Token names: there is no `rounded-chip` or `text-caption`. Radii: `xs sm field field-sm block card row tile panel`;
  type: `meta chip label body-s body subhead title-s title amount amount-s ...` (see `app/globals.css`).
- `lib/region/index.ts` is `server-only`; a client component may only `import type` from it.
- `next/image` is fine for public files; never for signed Storage links (see `ProviderFileReview.tsx`).
- curl in Git Bash failed with error 43 on a plain download; PowerShell `Invoke-WebRequest` also failed for
  docs.iyzico.com. Do not keep retrying; ask the owner for the file.

## Project position (for orientation)

- Built and merged: 00 to 20b, the design-system restyle (#79), the Turkish translation (#78), the map worker fix (#82).
- The tracker's **Next** line (`context/progress-tracker.md` line 10) is stale: it still says 20b is next. 20b merged
  (PR #77, `b7076c8`). Per `context/build-plan.md`, next is **21, launch hardening** (STRIDE review of auth, the
  reveal, fees, callbacks; RLS performance; a load check; admin two step login D96; backups). Update the line
  when you next touch the tracker.
- 08b (the real iyzico driver in `lib/psp`) waits on S1 (iyzico account facts) and B3 (PSP facts). Until then
  `PSP_DRIVER` is `off` in the cloud and `fake` in e2e; the pay page design above works with both.
- Open owner items worth naming: S1, S4, S5, S16 (legal text), S20 and S22 (Twilio Verify in the cloud Phone
  provider), S43, S44, S45; blockers B2, B3, B5 to B10. Real calls owed before G1: 02 AC-29, 03 AC-26, 04 AC-27,
  05 AC-25, 06 AC-21, 09 AC-16, 10 AC-17, 01b AC-13.
