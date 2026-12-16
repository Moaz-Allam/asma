# Rotate a secret

Rotate on a schedule the owner chooses, and at once when a secret may have leaked. Each rotation is: make the new
value, set it everywhere it is read, redeploy, check, then revoke the old value. Never paste a secret in chat, a
ticket, a commit or a log.

| Secret | Where it lives | Steps |
| --- | --- | --- |
| iyzico API and secret key | Vercel `IYZICO_API_KEY`, `IYZICO_SECRET_KEY` (Production; the sandbox pair on Preview) | New keys in the iyzico merchant panel, set both in Vercel, redeploy production, open one card page, then revoke the old keys. The secret key also signs iyzico's webhooks: there is no separate webhook secret |
| Relay secret | Vercel `RELAY_SECRET` and Supabase Vault `relay_secret` | Make a new value (32 characters or more). Update Vault first, then Vercel and redeploy. Between the two, relay calls answer 401 and the queue waits (no data lost). Check `net._http_response` shows 200s again (relay-stalled.md) |
| Resend key | Vercel `EMAIL_API_KEY` | New sending only key in Resend, set it in Vercel, redeploy, send one mail (a password change notice on a test account), delete the old key |
| Sentry | Vercel `SENTRY_AUTH_TOKEN` (build), `SENTRY_SERVER_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | Auth token: new token in Sentry, set it, redeploy, check the source maps upload, revoke the old. A DSN: add a new client key in the project, set it, redeploy, check an event arrives, disable the old key |
| Supabase service role key | Vercel `SUPABASE_SERVICE_ROLE_KEY` | Rotate in the Supabase dashboard (API keys). Every server using it must be redeployed at once; plan a quiet hour |

After a rotation, note the date (not the value) in the decision log.
