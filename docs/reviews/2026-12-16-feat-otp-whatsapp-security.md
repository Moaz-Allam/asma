# Security review: PR #85, WhatsApp sign in codes (D236)

Reviewer: `security-reviewer` agent, read only, adversarial, 2026-12-16, after the merge (master `feadb79`). The
earlier Sonnet review is `docs/reviews/2026-12-15-feat-otp-whatsapp.md`.

**Verdict: ship.** The flag is off by default; no auth bypass or Turnstile bypass found.

## Confirmed vulnerabilities

- **[Low]** `components/features/auth/LoginForm.tsx:103`, `:355-361`: with the flag off, the code step can still send
  by WhatsApp. `const lastChannel: CodeChannel = live?.channel ?? 'sms';` lets a saved step with
  `channel: 'whatsapp'` through, and the flag off resend calls `send(phone, lastChannel)`; line 305 still says "sent
  on WhatsApp". Before #85 every send was `'sms'`. Exploit: a tab that saved a WhatsApp step before the owner set
  `OTP_WHATSAPP` back to off taps resend within the 10 minute window. Fix:
  `whatsapp && live?.channel === 'whatsapp' ? 'whatsapp' : 'sms'`, and the same condition for the text.

## Likely issues

- **[Medium]** `lib/auth/otp-channel.ts:25-29` with `:40`: a WhatsApp code proves the person holds a WhatsApp account
  on the number, not the SIM today: a previous owner of a recycled number whose WhatsApp is still active, or any
  linked WhatsApp Web or Desktop session. `verifyOtp` uses `type: 'sms'` for every channel, so a WhatsApp code gives a
  full session, including the reset flow (`reset=1`, `/continue`, `/account/password`). The channel is the browser's
  choice, so once WhatsApp is on in the Twilio Verify service anyone can call `/otp` with `channel: 'whatsapp'`,
  whatever `OTP_WHATSAPP` says. Attack: the previous holder of a recycled Turkish number requests a WhatsApp code for
  the current owner's account, verifies, sets a password, and takes the account. Fix: an owner risk decision recorded
  with D236 (accept and rely on the password change notice mail; keep WhatsApp off in Verify; or find whether Auth or
  Verify can refuse WhatsApp for existing users).
- **[Low]** `components/features/auth/LoginForm.tsx:151-156`: the SMS fallback appears after `phone_not_supported`,
  which only the `check_new_user` hook raises (numbers outside the supported regions), so the SMS retry is refused the
  same way and spends a Turnstile token. Nothing is sent. Fix: offer the fallback only on `send_failed`.

## Missing guardrails

- `lib/env.ts:115` and the D236 runbook: `OTP_WHATSAPP=off` is not a kill switch. Turning the WhatsApp channel off in
  the Twilio Verify service is the only real stop (Meta template suspension, cost abuse, the recycled number risk).
- `tests/otp-whatsapp.test.ts`: a test that with `whatsapp=false` and a saved WhatsApp step every send uses `'sms'`.
  The LoginForm component test the 2026-12-15 review asked for (its finding 5) is still missing.
- Twilio console (owner step): before `on`, geo permissions TR and SA only for both channels, and Verify Fraud Guard
  on, besides the spend alert D236 lists.

## Checked and sound

- **No number confusion:** `verifyOtp` checks the code against the phone, whichever channel carried it
  (`otp-channel.ts:40`). Per Twilio's documented behaviour an SMS fallback while a code is pending resends the same
  code, and the 5 sends per 10 minutes limit (60203, `limit_sends`) counts both channels.
- **Turnstile:** every send needs a token (`LoginForm.tsx:139`; both new buttons disabled when `!token`); the token is
  reset after every send (`BotCheck.tsx:78-82`). Auth checks it server side for both channels.
- **Pumping:** for new numbers the hook refuses anything outside an active region whatever the channel.
- **Enumeration:** new and returning numbers see the same form and messages; the channel reveals nothing.
- **Saved login step:** `parseLoginStep` keeps only `channel === 'whatsapp'` (`login-step.ts:37`); no secret in it;
  the phone renders escaped inside `<bdi>`.
- **Env flag:** server only, reaches the client as a boolean (`login/page.tsx:71`); empty means off; a typo stops the
  server at boot.
- **Telemetry:** `track('code_requested', {})` carries no channel or phone; Sentry gets only `auth_<code>`.
- **Rules that never bend:** no money, RLS, migration or contact detail path touched; no bot check or rate limit
  weakened.
- **Earlier review:** findings 1 and 2 fixed; 3 and 7 recorded as owner steps in D236.

## Recommendation

**Ship.** The flag is off and Verify's WhatsApp channel stays off. Before setting `on`: fix the flag off resend and
get an owner decision on the recycled number risk.
