# Review: feat/iyzico-merchant-pages (commit 525ff2c on f9bb57f)

Reviewer: Sonnet 5.5 (author on a different model). Scope: `git diff f9bb57f..525ff2c`, read only. Local checks were not
rerun. I read the Turkish text as a careful non lawyer: where I am not sure of a legal point I say so.

## Verdict: ship with fixes

The code is clean and follows the repo's patterns. Nothing here touches money, PSP, relay, RLS or migrations. The one
real defect is that the provider's fee payment now links a consumer contract that is not theirs (finding 1). The legal
texts are close to the product rules but need the lawyer pass the commit message already promises (B10); a few
statements overclaim and are listed below.

## What was checked

- **next-intl.** `getTranslations('Legal')` in a server component after `setRequestLocale(locale)` in the page is the
  correct pattern, and `t.raw('pages.<page>.sections')` returns the object untouched (no ICU parsing, so apostrophes and
  braces in the Turkish text are safe). `generateMetadata` passes `{ locale, namespace }`, which is right because
  `setRequestLocale` has not run there. `LegalDocument` takes `locale` only for the translation note, fine.
- **Next 16 conventions.** `params` is a `Promise` and awaited in both functions; `generateMetadata` returns `Metadata`;
  all six pages sit in the existing `(public)` group, so they get the header, footer and skip link.
- **Catalogue shape.** I ran a script over the three catalogues: no duplicate section heading on any page, no duplicate
  paragraph or list item text inside one section, so the text based React keys do not collide today. Section order comes
  from `Object.values` of keys like `s01`, which are not integer like, so insertion order holds. The shape test also
  pins ar, tr and en to the same keys.
- **Messages.** `Footer.about/contact/distanceSales/refunds` and `Agreement.checkbox` with `<sales>` exist in all three
  files. `Agreement` is already in `client-messages.ts`, so the client component can render the new tag.
- **Accessibility.** One `h1` from `PageHeader`, then `h2` for the company block and each section: order is right.
  `section aria-labelledby="company-details"` points at a real id (one per page). `dd`/`dt` inside `div.contents` inside
  `dl` is valid HTML. Link text is meaningful (an email or a number, a named footer link). `dir="ltr"` is on the right
  things (email, phone, KEP, MERSİS, tax number).
- **RTL.** `ps-6` on the list, `ms-auto` in the footer, no physical classes. `max-w-88ch` and `max-w-60ch` exist as
  tokens in `app/globals.css`.
- **SEO and gate.** `legalPageIsFinal` now returns true everywhere, so the `PRIVATE_PAGE_METADATA` spread on terms,
  privacy and distance sales is dead code but harmless. The sitemap lists all six only when `indexable()`. The launch
  gate reads `company.ts` for `tradeName`, `mersis`, `address`, `kep`, `phone` set to `null`, which is the guard that
  keeps an incomplete contact section off production.

## Findings

1. **Medium, `components/features/agreements/AgreementCheckbox.tsx:61-66` with `components/features/payments/PayButton.tsx:18,76`.**
   The `<sales>` link is rendered for both payers. `PayButton` serves `kind: 'provider_fee'` too, so a provider paying
   their fee is asked to accept the "mesafeli satış sözleşmesi", whose text defines the buyer as "the customer who pays
   the commission" and rests on the consumer's cooling off rules (6502, Yönetmelik). A provider is a trader, not a
   consumer, and the contract is not theirs. Add a prop (for example `showSales`, true only for the customer commission)
   or a second message key for the provider, and test both. The label in all three locales also needs the provider
   variant.
2. **Medium (legal, uncertain), `messages/tr.json`, `Legal.pages.distanceSales` s05, s08 and `Agreement.checkbox`.**
   The "start now and lose the right to withdraw" point (m.15/1(ğ) as drafted) normally needs the buyer's own express
   request or consent to start before the withdrawal period ends. Here it is one tick that bundles three documents, and
   the label does not say "I ask for the service to start now and understand I lose the right to withdraw". The page text
   says the buyer "accepts" this, but a single bundled tick may not count as that express request. I am fairly (not fully)
   sure. Ask the lawyer, and consider a dedicated sentence or tick on the pay page. Related and also uncertain: the
   Yönetmelik expects the standard withdrawal form (Ek B) with the preliminary information and the period (14 days) to be
   stated; the page says neither, and the pay button should carry the "payment obligation" wording (m.8). Not checked here.
