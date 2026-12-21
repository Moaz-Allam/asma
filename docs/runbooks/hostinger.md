# Hosting on Hostinger

Since 2026-12-20 the live site, `aldebyanigroup.com`, runs on Hostinger as a Node.js website (hPanel, website
`expert-lightcoral-goose-57.hostingersite.com`, with `aldebyanigroup.com` parked on it and the Hostinger CDN on). Vercel
stays connected as a fallback until the owner switches it off.

## How a change goes live

1. Merge into `master`. Hostinger's GitHub app (access: this repository only) picks up the push and builds it.
2. Hostinger runs `npm run build:hostinger` on Node 24 with the site's stored settings (app type `next`, output
   `.next`). That script builds with Turbopack and forces worker threads, because Turbopack's default child-process
   workers cannot connect on Hostinger's build servers (see `next.config.ts`).
3. The new build goes live when it completes. hPanel shows it under the website's Deployments.

## Environment variables

They live in hPanel, under the website's Node.js settings, and are read at build time and at start. Change them only
there, one key at a time. Two traps:

- The "Deploy from Git" form in hPanel lists the variables with empty values. Don't press Deploy on it: a build that
  already exists keeps building on every push without it.
- The Hostinger API call that sets variables replaces the whole list, so a call with one key deletes the rest.

`NEXT_PUBLIC_*` values are baked into the build, so a change to one needs a new build (push, or Redeploy in hPanel).

## Checks after a build

- `/api/health` answers `{"status":"ok","db":"ok", ...}`.
- Public pages in `ar`, `en` and `tr` return 200; `/account`, `/requests` and `/provider` redirect to the login page.
- `www.aldebyanigroup.com` redirects to the bare domain (rule in `next.config.ts`).

## Rolling back

Redeploy an earlier build from hPanel's Deployments list. If Hostinger itself is down, point DNS back at Vercel: the
old records are in the move plan (Claude Doc "Aldebyani: move from Vercel to Hostinger").
