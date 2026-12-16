import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import tr from '@/messages/tr.json';

/**
 * Spec 0005 AC-20, AC-21, AC-25 (D58, D100). The gate runs at G3, so it must be proved to fire now: a
 * gate nobody has seen fail is a sentence, not a guard.
 */

const SCRIPT = join(process.cwd(), 'scripts', 'launch-gate.mjs');

function gate(
  messages: Record<string, unknown>,
  {
    samples = false,
    photos = false,
    siteUrl = 'https://aldebyani.com',
    company = 'complete',
    reviewed = true,
    iyzicoSource,
  }: {
    samples?: boolean;
    photos?: boolean;
    siteUrl?: string;
    company?: 'complete' | 'missing';
    reviewed?: boolean;
    iyzicoSource?: string;
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'launch-gate-'));
  mkdirSync(join(root, 'messages'));
  mkdirSync(join(root, 'lib', 'landing'), { recursive: true });
  mkdirSync(join(root, 'lib', 'legal'), { recursive: true });
  writeFileSync(
    join(root, 'lib', 'legal', 'company.ts'),
    company === 'complete'
      ? "tradeName: 'X A.Ş.',\nmersis: '0',\naddress: 'a',\nkep: 'k',\nemail: 'e',\nphone: 'p',\n"
      : "tradeName: null,\nmersis: null,\naddress: 'a',\nkep: 'k',\nphone: 'p',\n",
  );
  writeFileSync(join(root, 'lib', 'legal', 'review.ts'), `export const LEGAL_REVIEWED = ${reviewed};\n`);
  if (iyzicoSource !== undefined) {
    mkdirSync(join(root, 'tests', 'fixtures', 'iyzico'), { recursive: true });
    writeFileSync(
      join(root, 'tests', 'fixtures', 'iyzico', 'refund.json'),
      JSON.stringify({ _source: iyzicoSource }),
    );
  }
  for (const locale of ['ar', 'tr', 'en']) {
    writeFileSync(join(root, 'messages', `${locale}.json`), JSON.stringify(messages));
  }
  writeFileSync(
    join(root, 'lib', 'landing', 'samples.ts'),
    `export const SAMPLE_DATA = ${samples};\nexport const BORROWED_PHOTOS = ${photos};\n`,
  );
  return spawnSync(process.execPath, [SCRIPT], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APP_SITE_URL: siteUrl },
  });
}

type Tree = { [key: string]: string | Tree };

function flatten(node: Tree, path = ''): Array<[string, string]> {
  return Object.entries(node).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${path}${key}`, value]] : flatten(value, `${path}${key}.`),
  ) as Array<[string, string]>;
}

describe('the launch gate', () => {
  it('passes a catalogue with nothing temporary', () => {
    expect(gate({ a: 'Merhaba' }).status).toBe(0);
  });

  it('fails while a Turkish string awaits the translator', () => {
    const run = gate({ a: { b: '[tr] Hello' } });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('a.b');
  });

  it('fails while a legal text is a draft', () => {
    expect(gate({ a: '[draft] Terms' }).status).toBe(1);
  });

  it('fails while the landing page shows sample data', () => {
    const run = gate({ a: 'Merhaba' }, { samples: true });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('SAMPLE_DATA');
  });

  it('fails while the landing page shows borrowed photos', () => {
    const run = gate({ a: 'Merhaba' }, { photos: true });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('BORROWED_PHOTOS');
  });

  it('fails while production has no site address', () => {
    const run = gate({ a: 'Merhaba' }, { siteUrl: '' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('APP_SITE_URL');
  });

  it('fails while the company details iyzico asks for are missing (D235)', () => {
    const run = gate({ a: 'Merhaba' }, { company: 'missing' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('tradeName, mersis');
  });

  it('fails while the legal texts await the lawyer (B10)', () => {
    const run = gate({ a: 'Merhaba' }, { reviewed: false });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('LEGAL_REVIEWED');
  });

  it('fails while an iyzico fixture comes from the docs, passes once recorded in the sandbox (08b)', () => {
    const docs = gate(
      { a: 'Merhaba' },
      { iyzicoSource: 'docs.iyzico.com/ek-servisler/iptal-ve-iade, read 2026-12-15' },
    );
    expect(docs.status).toBe(1);
    expect(docs.stderr).toContain('refund.json');
    expect(gate({ a: 'Merhaba' }, { iyzicoSource: 'sandbox recording 2027-01-05' }).status).toBe(0);
  });

  it('fails on the real catalogues today, which is why it is not in CI', () => {
    const run = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    expect(run.status).toBe(1);
  });
});

describe('the markers in the catalogues (D58, D100)', () => {
  const english = new Map(flatten(en));
  const turkish = flatten(tr);

  it('has no Turkish string awaiting the translator (translated 2026-11-24)', () => {
    const waiting = turkish.filter(([, value]) => value.includes('[tr]'));
    expect(waiting.map(([key]) => key)).toEqual([]);
  });

  it('holds the English text behind every [tr] marker, never machine output', () => {
    for (const [key, value] of turkish) {
      if (!value.includes('[tr] ')) continue;
      expect(value.replace('[tr] ', ''), key).toBe(english.get(key));
    }
  });

  it('has no draft marker left in any locale (removed 2026-12-07)', () => {
    for (const catalogue of [ar, tr, en]) {
      const drafts = flatten(catalogue).filter(([, value]) => value.includes('[draft]'));
      expect(drafts.map(([key]) => key)).toEqual([]);
    }
  });
});
