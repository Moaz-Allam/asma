# Review: feat/c-deps (PR #88), dependency and CI bumps

Date: 2026-12-15. Reviewer: Sonnet 5.5 (different model from the author). Scope: `git diff origin/master...HEAD`, one commit (785d215). Read only.

## Verdict

Ship after fixing the two low items. No blocker.

## Checked

- Every version in package.json is exact (5 changed entries, no ^ or ~): pass.
- Direct bumps recorded in AGENTS.md stack table (supabase-js 2.112.4, ssr 0.12.5, @types/node 26.6.11, typescript-eslint 8.75.0, dependabot typescript ignore): pass.
- Install scripts: the hasInstallScript set is identical on origin/master and the branch (@parcel/watcher, @sentry/cli, @swc/core, core-js, fsevents, unrs-resolver). allowScripts unchanged: pass.
- Peer ranges: ssr 0.12.5 peers supabase-js ^2.112.4 (met); typescript-eslint 8.75.0 peers typescript >=4.8.4 <6.1.0 and eslint ^8.57 || ^9 || ^10 (met): pass.
- Action inputs read from each tag's action.yml: checkout@v7 (fetch-depth), setup-node@v7 (node-version-file, cache), upload-artifact@v7 (name, path, if-no-files-found, retention-days), setup-cli@v3 (version, fixed value accepted). All exist; all run on node24 or composite. New checkout input allow-unsafe-pr-checkout is not needed (triggers are push and pull_request only).
- No old @v4 or @v1 uses left; one workflow file only.
- Lockfile matches package.json; all resolved URLs are registry.npmjs.org with integrity.

## Findings

F1 Low, AGENTS.md (Lint row) and package-lock.json: two new dev packages (node_modules/@isaacs/nonrecursive-glob-match 1.1.0, nested typescript-estree/node_modules/minimatch 11.0.13; BlueOak-1.0.0, no install script) and transitive moves (dompurify 3.4.17 to 3.5.1, a production dep through posthog-js; glob, terser, cross-spawn, semver, ignore, undici-types) are not recorded. Fix: add a "brings" clause to the Lint row and mention the audit refresh of the others in the PR body.

F2 Low, AGENTS.md: the four GitHub Actions majors (checkout, setup-node, upload-artifact v7; supabase/setup-cli v3) are recorded nowhere. Fix: add one line (Services or Database tests row), noting setup-cli stays pinned to CLI 2.114.0.

F3 Info, .github/dependabot.yml:33-37: ignore is typescript >=6 while typescript-eslint still allows <6.1.0. Consistent with AGENTS; revisit when typescript-eslint widens its peer range.

F4 Info: the AGENTS claims "8.76.0 was a day old" and "up to 8.72.2 carries a moderate advisory through minimatch" were not verifiable here; the nested minimatch 11.0.13 in the lockfile is consistent with them.

F5 Info, ci.yml setup-cli step: v3 auto-detects the CLI version from the lockfile when version is omitted. The explicit 2.114.0 pin equals the devDependency, so keep it.

## Not verified

The three CI jobs on the new majors were not run. Only a green GitHub run proves gitleaks with fetch-depth 0 under checkout v7 and the e2e artifact glob under upload-artifact v7. Wait for checks before merging.

## Follow up (author, 2026-12-15)

The `slice-reviewer` also found no Critical or Major item. Done: release dates and the transitive packages recorded in the stack table (`minimatch` 11.0.13, `@isaacs/nonrecursive-glob-match` 1.1.0, the `npm audit fix` set); the CI action majors recorded under the stack table; the Dependabot comment says 6.x is held back on purpose. Pinning actions by SHA stays the existing convention (by major tag) for now.
