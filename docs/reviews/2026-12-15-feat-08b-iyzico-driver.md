# Review: 08b iyzico driver (feat/08b-iyzico, through 95becbe)

Reviewer: Sonnet 5.5 (author: Opus). Read only. Ran: `npx vitest run` on psp-iyzico, psp-contract, payments-checkout-url, relay-routes (129 pass) and `npx tsc --noEmit` (clean). No pgTAP, e2e or live calls.

Scope: the iyzico driver (`lib/psp/iyzico*.ts`, `index.ts`, `types.ts`), relay changes, the migration `20261220090000_iyzico_driver.sql`, AC-11 hosts in `lib/payments/checkout-hosts.ts`, and the `my_checkout` currency and region fields. The pay page components of AC-14 were checked only at the data layer (strict `CheckoutStatus` schema, SQL fields), not as rendered pages.

Verdict: no blocker found. Money handling is sound: text-only decimals, one half-up rounding, integer minor units, a refund that reads before it writes, and a shared deadline. The Majors below are all of one kind: behaviour that rests on unverified iyzico facts and fails in a way that blocks refunds or reconcile. They need sandbox proof at S1 (B3) or a safer default.

## Findings, most severe first

### Major 1. Tests prove the code agrees with its own sim, not with iyzico
`tests/fixtures/iyzico/sim.ts:135` builds refund entries (`refundStatus: 1`, `refundPrice`, entry names, error code `10223`) from the same assumptions as `lib/psp/iyzico-map.ts:189-209` and `iyzico-http.ts:49-51`. The committed fixtures for the reporting payment and CF retrieve are mostly `__PLACEHOLDER__` templates filled by the sim. So the refund "lost answer" test (psp-iyzico.test.ts:414), the same-day cancel test (:382) and the daily compare pass whatever iyzico really sends.
Failure scenario: if iyzico's real refund entry uses another status value or field name, `refundedOf` returns 0 after a refund that succeeded. The next try reads "nothing refunded" and posts a second refund. iyzico refuses it (over refund), so the row loops with `psp_error`, ends in `refundGaveUp` (`mark_refund_failed`) and raises `refund_failed`, although the customer's money already went back. The fee ledger then disagrees with the PSP.
Fix: make recorded sandbox answers a hard gate before `payments_enabled` (the spec says so, but nothing enforces it). Until then add a guard test that lists each assumed fact (`DONE_REFUND`, `SAME_DAY_CODE`, `AUTH_CODES`, `TOKEN_DEAD_CODES`, `paymentRefundStatus` values, the initialize `signature`) in one place and fails the launch gate (`npm run launch:gate`) while any is unconfirmed.

### Major 2. A null or unknown `paymentRefundStatus` blocks refunds and the daily reconcile
`lib/psp/iyzico-map.ts:236-240`. For a paid payment with no done refund entry, `refundStatus !== undefined && refundStatus !== 'NOT_REFUNDED'` throws `psp_error`. A JSON `null` (not `undefined`) hits that branch, as does any other spelling iyzico uses for "none" (`pick` and the check never treat null as absent). The effect is permanent: `paymentFacts` fails for that payment, so `refundPayment` never reaches the POST and `retrievePayment` fails every daily reconcile row, each raising an alert.
Fix: treat `null` and `undefined` alike as "no claim". For an unknown value, return `status: 'paid'` with a flag the relay alerts on, or accept only a known list of "refunded" values as the contradiction. Do not make an unlisted enum a hard failure on the money path.

### Major 3. Same-day cancel and auth codes are unconfirmed guesses on the money path
`iyzico-http.ts:49-51`: `SAME_DAY_CODE = '10223'`, `AUTH_CODES = 1000, 1001, 1003`.
- If `10223` is wrong, a same-day refund (the common case: customer cancels a fee soon after paying) never takes the cancel path. It ends as `psp_error` until `refundGaveUp`.
- If one of the auth codes also appears for a business-level error, `iyzicoCall` maps it to `psp_not_configured`. For initialize that is terminal (`fail(db, attemptId, 'psp_not_configured')`, handlers.ts:149), so one odd answer kills an attempt that a retry would have saved.
Fix: for initialize, retry `psp_not_configured` coming from a body code a few times before failing the attempt, or restrict `AUTH_CODES` to the codes sandbox proves. Fill `SAME_DAY_CODE` from a sandbox run, and also fall back to cancel on any refund failure of a full-amount refund when the payment is under 24 h old.

### Medium 4. An abandoned card page never abandons while `TOKEN_DEAD_CODES` is empty
`iyzico-http.ts:47`, `iyzico-map.ts:150-155`. A failure answer for an unfinished or expired token is `psp_error`, so `verifyPayment` retries to the last try and `abandon_checkout` (only on `final` plus `expired`) never runs. Each abandoned card page ends as a failed outbox row plus alerts, and the attempt stays open. The code comment admits this ("nothing is abandoned on a guess"), which is the safe direction for money, but it is an operational flood at launch. Fix: fill the codes at S1 and add a test with a recorded sandbox answer for an untouched token.

