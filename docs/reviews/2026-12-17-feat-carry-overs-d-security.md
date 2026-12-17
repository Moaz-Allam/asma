# Security review: `feat/carry-overs-d` (PR #109)

2026-12-17 · `security-reviewer` agent (Opus), read only, on commits `d0ef125` and `58ae24e` · Verdict: **ship**. No
vulnerability. CD-1, CD-2, CD-3 and the e2e server reuse are fixed on the branch; the rest are recorded.

Scope: migration `20270105090000_jobs_health`, the relay heartbeat's new alerts, `retryTarget`, the pgTAP additions in
25, 27, 30, 31 and 53, the WhatsApp fallback e2e and its second server, the `LoginForm` id move, the admin report notice.

| Id | Severity | Where | Finding | Fix | Status |
| --- | --- | --- | --- | --- | --- |
| CD-1 | Minor | `20270105090000_jobs_health.sql` | `expire_windows` has three branches; `jobs_health` watched only `SELECTED` and `COMMISSION_PAID`, so an `OPEN` request past its start that still carries a paid commission (its refund never queued) went unseen | Add that branch | Fixed: the branch is in; pgTAP 27 counts request 10 two hours past its start and clears it once cancelled |
| CD-2 | Minor | `lib/relay/heartbeat.ts` | A refusal of `jobs_health` (a grant lost, the migration missing) was swallowed every beat, so a broken check looked healthy | Alert in the catch | Fixed: `jobs_health_failed` (record `jobs_health`), after the outbox alerts; unit test |
| CD-3 | Minor | `jobs_health.sql` | Only `tgenabled = 'D'` counted; `ENABLE REPLICA TRIGGER` (`R`) also stops a trigger in a normal session. The fee settings and ratings guards were not watched. A dropped trigger is never seen | `tgenabled not in ('O','A')`, more tables, an expected list | Fixed: `not in ('O', 'A')`, `platform_settings` and `ratings` added, pgTAP 53 proves a replica trigger is named. A list of expected triggers (a dropped one) is left as a guardrail below |
| Likely | Minor | `playwright.config.ts` | Locally the second server reused whatever listened on 3101: one without the flag, or on other values, would let the SMS go out for real | `reuseExistingServer: false` for it | Fixed |
| CD-4 | Info | `jobs_health.sql`, `alert.ts` | Some stuck picks raise no error (`held` when the checkout settings are missing, `none` when the rule forbids it); the alert names only the region | The oldest request id as extra data | Recorded: the migration comment now says "keeps failing, or one the rules keep holding"; the requests are found by the same conditions |
| CD-5 | Info | `jobs_health.sql` | A scan of `requests` every 5 minutes; `expire_windows` already scans each minute (about 20 % more) | A partial index on `status` later | Recorded, with the load run (S34) |
| CD-6 | Info | `retry-target.ts` | Any fee kind but `provider_fee` with an application routes to the commission | Exact match | Accepted: both actions check the role and derive the fee on the server; `my_checkout` returns only the caller's attempts |
| CD-7 | Info | `playwright.config.ts` | Both servers share `.next`; the second's `APP_ORIGIN` names 3100 | Keep the WhatsApp spec off payment flows | Accepted: the spec never reaches a payment |
| CD-8 | Info | `supabase/config.toml` | Three more fixed test codes | Existing carry over (S11-10, I-4; the bash guard blocks `config push`) | Accepted |

## Guardrails left open

- A pgTAP meta test listing every non internal trigger in `public` and on `storage.objects` against what `jobs_health`
  watches, so a new guard cannot go unwatched and a dropped one is seen.

## Checked and sound

`jobs_health` is SECURITY DEFINER with `search_path = ''`, service role only (pgTAP 53), read only, and returns counts
per region and `table.trigger` names, no personal data. The auto close condition matches `auto_close_jobs`. Alert
records are a region or a trigger name. `retryTarget` pays the fee the server's `my_checkout` names. The pgTAP 30 and
31 cases hold as written (the probe rolls back; the upload guard counts after its advisory lock; both suspend paths
lock in ascending order; cleanup deletes the photo objects under `storage.allow_delete_query`). The e2e's second server
gets local values only (`scripts/e2e.mjs` blanks every documented variable). The `login-code-sent` id now sits on the
code step's line, once.
