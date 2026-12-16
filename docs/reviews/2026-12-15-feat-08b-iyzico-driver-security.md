# Security review: 08b iyzico driver (feat/08b-iyzico, through 95becbe)

Reviewer: the `security-reviewer` agent (Opus, read only, fresh context). Diff `origin/master...HEAD`. No Docker, pgTAP,
e2e or live calls (S1 open).

**Verdict: fix then ship.** No confirmed vulnerability: no path moves money on an unsigned answer or on one naming another
token, attempt, fee, amount or currency; the phone stays with the relay and iyzico; no secret leaves `lib/psp`.
Checked and sound: the three signatures and the constant time compare, the apply path (conversation and basket ids,
`apply_fee_paid` sending a mismatch to a late refund), no floats, the refund that reads first, the shared 14 s budget,
secrets, personal data and the raw payload allowlist, the migration's grants, the pay pages reading the attempt.

## Findings and what happened

| # | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| 1 | Medium | Refund and cancel entry names and `DONE_REFUND` values are from the docs and the sim; a mismatch would end a working refund as `refund_failed` | Carry over to S1 (R27); the launch gate now fails while a fixture cites the docs (X-28); `docs/launch-setup.md` §7a lists the fields to confirm |
| 2 | Low | `FAILURE` read as final; a declined token may still take another card | Carry over to S1 (R27) |
| 3 | Low | Token life (1800 s in the docs) longer than the 15 minute hold | Already in §7a step 3 (raise the hold to the token life); R27 |
| 4 | Low | The fallback buyer email may receive iyzico's buyer mail | Carry over to S1 and S2 (R27): confirm, then turn buyer mail off or use an unread address |
| 5 | Low | Privacy line left out the IP and the account id | Fixed (X-27), three locales |
| 6 | Low | Refund or cancel webhooks may use another signature formula | Carry over to S1 (R27) |
| 7 | Low | AC-6 drift for a total below `paidPrice` | Spec amended (X-21) |
| 8 | Guardrail | Partial refund accepted | Fixed (X-22), tested in `tests/relay-iyzico.test.ts` |
| 9 | Guardrail | Reviver fell back to the float's text | Fixed (X-24) |
| 10 | Guardrail | Redirect check uses the union of both hosts | Carry over (R27): defence in depth only, the relay checks its base URL's list first |
| 11 | Guardrail | `IYZICO_WEBHOOK_SECRET` validated but unused | Carry over to 21 (R27): `lib/env.ts` is outside this position's files |
| 12 | Guardrail | 512 KiB cap checked after the whole body was read | Fixed (X-25) |
| 13 | Guardrail | Migration timestamp `20261220090000` is in the future | Kept: the range was assigned to this position; push it with `--include-all` if a later dated migration lands first (R27) |
