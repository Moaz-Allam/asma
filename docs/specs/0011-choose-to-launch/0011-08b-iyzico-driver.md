# 0011-08b. The real iyzico driver (position 08b)

Child of [0011](index.md). Follows the cross child contract there and fills the slot [0011-08](0011-08-iyzico-relay.md)
left (its AC-4, the facts (a) to (l)). **High risk: PSP, secrets, money, personal data sent to a third party.**

> **Accepted 2026-12-16 under the owner's standing rule of accepting the recommended options (D239)**: the owner
> answered O-1 and O-2 in chat on 2026-12-15 ("Placeholder (Recommended)", "Real, minimal (Recommended)"). Drafted
> 2026-12-15, written by `/architect` from the iyzico docs read the same day (`context/library-docs.md`,
> iyzico Checkout Form facts; docs.iyzico.com pages for the checkout form, the payment query, refund and cancel, the
> reporting service, the webhook and IYZWSv2 auth). S1 (sandbox keys) is not done, so **every iyzico fact below is from
> the docs only and carries "confirm in sandbox" (B3)** unless marked otherwise. The driver ships on recorded fixtures;
> `PSP_DRIVER=iyzico` keeps refusing until the `IYZICO_*` keys exist. The owner answered **O-1** and **O-2** the same
> day (recommended options, D239). Cross checked on Sonnet the same day (20 findings: 2 Critical, 11 Major, 7 Minor), all
> applied as the rules X-1 to X-20 below. **Where a rule and an AC differ, the rule wins.**

## Summary

`lib/psp/iyzico.ts` stops refusing. Over plain `fetch` (no SDK) it signs every call with IYZWSv2, opens iyzico's hosted
Checkout Form for one fee, reads the result back with the token and checks iyzico's response signature, verifies the
`X-IYZ-SIGNATURE-V3` webhook, reads a payment and its refunds from the reporting service, and refunds by
`paymentTransactionId`, falling back to a same day cancel. iyzico has no idempotency key, so our outbox key stands in:
the relay derives every `conversationId` from our own ids and reads the payment's refunds before every refund try. All
amounts cross the door as integer minor units; iyzico's decimal JSON numbers are read as text, never as a float. One
review debt from PR #84 is paid on the way: `my_checkout` returns the attempt's own currency and region.

## Requirements

**User stories**:
- As the owner, I want real card payments for the two fees through my iyzico merchant account, so that the platform can
  launch in Turkey.
- As the owner, I want a retry, a crash or a doubled message never to charge or refund twice, although iyzico offers no
  idempotency key.
- As a payer, I want iyzico's card page in my language where it has one, and nothing about me sent that iyzico does not
  require.

**Prerequisites**: 08 to 12 merged; PR #86 merged before the pay page part (AC-15). Branch `feat/08b-iyzico`. One
migration in the range `20261220000000` to `20261229235959`. Not needed for the build or the local checks: S1 (sandbox
keys; turns the recorded fixtures into a live sandbox check, B3), S2 (live terms), the go-live steps (AC-16).

**Acceptance criteria**:

- **AC-1, transport and auth.** Every call is `POST` (or `GET` for reporting) to `IYZICO_BASE_URL` + path, JSON in and
  out, with headers `Authorization: IYZWSv2 <base64("apiKey:"+apiKey+"&randomKey:"+randomKey+"&signature:"+sig)>`,
  `x-iyzi-rnd: <randomKey>`, `Content-Type: application/json`, where `sig = hex(HMAC-SHA256(secretKey, randomKey +
  path + body))`, `path` is the URI path without the query string, and `body` is the exact JSON text sent (empty for a
  `GET`). `randomKey` is the epoch milliseconds plus 9 random digits from `crypto.randomInt`, new per call. The body is
  serialised once and the same string is signed and sent. Each `fetch` carries `AbortSignal.timeout(15 s)` on top of
  `createPsp`'s 15 second race, so a hung socket is dropped. **Confirm in sandbox:** the path rule for a `GET` with a
  query, and that an empty body adds nothing. Proof: a unit test of the formula, and the in-memory iyzico of the
  test suite recomputes our header on every call and refuses a wrong one (the docs' worked example omits its secret
  key, so it cannot be replayed).
