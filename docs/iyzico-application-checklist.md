# iyzico application checklist (checked 2026-12-15)

Sources: iyzico help centre (iyzico.com/destek/yardim-merkezi), the Sanal POS, Pazaryeri POS and Hesap Oluştur pages,
and docs.iyzico.com (integration checklist, live vs sandbox, sandbox, testing and validation). Pages carry a 2025
copyright: confirm anything doubtful with iyzico. API facts for 08b are in `context/library-docs.md`.

- Sandbox sign-up (anyone, no documents): https://sandbox-merchant.iyzipay.com/auth/register
- Live application: https://www.iyzico.com/isim-icin/hesap-olustur → **Kurumsal Hesap Oluştur** → panel **Başvuru
  Yap** → **Başvuruyu Tamamla**; the contract is accepted in the panel. Approval in about 24 hours.

Status key: ✅ done · ⚠️ partly · ❌ missing · 👤 owner only

## A. Eligibility

| Item | Status |
| --- | --- |
| A company (anonim, limited or şahıs şirketi) or an association; individuals get Link only | 👤 |
| The payout IBAN's holder matches the name on the tax plate | 👤 |
| Business model not on the excluded list (consultancy, auctions, call-centre sales, forex, …): home services marketplace is not listed | ✅ |
| Platform or marketplace: describe the model to iyzico first through "Bize Ulaşın". Ours: the platform is the merchant of record for its own two fees only; the job price is cash between customer and provider, never through iyzico; no sub-merchants | 👤 |

## B. Documents (PDF, PNG or JPEG, up to 10 MB, uploaded in the panel)

| Item | Status |
| --- | --- |
| İmza sirküleri | 👤 |
| Vergi levhası | 👤 |
| Partners' ID copies | 👤 |
| IBAN (a bank letter or statement front page if the online check fails) | 👤 |
| Licences for what is sold, if the sector needs one | 👤 ask iyzico; none known for a listing platform |

## C. What the website must show

| Item | Status | Where / what's missing |
| --- | --- | --- |
| Site ready, with services and prices | ⚠️ | Live, but the catalog is demo data; launch categories and prices are B5, B6 |
| SSL on the payment page | ✅ | Vercel certificates for `aldebyanigroup.com` and `www`; the card page itself is iyzico's |
| "iyzico ile Öde", Visa, Mastercard logos | ⚠️ | Built in PR #84 (footer band, pay pages); live after it merges |
| Gizlilik politikası (privacy) | ✅ | `/privacy`: privacy policy and KVKK notice (D235) |
| Mesafeli satış sözleşmesi | ✅ | `/distance-sales`, with the ön bilgilendirme; linked from the tick before each payment |
| Teslimat ve iade şartları (for a service, the service's own terms) | ✅ | `/refunds` |
| Hakkımızda (about) | ✅ | `/about` |
| İletişim section reachable from the home page | ✅ | `/contact`, in the footer of every public page |
| İletişim: ticaret unvanı, MERSİS, head office address (company) or name, tax number, address (esnaf) | 👤 | Fill in `lib/legal/company.ts`; empty fields are left off the page |
| İletişim: KEP address, email, phone | ⚠️ 👤 | Email shown (`info@aldebyanigroup.com`, a Hostinger mailbox, active 2026-12-15; someone must read it); KEP and phone from the client |
| Kullanım koşulları (terms) | ✅ | `/terms` |

## D. Technical go-live

| Item | Status |
| --- | --- |
| Sandbox account and keys (S1) | 👤 |
| The iyzico driver (08b): today `PSP_DRIVER` is off and the iyzico slot refuses | ❌ |
| Sandbox test cases (iyzico's TC-POS, TC-3DS, TC-REF, TC-WH lists) | ❌ after 08b |
| Webhook URL in the panel (`/api/psp/webhook`) and the `X-IYZ-SIGNATURE-V3` switch-on (mail entegrasyon@iyzico.com) | 👤 after 08b |
| Live keys in Vercel, never the sandbox ones | 👤 |
| Live smoke test: 1 TRY with a real card, check the webhook, cancel the same day | after approval |

Note: the sandbox 3DS code is given as `283126` on one docs page and `123456` on another; check in the sandbox.

Legal texts: drafted from the product rules, not by a lawyer; have a lawyer review them (B10). They stay visible but out of search until `lib/legal/review.ts` says `LEGAL_REVIEWED = true`. The texts quote the 24 hour pay window and three picks: if admin changes `payment_window_hours` or `max_reselections`, change the texts too.

## What to do now

1. **Today, no blocker:** open the sandbox account (S1) and put the keys in `.env.local`; this unblocks 08b.
2. **Before the live application:** have the company documents ready; send iyzico the "Bize Ulaşın" message about the
   model; add the five missing or draft pages (session A of `docs/plans/2026-12-15-three-cloud-sessions.md`) with the
   company details; merge PR #84; have real categories and prices live.
3. **Then apply**, and finish 08b and the sandbox tests while iyzico reviews.
