# Review: feat/pay-page-design (commit 94a6139 on origin/master 568308d)

Reviewer: Sonnet 5.5 (author on a different model). Scope: `git diff origin/master...HEAD`, read only. Local checks were
not rerun.

## Verdict: ship with fixes

The change is small and clean. The "no money, PSP, relay or CSP code changed" claim holds. Nothing here blocks the merge.
The fixes below are about copy on a finished payment and one docs value that should be confirmed.

## What was checked

- **No money, PSP, relay, CSP change.** The diff touches no file under `lib/money`, `lib/psp`, `lib/relay`,
  `lib/pricing`, `lib/security/csp.ts`, `next.config.ts`, `proxy.ts` or `supabase/`. The only `lib/` change is the new
  `lib/payments/logos.ts` (constants and one pure function). The two pages gain a region read and two display
  components. The amount shown is `page.status.amount`, the attempt's own figure, never computed (rule 4 holds).
- **CSP.** `img-src` is `'self' blob: data:` plus Supabase. Every new image is same origin (`/payments/*.svg`,
  `/brand/*.jpg`), so no CSP change is needed.
- **Server components.** `PaymentHandoff`, `SecurePaymentPanel` and `PaymentLogos` are synchronous and have no
  `'use client'`, so `useTranslations` and `useLocale` are valid (same pattern as `SiteFooter`). Both pages call
  `setRequestLocale` first.
- **next/image.** `unoptimized` on the SVGs is correct (no `dangerouslyAllowSVG` needed, no optimizer detour). Width and
  height equal each file's `viewBox`, with `h-auto` so the ratio holds. `BRAND_LOGO` is a JPG that goes through the
  optimizer, which is fine.
- **Accessibility.** `role="img"` with `aria-label` on the handoff strip, children `alt=""` or `aria-hidden`: correct,
  one announced label. Sections use `aria-labelledby` pointing at real ids (`handoff-title`, `secure-title`). The logo
  band has a real `alt` in all three locales. The ids are unique per page.
- **RTL.** Flex order follows direction, so in `ar` the strip reads Aldebyani on the right, iyzico on the left, which is
  the correct reading order. No physical direction classes (lint:rtl green). The band is a bitmap like SVG, so `dir="ltr"`
  on it does nothing (see finding 4).
- **Messages.** `Payment.brand` has the same 6 keys in `ar`, `en`, `tr`; all 6 are used (`handoff`, `cashNoteCustomer`,
  `cashNoteProvider`, `secureTitle`, `secureBody` in `PaymentHandoff.tsx`; `logosAlt` in `PaymentLogos.tsx`). Files are
  LF in the index and CRLF in the working tree, as the repo expects; the diff has no stray line endings. The only other
  edit is the trailing comma on `successBodyFee`.
- **Removed keys.** `Payment.brand.visa`, `.mastercard`, `.iyzico` and `PAYMENT_LOGOS_READY` do not exist on
  origin/master (`git grep` finds none) and nothing in `tests/`, `e2e/`, `app/`, `components/` or `lib/` references them.
  Nothing is left dangling. No test or e2e spec mentions `Payment.brand`, `PaymentLogos` or the footer band, so the new
  components have no direct test (finding 5).
- **Footer.** `SiteFooter` is rendered only by `app/[locale]/(public)/layout.tsx`, so the band shows on public pages
  only. Using the band as a plain `<img>` means the SVG gradient ids of the two band copies cannot collide.

## Findings

1. **Minor, `app/[locale]/(payments)/pay/[attemptId]/return/page.tsx:27-30` and the pay page equivalent.** The handoff
   strip ("From Aldebyani to iyzico, over a secure connection") and the secure panel render for every status, including
   after a verified `paid`, `failed` or `expired` result on the return page. After success the page then says the payer
   is being handed to iyzico while the waiter says the fee is paid. Hide `PaymentHandoff` (or swap its caption) when
   `page.status` is terminal, or on the return page. Copy only, no money impact.
2. **Minor, `context/library-docs.md` (new iyzico section, "Sandbox cards" bullet).** "Sandbox 3DS code `123456`" and the
   refund window "within 365 days" are not cross checkable from this repo, and I recall iyzico's published sandbox 3DS
   code being a different number. The section header already says "confirm each in the sandbox (B3)", so this is not
   wrong to merge, but mark these two as unverified in the bullet so 08b does not copy them into an e2e fixture.
3. **Minor, `components/layout/SiteFooter.tsx:29-31`.** The footer shows iyzico's band on every locale and region site
   wide, including `ar` visitors whose region (KSA) has no iyzico (the page is region neutral). It follows iyzico's
   branding rule and Turkey is the only live region, so this is acceptable; note it for when KSA goes live (then gate by
   region or keep, on purpose).
4. **Nit, `components/shared/PaymentLogos.tsx:23`.** `dir="ltr"` on an `<img>` has no effect and the comment ("stay left to
   right in every locale") over claims. Drop the attribute and rely on the SVG itself, or set `dir` on a wrapper if text
   direction were relevant.
5. **Nit, tests.** No unit test covers `iyzicoMark(locale)` (tr gives the Turkish mark, `ar` and `en` give English) or that
   every `Payment.brand.*` key exists in all three files. A short test in `tests/` would hold the mapping and the "Arabic
   uses the English mark" decision. An e2e screenshot of the pay page would be the other way to cover the layout, but it is
   not needed to merge.
6. **Nit, scope hygiene.** The commit also carries `.gitignore` (`.codegraph/`) and `docs/handover-2026-12-15-pay-page-design.md`.
   The handover says "Nothing in this handover is committed or pushed yet" and describes a second open piece of work
   (the `[draft]` label removal) that is not in this diff, so it is stale the moment it is merged. Drop it from the PR or
   edit that line. `public/brand/aldebyani-logo.jpg` is the only new brand file; the design source `docs/design/logo.jpg`
   is the same mark, so keep one copy of record if they differ.
7. **Nit, `components/features/payments/PaymentHandoff.tsx:49-52`.** The dashed connector is `h-px` with `border-t-2`
   (the border is taller than the box, harmless with `box-sizing: border-box` but the intent is unclear). Use `h-0
   border-t-2` for clarity.

## Doc accuracy (`context/library-docs.md`, `context/ui-registry.md`)

The iyzico section matches how `lib/psp` will use it (HMAC IYZWSv2, `paymentPageUrl` redirect, signature order, no
idempotency key, so look up before retry), and it states the open KYC question (`identityNumber`) honestly. The registry
rows match the built components, paths and sizes (`sm` 268px is `max-w-67`, `md` 320 to 376px is `max-w-80` and
`lg:max-w-94`). D233 and D234 are present in the tracker.