### Medium 5. `iyzicoCheckoutHosts` (AC-11) allows the sandbox host in production
`lib/payments/checkout-hosts.ts` and `lib/requests/index.ts:392`. `activeCheckoutHosts()` returns the union of the sandbox and production card hosts for every iyzico deployment, because the page layer cannot read `IYZICO_BASE_URL`. The relay checks the narrow list first, so a stored URL is already clean; the page check is defence in depth and is weaker than needed. Low exploitability, but a production deployment accepting `sandbox-cpp.iyzipay.com` is wrong by construction. Fix: derive the list from a non-secret `NEXT_PUBLIC_`-free setting such as a deployment flag that `lib/deployment.ts` already knows (production vs preview), or from `IYZICO_BASE_URL` through a tiny reader exported by `lib/payments` that is allowed to see it.

### Medium 6. The payer's phone is required, with no path to get one
`iyzico.ts:151` throws `psp_bad_response` when `buyer.phone` is null, and the relay retries it as a transient error (handlers.ts:154-157). 01b ties the phone to a proven number for password accounts, but an account without a profile phone (older or admin-created) fails every try, alerts once, and finally `init_failed`. Fix: have `apply`/`choose` refuse earlier with a clear message, or send a documented fallback number; at minimum map this case to a terminal, non-alerting failure with its own reason instead of `psp_bad_response`.

### Low 7. `PLACEHOLDER_IDENTITY_NUMBER = '11111111111'` for every payer (O-1)
`iyzico.ts:46`. It is a deliberate, recorded decision, but it is a fake Turkish national ID sent to a regulated PSP. If iyzico's fraud or KYC checks reject it for real cards, all payments fail. Treat iyzico's written acceptance as a launch gate, not a note in `launch-setup.md`.

### Low 8. 4xx answers that are not JSON become `psp_bad_response`
`iyzico-http.ts:134-154`. A 429 or an HTML 400/404 from an edge layer falls through to the JSON parse and becomes `psp_bad_response`, which alerts and is retried; a 429 is really `psp_error` (try later). Fix: treat 429 and any non-2xx without a JSON object body as `psp_error`.

### Low 9. `readRetrieve` returns `failed` for any `FAILURE` before the signature check
`iyzico-map.ts:160`. The answer comes straight from iyzico over TLS, so a forged `FAILURE` is not possible from a callback; but a card page may allow another try on the same token after a first `FAILURE`. The relay then marks the attempt `psp_failed`, and a later success on that token is treated as a late payment and refunded. Confirm in sandbox whether the checkout form allows a retry on one token; if it does, treat `FAILURE` as `pending` until the token's lifetime ends.

### Low 10. Reporting double count risk
`iyzico-map.ts:192-209` adds `cancels` and every `itemTransactions[].refunds`. If a same-day cancel appears in both lists, `refundedAmount` doubles, `refundedAmount > amount` returns `psp_bad_response`, and the compare of a cancelled payment fails. Confirm in sandbox; if both lists carry it, use the larger of the two sums.

## Checked and found correct
- Money: `decimalToMinor` and `sumToMinorHalfUp` use `bigint` only; `0E-8`, `5.20000000`, large exponents and negatives are handled; the cut is summed then rounded once half up. `formatMinorFixed` writes the amounts we send; `price`, `paidPrice` and the basket item all carry the one figure.
- 14 s deadline: one deadline per adapter method (`deadlineFor`), shared by up to three calls, no call starts with under 3 s left, the abort time equals the time left (inside `createPsp`'s 15 s race).
- Refund flow: reads the payment first on every try, returns `existing` for an equal refund, `reconcile_mismatch` for another amount, refuses an over-refund and a non-single item transaction, checks iyzico echoes our amount (X-9), cancels only for a full amount, and uses `iyzico:refund:<paymentId>` on every path. A refund counts only when iyzico echoes the amount.
- Signatures: the initialize and retrieve checks use constant time compare, fixed hex length and lower-casing; paid status needs a valid signature, matching token and conversation; the webhook V3 check is computed over the five named fields with the secret prefix; the event key is a hash of the signed fields, so retries dedupe and the token is not stored in clear.
- Reconcile tolerance (X-11): `cutDiffers` allows exactly one minor unit, and only on the cut. Amount, currency, status and refunded amount stay exact; a null on one side only is a mismatch.
- SQL: `checkout_context` and `my_checkout` match their previous definitions field by field (relay.sql:326, provider_fee_reveal.sql:608) with only `phone`, `currency` and `region` added; both keep `security definer`, an empty `search_path`, the revoke and the single grant. `CheckoutStatus` is strict and the pgTAP key lists (20, 21, 46) match.
- Refusing slot: `createPsp` with missing keys builds `createRefusingIyzicoAdapter` with no hosts; `IYZICO_BASE_URL` is pinned to the two iyzico hosts without a trailing slash, and `iyzicoPageHostsFor` uses `Object.hasOwn`.

## Tests that would pass while the code is wrong
- Everything in Major 1: the sim and the code share one set of assumptions.
- The ±1 tolerance test (relay-routes) covers 4 vs 5 only; add a case for `pspFee` null with our value 0 to pin the "07 books 0" behaviour.
- No test for a JSON `null` `paymentRefundStatus` (Major 2) or a non-JSON 429 (Low 8).
