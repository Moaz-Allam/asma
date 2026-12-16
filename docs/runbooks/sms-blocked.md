# Sign in codes blocked in Turkey (R7)

Since 2026-11-18 Turkish carriers block SMS from unregistered sender ids. Codes go through Twilio Verify, called by
Supabase Auth.

## Check

1. Twilio console, Verify, the service's logs: delivery status per attempt (`undelivered` with a carrier error means
   a block).
2. Supabase Auth logs for `/otp` errors (a Twilio credential or rate error is on our side).
3. Twilio's Turkey guidelines page for the current sender rules.

## Fix

- Daily sign in does not need SMS: phone and password works (spec 0012). Tell users to sign in with their password.
- New accounts and password resets need a code. Use the channel Twilio recommends for Turkey (a registered alphanumeric
  sender, or WhatsApp where enabled, R28), set in the Twilio console, not in the app.
- Keep Geo Permissions on Turkey only and Fraud Guard on (S20) while changing channels.
