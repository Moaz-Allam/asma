# WhatsApp first sign in codes review

Reviewed commit 3d5ba33 on feat/otp-whatsapp against origin/master (`git diff origin/master...HEAD`). Author model: Opus family. Reviewer: Sonnet 5.5, read only, no code edited. Not run here, by request: Docker, e2e, builds. The author reports typecheck, lint, lint:rtl, Prettier and 1898 unit tests green.

Verdict: ship with fixes. The flag is off by default and the off path reads the same as master. The findings below are small, and the first two change what a person sees when WhatsApp does not reach them.

## What I checked and found sound

- With `OTP_WHATSAPP` unset, `whatsapp` is false, `firstChannel` is `sms`, the button says `send`, no SMS link renders, and the saved step has no `channel` key. `signInWithOtp` still gets `channel: 'sms'`. The e2e journeys in `e2e/sign-in.spec.ts` and `e2e/auth.ts` select by id or role, so they should pass unchanged.
- `parseLoginStep` keeps only `channel === 'whatsapp'`; any other value, including `sms`, is dropped. A tampered sessionStorage value cannot reach the UI as anything but SMS. Test coverage for this is good.
- `verifyOtp` keeps `type: 'sms'` for both channels, which the supabase auth types allow. `channel?: 'sms' | 'whatsapp'` exists in the pinned auth-js types.
- Every `Button` defaults to `type="button"`, so the new link buttons inside forms do not submit them.
- Logical layout: `flex flex-wrap gap-x-5` with `self-start` has no physical direction classes. The row follows the locale direction.
- The env enum has a clear error message and the value is read on the server only, then passed as a boolean prop. No secret or private value reaches the client.
- Tokens: every send still bumps `attempt`, which remounts BotCheck, and both link buttons are disabled while `!token`. The SMS fallback therefore waits for a fresh token like any other send.

## Findings

1. **Medium** `components/features/auth/LoginForm.tsx:332-336`. "Send a new code" calls `send(phone)` with the default channel, so it always goes to WhatsApp when the flag is on. A person who fell back to SMS because WhatsApp did not reach them, and whose code is slow, taps resend and goes back to the channel that failed. The saved step already knows the channel. Pass `live?.channel ?? 'sms'`, or label the two buttons by channel so it is clear which one is chosen.

2. **Medium** `components/features/auth/LoginForm.tsx:275-286`. `failedOnWhatsapp` holds the failed number, but nothing clears it when the person edits the number field. They can fix a typo, see the SMS link, tap it, and a code goes to the old number (the field value is ignored). Clear it on input change, or read the number from the field when the link is tapped. Also clear it in `changeNumber` and `backToCode`.

3. **Low** `components/features/auth/LoginForm.tsx:109-116`. The fallback link shows for `send_failed` and `phone_not_supported`. `send_failed` also covers a provider outage where SMS will fail too, and the reportable error is sent to Sentry as before, so this is acceptable, but a limit error (`limit_*`) correctly offers nothing. Worth one manual check on the real Twilio Verify service: after a failed WhatsApp send, does Auth's 60 second per phone limit also block the immediate SMS attempt? If it does, the link will show a `limit_` error right after the first failure. This cannot be proved without the live service, so it belongs on the owner's S step list.

4. **Low** `components/features/auth/LoginForm.tsx:326-346`. Accessibility of the two link buttons. They read "Send a new code" and "Send by SMS instead" with no number or channel in the name, and the SMS link on the phone step appears after the `role="alert"` error with no focus move. Not blocking. A visually hidden number in the accessible name, or `aria-describedby="login-error"` on the phone step link, would help screen reader users. The `self-start` on both buttons inside an `items-center` row cancels the centring when the row wraps; `self-start` can be dropped there.

5. **Low** `tests/otp-whatsapp.test.ts`. Coverage gaps. There is no component test for `LoginForm`: `failedOnWhatsapp` set on failure and cleared on the next send, the SMS link calling `send(target, 'sms')`, the resend row rendering only when `whatsapp` is true, and the unset case rendering exactly the master markup. The "reports a failed WhatsApp send" test only asserts `ok === false`; it should assert `error === 'send_failed'`, since that value drives the link. No e2e covers the flag on, even with the fake driver.

6. **Low** `messages/ar.json:178`, `tr.json`, `en.json`. Strings are correct and match the existing tone. Turkish `WhatsApp'tan` takes the right suffix, and the imperative matches `Kod gönder`. Arabic `أرسله برسالة نصية بدلًا من ذلك` leaves the object implicit ("it"); `أرسل الرمز برسالة نصية بدلًا من ذلك` stands alone better when the link appears away from the sentence naming the code. English says "6 digit code", consistent with the existing key. No change required.

7. **Info** `lib/auth/otp-channel.ts:24-30`. The channel is a client choice. A browser can request WhatsApp when the flag is off. This is harmless (Auth decides whether the provider is set up, and its limits and the Turnstile token still apply), but there is no server side effect to enforce the flag, so treat it as a UI switch only. Confirm in the Supabase dashboard that the Twilio Verify service really supports the WhatsApp channel before setting `on`.

## Rules check

No money, PII table, RLS or storage change. Rule 10 holds: three locales have all three keys, logical classes only, no hardcoded strings. No migration in the diff.
