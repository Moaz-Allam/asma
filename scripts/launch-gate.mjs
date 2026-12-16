#!/usr/bin/env node
/**
 * `npm run launch:gate` — holds temporary content back from real users (spec 0005 AC-25, D100).
 *
 * Run at gate G3, not in CI: while we build, the temporary content is expected. Fails while any Turkish
 * string still awaits the translator (`[tr] `, D58), any legal text is still a draft (`[draft] `), the
 * landing page still shows sample data or borrowed photos (D109), or the real site address is not set
 * (spec 0005 AC-35), or an iyzico fixture is still written from the docs rather than recorded in the sandbox (spec
 * 0011-08b, review 2026-12-15). Run it with production's `APP_SITE_URL` in the environment.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCALES = ['ar', 'tr', 'en'];
const MARKERS = ['[tr]', '[draft]'];

function strings(node, path = '') {
  if (typeof node === 'string') return [[path, node]];
  return Object.entries(node).flatMap(([key, value]) => strings(value, path ? `${path}.${key}` : key));
}

/** Every marked key per marker, across the catalogues. */
function findMarkers(root) {
  const found = new Map(MARKERS.map((marker) => [marker, []]));
  for (const locale of LOCALES) {
    const catalogue = JSON.parse(readFileSync(join(root, 'messages', `${locale}.json`), 'utf8'));
    for (const [key, value] of strings(catalogue)) {
      for (const marker of MARKERS) {
        if (value.includes(`${marker} `)) found.get(marker).push(`${locale}: ${key}`);
      }
    }
  }
  return found;
}

function main() {
  const found = findMarkers(process.cwd());
  let failed = false;
  for (const [marker, keys] of found) {
    if (keys.length === 0) continue;
    failed = true;
    console.error(`launch:gate: ${keys.length} string(s) still marked ${marker}:`);
    for (const key of keys.slice(0, 10)) console.error(`  ${key}`);
    if (keys.length > 10) console.error(`  and ${keys.length - 10} more`);
  }
  const samples = readFileSync(join(process.cwd(), 'lib', 'landing', 'samples.ts'), 'utf8');
  if (/SAMPLE_DATA = true/.test(samples)) {
    failed = true;
    console.error('launch:gate: lib/landing/samples.ts still says SAMPLE_DATA = true.');
  }
  if (/BORROWED_PHOTOS = true/.test(samples)) {
    failed = true;
    console.error('launch:gate: public/landing/ still holds borrowed photos (BORROWED_PHOTOS = true, D109).');
  }
  const company = readFileSync(join(process.cwd(), 'lib', 'legal', 'company.ts'), 'utf8');
  // Mirrors REQUIRED_COMPANY_FIELDS: a sole proprietor shows the tax office and tax number in place of MERSİS.
  const required = /LEGAL_FORM: LegalForm = 'sole_proprietor'/.test(company)
    ? ['tradeName', 'taxOffice', 'taxNumber', 'address', 'kep', 'email', 'phone']
    : ['tradeName', 'mersis', 'address', 'kep', 'email', 'phone'];
  const missing = required.filter((field) => new RegExp(`\\b${field}: (null|'\\s*')`).test(company));
  if (missing.length > 0) {
    failed = true;
    console.error(
      `launch:gate: lib/legal/company.ts still misses ${missing.join(', ')} (iyzico's contact section, D235).`,
    );
  }
  const review = readFileSync(join(process.cwd(), 'lib', 'legal', 'review.ts'), 'utf8');
  if (!/LEGAL_REVIEWED = true/.test(review)) {
    failed = true;
    console.error(
      'launch:gate: the legal texts await the lawyer (B10): lib/legal/review.ts says LEGAL_REVIEWED = false.',
    );
  }
  // Spec 0011-08b (review 2026-12-15): the driver's tests prove only that it agrees with the recorded fixtures, so
  // every fixture must come from a sandbox recording (S1, B3) before money moves.
  const fixtures = join(process.cwd(), 'tests', 'fixtures', 'iyzico');
  if (existsSync(fixtures)) {
    const fromDocs = readdirSync(fixtures)
      .filter((name) => name.endsWith('.json'))
      .filter((name) =>
        /docs\.iyzico\.com/.test(JSON.parse(readFileSync(join(fixtures, name), 'utf8'))._source ?? ''),
      );
    if (fromDocs.length > 0) {
      failed = true;
      console.error(
        `launch:gate: ${fromDocs.length} iyzico fixture(s) still from the docs, not the sandbox (S1, B3): ${fromDocs.join(', ')}.`,
      );
    }
  }
  if (!process.env.APP_SITE_URL) {
    failed = true;
    console.error('launch:gate: APP_SITE_URL is empty, so production cannot be indexed.');
  }
  if (failed) process.exit(1);
  console.log('launch:gate: no temporary content left.');
}

main();
