# Slice review: PR #85, WhatsApp sign in codes (D236)

Reviewer: `slice-reviewer` agent, read only, 2026-12-16, after the merge (master `feadb79`). PR range
`17d9af8^1..17d9af8` (commits `3d5ba33`, `a91ffec`). The earlier Sonnet review is
`docs/reviews/2026-12-15-feat-otp-whatsapp.md`.

**Verdict: fix then merge.** Already merged, so the fixes are owed before anyone sets `OTP_WHATSAPP=on`. With the
flag unset or `off`, it behaves the same as master. No Critical findings.

## Critical

(none)

## Major

- `tests/otp-whatsapp.test.ts:1-115`, `e2e/`: the form's fallback logic has no test. Nothing checks that the SMS link
  appears after a failed WhatsApp send and disappears when the number is edited, that a resend goes the way the last
  code went, that the WhatsApp row only shows when the flag is on, or that the flag off form looks like master's. No
  e2e runs with the flag on. Fix: one e2e project with `OTP_WHATSAPP=on`; `page.route` on `/auth/v1/otp` fails a
  `channel:"whatsapp"` body with 500, then assert the "Send by SMS instead" link and the SMS request that follows, in
  ar, tr and en at 390px.
- `context/progress-tracker.md` (S table), `docs/launch-setup.md:83-99`: no owner step for what D236 requires before
  `on`: the client's Meta Business Portfolio, a WhatsApp sender attached to the Verify service, Verify's WhatsApp
  channel kept off until then, and the three preview checks (a WhatsApp code arrives and `verifyOtp` type `sms`
  accepts it; Auth's per phone window and `sms_sent` cap count WhatsApp sends; a Twilio spend alert covers both
  channels). Fix: an S row and a launch-setup §4 subsection; the flag stays unset until they pass.

## Minor

- `components/features/auth/LoginForm.tsx:151-156`: the SMS link is offered on `phone_not_supported`, which comes
  from our own `check_new_user` hook and does not depend on the channel, so the SMS attempt fails the same way and
  spends a Turnstile token. The comment above it is wrong for that case. Fix: offer SMS only on `send_failed`.
- `components/features/auth/LoginForm.tsx:103,305,355-361`: with the flag off, a saved step with
  `channel:'whatsapp'` makes the code step say "sent on WhatsApp" and resend call `send(phone, 'whatsapp')`. Fix:
  `const lastChannel = whatsapp ? (live?.channel ?? 'sms') : 'sms'`, and pick the `codeSent` key from it.
- `components/features/auth/LoginForm.tsx:283-294`: on the code step, a failed WhatsApp resend sets
  `failedOnWhatsapp`, which only shows on the phone step. Fix: do not set it on the code step.
- `context/progress-tracker.md:299`: R7 still ends "Owner to confirm with a human agent and decide (D130)" and does
  not point to D236. Fix: add the D236 status.
- `context/code-standards.md:418-436` (§22 env table): `OTP_WHATSAPP` missing. Fix: add a row (`/login`, not secret,
  `on`/`off`/unset, UI switch only).
- `context/ui-registry.md:80`: the `LoginForm` row does not mention the WhatsApp label, the SMS fallback link or the
  two button resend row.
- `docs/specs/0005-sign-in/index.md:384`: the interface table shows `sendCode(phone, captchaToken)` without the
  `channel` argument. Fix: amend, citing D236.
- `components/features/auth/LoginForm.tsx:338-353`: the code step buttons "Send a new code" and "Send by SMS instead"
  have no number or channel in their accessible names (first review finding 4, partly done). Fix: a visually hidden
  channel in the resend label, or `aria-describedby` on the `codeSent` paragraph.

## Acceptance criteria

| AC | Status | Evidence |
| --- | --- | --- |
| D236-1 `OTP_WHATSAPP=on` sends with `channel: whatsapp` through Supabase Auth | met | `login/page.tsx:71`, `LoginForm.tsx:101,138,143`, `otp-channel.ts:25-30`, test `:40-46` |
| D236-2 A failed WhatsApp send offers SMS with a fresh Turnstile token | partial | `LoginForm.tsx:145,151-156,283-294`; also offered on `phone_not_supported` |
| D236-3 The code step offers SMS after the resend wait | met | `LoginForm.tsx:329-354` |
| D236-4 Unset or `off`: SMS only, exactly as before | partial | a saved `channel:'whatsapp'` step leaks through (`:103,305`) |
| D236-5 Verify stays `type: sms` | met | `otp-channel.ts:39-40`, test `:48-51` |
| D236-6 Owner steps and the three preview checks recorded before `on` | missing | only the D236 row has them |
| Env read through `lib/env.ts` only | met | `lib/env.ts:115`, `page.tsx:71` |
| Only `lib/auth` calls `supabase.auth` | met | `otp-channel.ts:27,40` |
| ar, tr, en have every new key | met | `messages/{ar,en,tr}.json:166,170,178`; test `:106-114` |
| RTL and logical classes | met | `LoginForm.tsx:283-354` |
| Unit tests for the WhatsApp path and the fallback | partial | form logic untested |
| e2e for the WhatsApp path and the fallback | missing | none in `e2e/` |

## Verification gaps

- Whether GoTrue's Twilio Verify provider passes `channel=whatsapp`, and whether a WhatsApp code checks with
  `type: sms` (D236 check 1, on a preview with a real Turkish phone).
- Whether a failed WhatsApp send starts Auth's 60 second per phone window, which would make the immediate SMS
  fallback answer `limit_phone`.
- Whether WhatsApp sends count toward `sms_sent` (200 per hour) and the Twilio spend alert.
- The flag is a UI switch only: any browser can call `/auth/v1/otp` with `channel:"whatsapp"`. The real gate is
  Verify's WhatsApp channel being off.
- The 390px layout in ar, tr and en with the flag on (`/check verify` with `OTP_WHATSAPP=on`).

## Recommendation

**Fix then merge**: the two Major items and the `phone_not_supported` and stale step fixes land before
`OTP_WHATSAPP=on`.
