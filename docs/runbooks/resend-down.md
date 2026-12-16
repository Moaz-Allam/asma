# Resend down, mail not arriving

Mail rides the outbox (`email` task, its own lane). If Resend fails, rows retry, then end `failed`
(`outbox_failed` alert). In app notices still arrive: they do not depend on mail.

## Check

1. Resend's status page and the Resend dashboard logs for the domain.
2. The domain's DNS records (SPF, DKIM) at Cloudflare still verify in Resend.
3. `EMAIL_DRIVER` on Vercel is `resend`, `EMAIL_API_KEY` is valid (rotate-secret.md), `EMAIL_FROM` is on the
   verified domain. An `email_driver_off` alert means the driver is off on a deployment.

## Fix

Fix the cause. Rows still `pending` send on their own. Failed rows are not resent automatically; resend only what
matters (an agreement PDF, a payment receipt) by asking the person to open it in the app, where every document and
notice also lives.
