#!/usr/bin/env node
// Spec 0011-21 AC-5: the load check. Node fetch only, no dependency. Runs against STAGING with the fake PSP (S34);
// it refuses production hosts and the production Supabase project.
//
//   LOAD_BASE_URL       the staging site, e.g. https://staging.example.vercel.app
//   LOAD_SUPABASE_URL   the staging Supabase URL
//   LOAD_SUPABASE_KEY   the staging publishable key
//   LOAD_USERS          path to a JSON file: [{ "phone": "+90...", "password": "...", "role": "customer" | "provider" }]
//                       fixture accounts on staging only; never commit this file
//   LOAD_JOURNEY        path to a JSON file: { "serviceId", "zoneId", "addonIds": [], "answers": {}, "startDate",
//                       "startHour", "address": {...}, "notes", "message", "agreementVersion", "locale" }
//   LOAD_VUS            virtual users (default 50)
//   LOAD_MINUTES        minutes (default 10)
//   LOAD_OUT            where to write the Markdown results (default docs/reviews/<date>-load.md)
//
// Each customer user loops: landing, requests page, quote, post, read offers, choose the first offer, pay the
// commission. Each provider user loops: landing, feed page, feed, open a request, apply. p95 under 1 second for every
// page and action and no 5xx, or it exits 1. The explain plans (AC-5's second half) are run by hand on the seeded
// staging database; see docs/runbooks/load-check.md.

import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

import { refuseProduction, sessionCookie, summarize, toMarkdown } from './load-lib.mjs';

const env = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') throw new Error(`${name} is required`);
  return value;
};

const BASE = env('LOAD_BASE_URL').replace(/\/$/, '');
const SUPABASE = env('LOAD_SUPABASE_URL').replace(/\/$/, '');
const KEY = env('LOAD_SUPABASE_KEY');
refuseProduction(BASE, SUPABASE);
const USERS = JSON.parse(readFileSync(env('LOAD_USERS'), 'utf8'));
const JOURNEY = JSON.parse(readFileSync(env('LOAD_JOURNEY'), 'utf8'));
const VUS = Number(env('LOAD_VUS', '50'));
const MINUTES = Number(env('LOAD_MINUTES', '10'));
const BUDGET_MS = 1000;
const DATE = new Date().toISOString().slice(0, 10);
const OUT = env('LOAD_OUT', `docs/reviews/${DATE}-load.md`);
const LOCALE = JOURNEY.locale ?? 'tr';

const samples = [];

async function timed(op, kind, run) {
  const started = performance.now();
  let status = 0;
  let body = null;
  try {
    const response = await run();
    status = response.status;
    const text = await response.text();
    body =
      text.length > 0 && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null;
  } catch {
    status = 0;
  }
  samples.push({ op, kind, ms: Math.round(performance.now() - started), status });
  return { status, body };
}

function page(op, path, session) {
  const headers = session ? { cookie: sessionCookie(SUPABASE, session) } : {};
  return timed(op, 'page', () => fetch(`${BASE}${path}`, { headers, redirect: 'manual' }));
}

function rpc(op, fn, args, session) {
  return timed(op, 'action', () =>
    fetch(`${SUPABASE}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: KEY,
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(args),
    }),
  );
}

async function signIn(user) {
  const result = await timed('sign in', 'action', () =>
    fetch(`${SUPABASE}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ phone: user.phone, password: user.password }),
    }),
  );
  return result.status === 200 ? result.body : null;
}

async function customerLoop(session) {
  await page('landing', `/${LOCALE}`);
  await page('my requests page', `/${LOCALE}/requests`, session);
  const quote = await rpc(
    'quote',
    'quote_request',
    {
      p_service_id: JOURNEY.serviceId,
      p_zone_id: JOURNEY.zoneId,
      p_addon_ids: JOURNEY.addonIds ?? [],
      p_answers: JOURNEY.answers ?? {},
    },
    session,
  );
  if (quote.body?.status !== 'ok') return;
  const created = await rpc(
    'post request',
    'create_request',
    {
      p_client_key: randomUUID(),
      p_service_id: JOURNEY.serviceId,
      p_zone_id: JOURNEY.zoneId,
      p_addon_ids: JOURNEY.addonIds ?? [],
      p_answers: JOURNEY.answers ?? {},
      p_start_date: JOURNEY.startDate,
      p_start_hour: JOURNEY.startHour,
      p_address: JOURNEY.address,
      p_notes: JOURNEY.notes ?? null,
      p_expected_price: quote.body.price,
      p_expected_commission: quote.body.commission,
    },
    session,
  );
  const requestId = created.body?.status === 'ok' ? created.body.id : null;
  if (!requestId) return;
  await page('request page', `/${LOCALE}/requests/${requestId}`, session);
  // Give providers a moment to apply, then read offers and pick the first one.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const offers = await rpc('offers', 'request_offers', { p_request_id: requestId }, session);
  const first = offers.body?.offers?.[0]?.application_id;
  if (!first) return;
  const chosen = await rpc(
    'choose',
    'choose_provider',
    {
      p_request_id: requestId,
      p_application_id: first,
      p_agreement_version: JOURNEY.agreementVersion ?? null,
    },
    session,
  );
  if (chosen.status !== 200) return;
  await rpc(
    'pay commission',
    'pay_commission',
    {
      p_request_id: requestId,
      p_locale: LOCALE,
      p_payer_ip: null,
      p_agreement_version: JOURNEY.agreementVersion ?? null,
    },
    session,
  );
}

async function providerLoop(session) {
  await page('landing', `/${LOCALE}`);
  await page('feed page', `/${LOCALE}/provider/feed`, session);
  const feed = await rpc(
    'feed',
    'provider_feed',
    {
      p_service_ids: null,
      p_zone_ids: null,
      p_from: null,
      p_to: null,
      p_after_outside: null,
      p_after_start: null,
      p_after_id: null,
    },
    session,
  );
  const rows = feed.body?.rows ?? [];
  const pick = rows[Math.floor(Math.random() * Math.max(rows.length, 1))];
  if (!pick?.id) return;
  await rpc('open request', 'provider_request', { p_request_id: pick.id }, session);
  await rpc(
    'apply',
    'apply_to_request',
    {
      p_request_id: pick.id,
      p_message: JOURNEY.message ?? 'Load check offer: on time, with my own tools, tidy work.',
      p_answers: null,
      p_questions_version: null,
    },
    session,
  );
}

async function virtualUser(index, deadline) {
  const user = USERS[index % USERS.length];
  const session = await signIn(user);
  if (!session) return;
  const loop = user.role === 'provider' ? providerLoop : customerLoop;
  while (Date.now() < deadline) {
    await loop(session);
    await new Promise((resolve) => setTimeout(resolve, 1000 + Math.random() * 2000));
  }
}

const deadline = Date.now() + MINUTES * 60_000;
console.log(`load check: ${VUS} virtual users for ${MINUTES} minutes on ${new URL(BASE).hostname}`);
await Promise.all(Array.from({ length: VUS }, (_, index) => virtualUser(index, deadline)));
const result = summarize(samples, BUDGET_MS);
writeFileSync(
  OUT,
  toMarkdown(result, {
    date: DATE,
    host: new URL(BASE).hostname,
    vus: VUS,
    minutes: MINUTES,
    budgetMs: BUDGET_MS,
  }),
);
console.log(`${result.pass ? 'PASS' : 'FAIL'}: ${samples.length} calls, results in ${OUT}`);
for (const failure of result.failures) console.log(`  ${failure}`);
process.exit(result.pass ? 0 : 1);