3. **Minor (legal, uncertain), `messages/tr.json`, distanceSales s03 p01.** "tek seferde" (single payment) is a claim
   about the iyzico checkout; if instalments are enabled on the merchant account it becomes false. Remove it or confirm
   against the iyzico setup.
4. **Minor (overclaim), `messages/tr.json`, privacy s12 and contact s02.** "ücretsiz olarak sonuçlandırılır" (answered
   free of charge) and "e-posta ya da KEP adresimize yazılı olarak": under the KVKK applications communiqué, the
   controller may charge a fee in some cases (many pages or media), and an application by plain email is only valid from
   an address already recorded in the controller's system. I am fairly sure of both. Say "niteliğine göre ücretsiz ya da
   Kurulun tarifesindeki ücretle" or just drop "ücretsiz", and say the email must be the one registered with us.
5. **Minor (legal, uncertain), `messages/tr.json`, privacy s04 and s06.** Two statements the product must actually
   satisfy. (a) The criminal record is special category data (m.6) and the page relies on explicit consent taken at
   application; consent that is a condition of becoming a provider is open to challenge, and the selfie compared with
   the ID may count as biometric data if processed automatically (it is manual here, per the product). (b) "KVKK m.9'a
   uygun" for transfers to the EU and the US: since the 2024 change to m.9 a transfer needs an adequacy decision,
   appropriate safeguards (standard contract notified to the Authority) or a listed exception. The sentence is true only
   if those papers exist with Twilio, Vercel, Resend, Cloudflare and the others. Flag both for B10.
6. **Minor, `messages/tr.json`, privacy s05 i03 and s09.** The processors listed (SMS, hosting, email, error tracking,
   analytics, maps, bot protection) and "çerezsiz kullanım analizi" match `AGENTS.md` (Twilio, Supabase, Resend, Sentry,
   PostHog cookieless, MapTiler, Turnstile). Keep this list in step when a vendor changes; there is no test that ties
   the notice to the services. A VERBİS registration line is absent; whether it is needed depends on the company's size,
   so ask.
7. **Minor, `components/shared/LegalDocument.tsx:37`.** `t.raw` on a missing key returns the key path string, not an
   error. `Object.values('Legal.pages.x.sections')` would then map the characters to garbage and render it silently.
   The shape test guards the three catalogues today. A one line guard (`typeof raw === 'object'`, else `notFound()` or
   throw) would fail loud.
8. **Nit, `components/shared/LegalDocument.tsx:56,59,66`.** Keys are the heading, paragraph and item text. They are
   unique today (checked) but any edit that repeats a sentence in one section triggers a duplicate key warning. Use the
   catalogue key (`s01`, `p01`) by returning `[key, text]` pairs from `parts()`.
9. **Nit, `lib/seo/site.ts:25-28`, pages `terms`, `privacy`, `distance-sales`.** `legalPageIsFinal` can no longer be
   false once the marker is gone, and the sitemap and metadata branches are unreachable. It still protects a future
   draft, so keeping it is fine, but a comment saying so avoids a later "dead code" cleanup that loses the guard.
10. **Nit, `app/[locale]/(public)/contact/page.tsx:20` and `lib/legal/company.ts`.** Until the owner fills the nulls, the
    contact and privacy text says "the email or KEP address on this page" while the KEP row is not shown. The launch gate
    stops this at G3, so only a preview shows it. Fine, but do not set `APP_SITE_URL` on a production deployment before
    the gate passes, because `legalPageIsFinal` no longer holds these pages out of the index.
11. **Nit, tests.** `tests/legal-pages.test.ts` checks shape, key phrases and the checkbox tag, but nothing renders
    `LegalDocument` (company rows left off when null, the translation note only for non Turkish locales) and nothing
    covers finding 1. The e2e footer walk with axe in three locales covers the rendering at the real level, so this is
    optional.

## Statements that look right (confidence in brackets)

- 6563 aracı hizmet sağlayıcı wording, platform not a party to the home service, not responsible for the job (fairly sure).
- 6502 / Yönetmelik reference, m.15/1(ğ) as the "performance started with the consumer's approval" exception (fairly sure).
- Refund "en geç on dört gün" after a withdrawal notice (sure).
- KVKK m.5/2 grounds named, m.6 for the criminal record, the m.11 rights list, 30 days to answer (sure); the only point
  I doubt is the "ücretsiz" wording (finding 4).
- Consumer arbitration committee limits "her yıl ilan edilen" with no figure, which avoids a stale number (good).
- The texts match the lifecycle in `AGENTS.md`: cash outside the platform, contact reveal after both fees, automatic
  refund before the reveal, none after it without admin review, three failed picks then refund.