- **AC-2, configuration and refusal.** `createIyzicoAdapter(config)` takes `{ apiKey, secretKey, baseUrl, fetch? }`.
  `lib/psp/index.ts` reads `IYZICO_API_KEY`, `IYZICO_SECRET_KEY`, `IYZICO_BASE_URL` through `getEnv()` (lint keeps them
  in `lib/psp`); when any is missing it builds the refusing adapter of 08 AC-4 (every call `psp_not_configured`), so a
  deployment without S1 refuses cleanly. `lib/deployment.ts` keeps refusing `iyzico` on a deployment without them (08
  AC-2, unchanged). `IYZICO_WEBHOOK_SECRET` is not used: iyzico signs webhooks with the API secret key (AC-8); it stays
  an optional, unread variable until 21 removes it from `lib/env.ts` and `.env.example`.
- **AC-3, money as text.** A response body is parsed with `JSON.parse` and a reviver that keeps every number's source
  text (`context.source`, Node 24), so `0.20800000`, `5.20000000` and `0E-8` reach the adapter as strings. One module,
  `lib/psp/iyzico-decimal.ts`, turns such a text into an exact decimal (`BigInt` digits and a scale; exponents
  accepted) and from it: (a) **an amount**: integer minor units only when the value has at most two significant
  decimals, is not negative and is at most `MAX_MINOR`; anything else is `psp_bad_response` (rule 4, never a guess);
  (b) **iyzico's cut**: `iyziCommissionRateAmount + iyziCommissionFee` summed exactly, then rounded **once**, half up, to
  minor units (D-2); (c) **the signature text**: the decimal with trailing zeros and a trailing dot removed (`50.00` →
  `50`, `10.50` → `10.5`). Amounts go out as `formatMinorFixed` text (`123.40`), a JSON string. No `Number()` of a
  decimal anywhere in `lib/psp/iyzico*` (a source test).
