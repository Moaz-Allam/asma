# Slice review: 08b iyzico driver (feat/08b-iyzico, through 95becbe)

Reviewer: the `slice-reviewer` agent (Opus, read only, fresh context), against spec 0011-08b and the rules that never
bend. **Recommendation: fix then merge.** AC-1 to AC-8 and AC-10 to AC-16 met; AC-9 partial (relay not tested against
the iyzico adapter). The migration keeps every field and grant; the single door rules hold.

## Findings and what happened

| # | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| 1 | Major | Relay handlers tested only on the fake (AC-9) | Fixed: `tests/relay-iyzico.test.ts` runs initialize and refund through the handlers on the iyzico sim (phone, ids, refund id, auth code, 503, bare 401, not JSON) |
| 2 | Major | No concurrent refund test | Fixed: two refunds at once under reporting lag post once (X-22) |
| 3 | Minor | Partial refund not refused | Fixed (X-22) |
| 4 | Minor | 401 or 403 with an auth code body retried | Fixed (X-23) |
| 5 | Minor | Reviver float fallback | Fixed (X-24) |
| 6 | Minor | Weak `Number()` source test | Fixed: all four driver files, an allowlist of three calls |
| 7 | Minor | `contactName` doubled a one word name | Fixed (X-27) |
| 8 | Minor | Webhook payload kept `merchantId` and two keys off AC-10 | `merchantId` dropped; the reference code and event time kept, spec amended (X-26) |
| 9 | Minor | Privacy line missed the IP and the account id | Fixed (X-27) |
| 10 | Minor | Strict `CheckoutStatus` and the migration must ship together | Kept strict; the PR says push the migration right before the merge (payments are off in production) |
| 11 | Minor | AC-12 gaps: no signature, three decimal `paidPrice` end to end, partial env | Missing signature and partial env added (`tests/psp-iyzico-env.test.ts`); three decimals stay unit level (`decimalToMinor`) |
| 12 | Minor | AGENTS.md PSP row stale | Fixed |
| 13 | Minor | Spec still Draft | Fixed: Accepted 2026-12-16 on the owner's O-1, O-2 answers (D239) |
