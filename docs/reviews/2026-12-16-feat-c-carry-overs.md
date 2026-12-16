# Review: PR #90, `feat/c-carry-overs` (R19, R23, R24 carry overs)

- **Date:** 2026-12-16
- **Reviewers:** `/check review` on Sonnet; the `slice-reviewer` and `security-reviewer` agents (Opus), read only. No pgTAP or e2e run locally; both run on CI.

## Verdicts

- Sonnet: ship with notes. Slice: fix then merge. Security: fix then ship. No confirmed data exposure.

## Findings and what happened to them

| # | Source | Finding | Outcome |
| --- | --- | --- | --- |
| 1 | slice (Major), security | The byte check lives only in the door; `add_report_photo` is still granted to `authenticated`, so a direct RPC call registers a non JPEG with a declared `image/jpeg`. Impact low (served from Storage's domain as `image/jpeg`). | **Recorded, F-6 stays open in R19.** Closing it means the same check on admin's read path (`lib/admin-reports`, admin's area) or an owner decision on the grant. The door comment says so. |
| 2 | slice, security | A failed read (Storage slow or down) answered `file_invalid`, and each retry uploaded a new object that counts against the cap for 24 hours. | **Fixed.** `firstBytes` answers `refused` (no link, 4xx) or `failed` (5xx, network, timeout); a failed read throws, so the form shows `action_failed`, and the form retries the object it already uploaded (only `file_invalid` uploads afresh). |
| 3 | Sonnet (Medium), slice | A 200 that ignores `Range` was buffered whole before `.slice`. | **Fixed.** The body is read with a reader up to `count` bytes, then cancelled; unit tested with a 50 KiB stream. |
| 4 | Sonnet, slice | The placeholder test walked only `en`'s keys and ignored rich text tags. | **Fixed.** It walks every key of every locale and compares the tag names too (all match today). |
| 5 | Sonnet, slice | The door test missed `.rpc<T>(`. | **Fixed.** The pattern allows a type argument. |
| 6 | slice | AGENTS.md's Storage row did not name the new read. | **Fixed.** |
| 7 | Sonnet, security | A non reporter now gets `file_invalid` instead of `not_allowed`; a replay costs one read. | Accepted: the form shows only to the reporter, and nothing leaks. |
| 8 | security | Only 3 magic bytes are checked. | Accepted (low): Storage serves the object as `image/jpeg`. |
| 9 | Sonnet | The ICU reader skips a style with braces in it. | Accepted: no message uses one. |

## Checked and sound

SSRF (the host is the configured Supabase URL, the path held by zod and `report_photo_name_ok`); the 60 second link is never logged and Sentry scrubs Storage URLs; TOCTOU is closed (`report_photos_storage_guard` refuses every update and delete, uploads use `upsert: false`, `add_report_photo` pins `object_id`); the X-6 probe's logic and plan count.