- **AC-4, initialize** (`POST /payment/iyzipos/checkoutform/initialize/auth/ecom`). Body: `locale` `tr` for `tr`, `en`
  for `en` and `ar` (iyzico's card page has only these two); `conversationId` = attempt id; `price` = `paidPrice` = the
  fee amount; `currency` `TRY`; `basketId` = fee id; `paymentGroup` `PRODUCT`; `callbackUrl`; `enabledInstallments`
  `[1]`; `buyer`, `billingAddress` per O-1 and O-2; one basket item `{ id: fee id, name, category1: 'Hizmet',
  itemType: 'VIRTUAL', price: the fee amount }` with `name` `Aldebyani komisyon` or `Aldebyani hizmet veren ücreti` by
  fee kind; no `shippingAddress` (virtual), no sub-merchant field. A currency other than `TRY` refuses
  `psp_not_configured` with no call (iyzico has no SAR; KSA stays off). Success needs `status: success`, a `token` of 1
  to 500 characters, a `paymentPageUrl`, and, when the answer carries a `signature`, `hex(HMAC-SHA256(secretKey,
  conversationId + ':' + token))` equal to it (constant time; a mismatch is `psp_bad_response`). **Confirm in sandbox:**
  the initialize signature's presence and formula; that item prices must sum to `price`; the decimal text accepted;
  `tokenExpireTime` and the token lifetime (08 AC-4 (k)).
- **AC-5, retrieve** (`POST /payment/iyzipos/checkoutform/auth/ecom/detail`, `{ locale: 'en', token }`). The answer
  maps, in this order: `status: failure` with an error code in `RETRY_CODES` (iyzico's system and timeout errors) or an
  HTTP 5xx → `psp_error`; any other `status: failure` → `expired` (the token is unknown or dead, R-2 of 08: the relay
  abandons only on a `final` check, and reconcile re-checks a finished attempt for 2 hours); `paymentStatus` `SUCCESS`
  with `fraudStatus` `1` → `paid`; `SUCCESS` with `fraudStatus` `0` → `pending` (under review; never paid before
  iyzico approves); `SUCCESS` with `fraudStatus` `-1`, or `FAILURE` → `failed`; `INIT_THREEDS`, `CALLBACK_THREEDS` or no
  `paymentStatus` → `pending`. `paid` requires the response signature: `hex(HMAC-SHA256(secretKey, [paymentStatus,
  paymentId, currency, basketId, conversationId, paidPrice, price, token].join(':')))` with `paidPrice` and `price` as
  signature text (AC-3 (c)), compared in constant time; missing or wrong is `psp_bad_response` and nothing is applied.
  `paid` carries `pspPaymentId` (`paymentId`, 1 to 200 characters), `amount` (`paidPrice`, AC-3 (a)), `currency`
  (`TRY` only, else `psp_bad_response`), `pspFee` (AC-3 (b)), `conversationId`, `basketId`. The relay's checks stay as
  built (08 AC-10: the echoed ids must equal the attempt and fee; 07 decides accept, late or mismatch). **Confirm in
  sandbox:** the answer for an unpaid live token, for an expired token and for an unknown token; `RETRY_CODES`; that
  the signature is present on every `SUCCESS` answer.
- **AC-6, retrieve a payment** (`GET /v2/reporting/payment/details?paymentId=<id>`), for the daily reconcile and the
  refund pre-check. From the one entry of `payments` whose `paymentId` matches (none, or more than one, is
  `psp_bad_response`): `status` from `paymentStatus` and `paymentRefundStatus` (`1` and `NOT_REFUNDED` → `paid`; `1` and
  `PARTIALLY_REFUNDED` → `partially_refunded`; `1` and `TOTALLY_REFUNDED` → `refunded`; anything else → `failed`);
  `amount` = `paidPrice`; `currency`; `pspFee` as AC-3 (b); `refundedAmount` = the sum of `cancels[].refundPrice` and
  `itemTransactions[].refunds[].refundPrice` of the entries iyzico counts as done. A `TOTALLY_REFUNDED` payment whose
  sum differs from `paidPrice` is `psp_bad_response`. **Confirm in sandbox:** the refund entries' field names and which
  `refundStatus` means done; whether the reporting service shows a refund at once or after a delay.
- **AC-7, refund once** (rule 6; iyzico has no idempotency key). `RefundRequest` gains `reference` (our fee refund id),
  which the relay fills. Every try runs: (1) retrieve the payment (AC-6); a failure here retries, and **no refund is
  ever sent blind**; (2) an existing refunded amount equal to the requested amount returns `{ pspRefundId, existing:
  true }`; any other nonzero refunded amount refuses `reconcile_mismatch` (08 AC-11); (3) else `POST /payment/refund`
  with `{ locale: 'en', conversationId: reference, paymentTransactionId, price: amount, currency: 'TRY' }`, where
  `paymentTransactionId` is the payment's only item transaction (none or several is `psp_bad_response`); (4) when the
  refund answers error `10223` (the bank's day is not closed: a same day refund) and the amount is the whole
  `paidPrice`, `POST /payment/cancel` with `{ locale: 'en', conversationId: reference, paymentId }` instead. Any other
  failure retries by the outbox schedule; iyzico itself refuses a refund above what is left, so a refund sent twice
  after a lost answer fails at iyzico and the next try finds it in step (2). `pspRefundId` is
  `iyzico:refund:<paymentId>` on every path (D-3), so a replay after `apply_fee_refunded` always presents the id it
  stored. **Confirm in sandbox:** error `10223` and the cancel answer; that an over refund is refused; the refund window.
- **AC-8, webhook.** Header `X-IYZ-SIGNATURE-V3` (case insensitive), 64 hex characters, compared in constant time with
  `hex(HMAC-SHA256(secretKey, secretKey + iyziEventType + iyziPaymentId + token + paymentConversationId + status))`
  over the parsed JSON body's fields (a missing field is the empty string). Missing or wrong header, a body that does
  not parse, or a field that is not a string or a number is `webhook_invalid`. Event: `token`, `pspPaymentId`
  (`iyziPaymentId`), `eventKey` = `iyzico:` + hex SHA-256 of the signed fields joined with `|` (D-4: iyzico gives no
  event id and its retries carry a new `iyziEventTime`, so R-15's hash of the raw body would not dedupe them; the token
  never appears in clear), `payload` = the allowlisted fields (AC-10). The webhook only queues a check (08 AC-9); it
  moves no money. **Confirm in sandbox:** the header name and formula once iyzico switches V3 on (AC-16), the
  `status` values, and that `iyziPaymentId` is present on a failed payment.
- **AC-9, errors and the relay's mapping.** No network, an abort or the 15 s timeout → `psp_timeout`; HTTP 401 or 403,
  or an auth error code (`AUTH_CODES`) → `psp_not_configured` (08 AC-7 fails the attempt and alerts at once); a body
  that is not JSON, a missing required field, a figure that does not parse, a bad signature → `psp_bad_response`;
  every other refusal → `psp_error`. The relay handlers keep 08's mapping (AC-7, AC-10, AC-11, AC-19), tested per code
  against this adapter with a stub `fetch`. **Confirm in sandbox:** `AUTH_CODES` and `RETRY_CODES`.
- **AC-10, nothing personal kept or logged.** The adapter returns as `raw` only an allowlist: `status`, `errorCode`,
  `errorGroup`, `paymentStatus`, `paymentId`, `fraudStatus`, `price`, `paidPrice`, `currency`, `basketId`,
  `conversationId`, `iyziCommissionRateAmount`, `iyziCommissionFee`, `paymentRefundStatus`, `itemTransactions[]`
  (`paymentTransactionId`, `transactionStatus`, `price`, `paidPrice`), `cancels[]` and `refunds[]` (amount, status and
  id fields), `iyziEventType`, `iyziPaymentId`, `status`; never a card, buyer, token or page URL field (the SQL strip of
  08 R-6 stays behind it). `errorMessage` is not kept (it may echo input). No `log` call in `lib/psp/iyzico*`
  (a source test).
- **AC-11, card page hosts.** `iyzicoCheckoutHosts` lists the hosted page hosts for the sandbox and live API
  (`sandbox-cpp.iyzipay.com`, `cpp.iyzipay.com`); the adapter and `checkoutHostsFor('iyzico')` read the same list (08
  R-5, test). **Confirm in sandbox:** the `paymentPageUrl` host of each environment (08 AC-4 (d)).
- **AC-12, the contract suite runs on iyzico.** `tests/psp-contract.test.ts` runs its shared cases against the iyzico
  adapter over a stub `fetch` that answers from recorded fixtures (`tests/fixtures/iyzico/*.json`, the docs' examples
  with our ids, signatures computed with a test secret): initialize, retrieve paid, failed, pending, review, expired,
  refund once, the existing refund, the other amount refund, retrievePayment paid and refunded, webhook valid,
  invalid and without the header. Plus iyzico only cases: the same day cancel, the over refund, a figure with three
  decimals, `0E-8`, a missing signature, a timeout, HTTP 401. Each fixture records its source page; S1 replaces the doc
  examples with sandbox answers (B3).
- **AC-13, buyer data** (O-1, O-2). `CheckoutRequest.buyer` gains what the owner's answers require, read by
  `checkout_context` (the migration replaces it). Sent: `id` (the payer's profile id), `name` and `surname` (the
  profile's full name split at its last space; a one word name repeats it as the surname), `identityNumber` (O-1),
  `email` (the profile's, else O-2's fallback), `gsmNumber` (O-2), `registrationAddress` and `billingAddress.address`
  (O-2; never the street line), `city` (`psp_buyer_city`), `country` `Turkey`, `ip` only when the attempt has one (the
  docs list it optional: 08 AC-4 (l) answered). `billingAddress.contactName` is the full name.
- **AC-14, `my_checkout` reads the attempt** (review debt, tracker D234). The migration replaces `my_checkout` to also
  return the attempt's `currency` (the fee's) and `region`; `lib/requests/schemas.ts` (the checkout schema) requires
  both; the pay and return pages format the amount and build links from them instead of the session's region. pgTAP
  for the new fields and a payer who is not the attempt's.
- **AC-15, pay pages after PR #86.** AC-11 and AC-14's page part are built only after PR #86 merged and the branch is
  rebased on `master`.
- **AC-16, the go-live steps** are written in `docs/launch-setup.md` (an iyzico section): the merchant application and
  its documents, the marketplace model notice through "Bize Ulaşın" (we take only our own fees, the platform is the
  merchant of record, `paymentGroup` `PRODUCT`, no sub-merchants), the mail to switch on webhook V3, the panel webhook
  URL, the sandbox checks that close B3 (each "confirm in sandbox" above), setting `checkout_hold_minutes` to at least
  the token lifetime, then the live keys, a 1 TRY live payment with a real card and its same day cancel.

## Owner decisions

- **O-1, `buyer.identityNumber`** (answered 2026-12-15, D239: option (a), the placeholder `11111111111`, with iyzico's
  written acceptance as an owner step in the merchant application, `docs/launch-setup.md`). iyzico requires it on every checkout. We do not collect the Turkish ID
  number. Options: (a) a fixed placeholder iyzico accepts for a payer who is not identified (for example `11111111111`),
  confirmed in writing by iyzico during the merchant application, recommended because the fees are small and the payer
  is not a party to any KYC duty of ours; (b) ask every payer for their TC number on the pay page (a new personal data
  field, a KVKK notice change, storage or pass through); (c) wait for iyzico's answer before building.
- **O-2, the other required buyer fields** (answered 2026-12-15, D239: the recommended option). `gsmNumber`, `email` and a `registrationAddress` are required too.
  Recommended: the payer's verified sign in phone (E.164, already proven), the profile email or, when there is none,
  `info@aldebyanigroup.com` (the company address of `lib/legal/company.ts`), and the address `<psp_buyer_city>,
  Türkiye`, never the street line. Alternative: placeholders for the phone as well.

## Decisions taken in the spec (agent, recommended options; the owner accepts with the spec)

- **D-1, no SDK.** `fetch` and `node:crypto` only (08's decision; `iyzipay` stays banned by lint).
- **D-2, the cut is rounded once, half up.** iyzico's cut has up to 8 decimals (`0.20800000 + 0.25000000`); 07 books
  integer minor units. The exact sum is rounded once (rule 4). The daily reconcile computes it the same way, so the two
  never differ by rounding.
- **D-3, a deterministic refund id.** iyzico returns no refund id on the refund answer; a fee is refunded at most once
  (rule 6) and every payment id is its own row, so `iyzico:refund:<paymentId>` is unique and the same on every path.
- **D-4, the webhook key from the signed fields**, replacing R-15's raw body hash for iyzico only (AC-8).
- **D-5, any failure answer on retrieve is `expired`** except the retry codes (AC-5): the relay abandons only on a
  `final` check (2 hours, beyond any token lifetime), and reconcile re-checks finished attempts, so a late truth still
  lands (08 R-1, R-2).

## Amendment rules (cross check, Sonnet, 2026-12-15)

- **X-1, one deadline per call (Critical).** Every adapter method runs under one deadline of 14 seconds from its start,
  inside `createPsp`'s 15 second race. Each `fetch` gets the time left as its abort, and **no call starts with less
  than 3 seconds left** (`psp_timeout` instead), so a refund or cancel is never posted by a continuation the race
  already gave up on. A slow pre-read makes the try time out and the outbox retry it (AC-7's pre-check runs again).
- **X-2, a failure is `expired` only on a known dead token code (Critical).** Replaces AC-5's mapping and D-5: an auth
  code (`AUTH_CODES`) is `psp_not_configured`; a code in `TOKEN_DEAD_CODES` is `expired`; every other failure is
  `psp_error`. `TOKEN_DEAD_CODES` is empty until the sandbox names them (B3), so until then an abandoned card page
  ends by the outbox schedule (its rows fail and alert) instead of `abandon_checkout`. Filling it is a go-live step.
- **X-3, the refund pre-check may lag.** The reporting service may not show a payment or a refund at once. A payment it
  does not list is `psp_error` (retry), never `psp_bad_response`; a refund refused by iyzico is `psp_error`, so the next
  try re-reads. iyzico refusing a refund above what is left (docs `TC-REF-05`, confirm in sandbox) is what keeps a
  re-sent refund from paying twice.
- **X-4, a cancelled payment reads as refunded.** `refundedAmount` sums done entries of `cancels[]` and of every item's
  `refunds[]`; a payment whose sum equals `paidPrice` is `refunded` whatever `paymentRefundStatus` says, a smaller
  nonzero sum `partially_refunded`. So a same day cancel passes the daily compare.
- **X-5, payment ids at most 150 characters**, so `iyzico:refund:<paymentId>` stays within the 200 of `fee_refunds`.
- **X-6, `fraudStatus`.** `SUCCESS` with no `fraudStatus` is `pending` (fail closed). Confirm in sandbox that it is
  always sent; if not, this rule changes before go-live.
- **X-7, the answer must be ours.** `paid` needs the answer's `token` equal to the one we asked about and a
  `conversationId` present (the relay compares it with the attempt, 08 AC-10). Initialize needs the echoed
  `conversationId` equal to the attempt id.
- **X-8, the initialize signature is required**, not optional (AC-4): no signature is `psp_bad_response`. Confirm in
  sandbox.
- **X-9, a refund counts only when** `status` is `success` and the echoed `price` reads as the requested amount; HTTP
  200 with `status: failure` is a refused refund.
- **X-10, after a same day refusal**, the cancel runs; a cancel refused (for example already cancelled) is `psp_error`,
  and the next try finds the cancel in the pre-check (X-4).
- **X-11, one source for the cut**: the top level `iyziCommissionRateAmount` and `iyziCommissionFee` in both the
  retrieve and the reporting answer, rounded once half up. The daily compare tolerates a difference of one minor unit
  on the cut only (the reporting service may round first). Confirm in sandbox.
- **X-12, the webhook key** dedupes a later event with the same type, payment, token, conversation and status (for
  example a fraud review approval sent as `SUCCESS` again); such a later truth is picked up by `reconcile_pending`
  within 15 minutes. Accepted.
- **X-13, HTTP 401 or 403 alone is `psp_error`** (a WAF or rate limit is not a wrong key); only an auth code in the
  body is `psp_not_configured`.
- **X-14, numbers are text.** Every field the mappers compare (`fraudStatus`, `paymentStatus` codes, ids) is compared as
  text; a test keeps a `paymentId` above 2^53 exact.
- **X-15, the transaction id** comes from the reporting answer; a payment with other than one item transaction is
  `psp_bad_response` (we always send one basket item).
- **X-16, one figure three times.** `price`, `paidPrice` and the basket item's `price` are the same text. Refund and
  retrieve a payment refuse any currency but `TRY` with `psp_not_configured`, as initialize does.
- **X-17, names.** A null full name sends `Aldebyani` and `Kullanıcı`; non Latin names are sent as they are. Confirm in
  sandbox that iyzico accepts Arabic letters and the shared placeholder values (O-1, O-2) without a fraud flag.
- **X-18, hosts by environment.** The adapter's `checkoutHosts` follow its base URL: the live host for the live API,
  the sandbox host for the sandbox. `lib/payments` (which may not read `IYZICO_*`) keeps the union for the pay page's
  second check; the URL is stored only after the adapter's strict check.
- **X-19, answers at most 512 KiB** (more is `psp_bad_response`); `fetch` uses `redirect: 'error'`.
- **X-20, tests** add: retrieve paid with another token or no conversation id, paid in another currency, `SUCCESS`
  without `fraudStatus`, a refused refund at HTTP 200, a timeout before the refund post, a cancel then the daily
  compare, an uppercase or short webhook signature, a long payment id, a 403 HTML body, an unknown failure code.

**Review amendments (2026-12-16)**, from the Sonnet `/check review`, the slice review and the security review
(`docs/reviews/2026-12-15-feat-08b-iyzico-driver*.md`). They win over the ACs too:

- **X-21, AC-6:** the done refund entries decide the status; `paymentRefundStatus` only stops a read. A null or
  missing status makes no claim; any other status but `NOT_REFUNDED` with no done entry is `psp_error` (try again).
  A total below `paidPrice` reads `partially_refunded`, never `psp_bad_response`.
- **X-22, AC-7:** only a full refund is sent: an amount other than the paid amount is `reconcile_mismatch`, so two
  tries under reporting lag cannot each post a part. Two tries at once post once (tested, `tests/relay-iyzico.test.ts`).
- **X-23, X-13:** a 401 or 403 whose JSON body names an `AUTH_CODES` code is `psp_not_configured`; a bare one stays
  `psp_error`.
- **X-24, X-14:** the JSON reader throws when the runtime gives no number source text, never falls back to a float.
- **X-25, X-19:** the answer is read chunk by chunk and dropped past 512 KiB.
- **X-26, AC-10:** the webhook payload keeps `iyziEventType`, `iyziPaymentId`, `paymentConversationId`, `status`,
  `iyziReferenceCode`, `iyziEventTime`; never the token or `merchantId`.
- **X-27, AC-13:** `billingAddress.contactName` is the full name as given; the name and surname pair only when there
  is none. The privacy page's iyzico line names what is sent: name, phone, email, city, IP address and our account
  number.
- **X-28, AC-16:** `npm run launch:gate` fails while any `tests/fixtures/iyzico/*.json` `_source` still cites the docs:
  the tests prove only that the driver agrees with its fixtures, so the sandbox recordings gate go-live.

## Feature design

**Files**: `lib/psp/iyzico.ts` (the adapter), `lib/psp/iyzico-http.ts` (signing, `fetch`, errors),
`lib/psp/iyzico-decimal.ts` (AC-3), `lib/psp/iyzico-map.ts` (answer mapping, the allowlist); `lib/psp/index.ts` (config);
`lib/psp/types.ts` (`RefundRequest.reference`, the buyer fields); `lib/relay/handlers.ts` (passes them);
`lib/payments/checkout-hosts.ts` (AC-11, after #86); `lib/requests/schemas.ts` and the pay pages (AC-14, after #86);
the migration `supabase/migrations/20261220090000_iyzico_driver.sql` (`checkout_context`, `my_checkout`) and
`supabase/tests/46_iyzico_driver.test.sql`; `tests/psp-iyzico.test.ts`, `tests/psp-contract.test.ts`,
`tests/fixtures/iyzico/`; `docs/launch-setup.md`.

**Value sourcing**:

| Value | Source |
| --- | --- |
| API host | `IYZICO_BASE_URL` (sandbox on previews after S1, live only on production; 08 AC-2) |
| Keys | `IYZICO_API_KEY`, `IYZICO_SECRET_KEY` (S1 sandbox, S2 live) |
| Amount, currency, ids | `checkout_context` (fee row, attempt row) |
| Buyer fields | `checkout_context` (profile) and O-1, O-2 |
| Card page locale | the attempt's locale: `tr` → `tr`, else `en` |
| iyzico's cut | `iyziCommissionRateAmount + iyziCommissionFee` of the retrieve (D-2) |
| Refund transaction id | the reporting service's item transaction (AC-7) |
| Card page hosts | `iyzicoCheckoutHosts` (AC-11, confirm in sandbox) |

**Security model**: the secret key signs requests and checks three iyzico signatures (initialize, retrieve, webhook),
always in constant time. The callback and the webhook still only store and queue (08); money moves only on a signed
retrieve handed to 07. Nothing personal is logged or kept beyond the SQL strip and the adapter's allowlist.

**Critical test scenarios**: a retrieve with a valid shape and a wrong signature applies nothing; a webhook with a
forged signature is refused; a lost refund answer followed by a retry refunds once (the existing refund path); a same
day refund falls back to a cancel; a figure with three decimals or a float that would round is refused, never rounded;
`0E-8` reads as 0; the adapter without keys refuses every call.

## Build plan

1. Tests first: the decimal module, the signing example, the fixtures and the iyzico contract cases (AC-1, AC-3,
   AC-12).
2. The adapter and the config switch (AC-2, AC-4 to AC-10, AC-13 behind O-1 and O-2).
3. After PR #86: rebase, then the host list and `my_checkout` with its pgTAP and pages (AC-11, AC-14, AC-15).
4. `docs/launch-setup.md` (AC-16).
5. Local checks, PR, CI, reviews (Sonnet `/check review`, `slice-reviewer`, `security-reviewer`), tracker. The main
   session pushes the migration and merges.

## Consequences

- Positive: the launch path no longer waits on code, only on S1, S2 and iyzico's approval; the contract suite now
  proves both drivers the same way.
- Negative: until S1 every iyzico fact is from the docs; a sandbox difference means a fixture and a mapping change
  (small, isolated in `lib/psp/iyzico*`). A reporting delay can make a refund retry wait a schedule step.
- Neutral: `IYZICO_WEBHOOK_SECRET` stays unused until 21 removes it.
