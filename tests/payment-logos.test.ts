import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { IYZICO_MARK, PAYMENT_LOGO_BAND, PAYMENT_LOGO_BAND_WHITE, iyzicoMark } from '@/lib/payments/logos';

/** D234: iyzico's logo files, the locale that picks each mark, and the pay page strings in all three locales. */

const ROOT = process.cwd();
const LOCALES = ['ar', 'tr', 'en'] as const;

function brand(locale: string): Record<string, string> {
  const messages = JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8'));
  return messages.Payment.brand;
}

function svg(src: string): string {
  return readFileSync(join(ROOT, 'public', src), 'utf8');
}

/**
 * SHA-256 of each file as it came out of `iyzico-logo-pack.zip` (2026-12-15), line endings read as LF so a Windows
 * checkout hashes the same. A different hash means the file was edited: replace it only with a newer official pack.
 */
const OFFICIAL: Record<string, string> = {
  '/payments/iyzico-logo-band.svg': 'd83e2725da0f5552b5350c15e355b4730a35bd6d80b987118e2434eb966257ee',
  '/payments/iyzico-logo-band-white.svg': 'f1d8086581ae21cae6ecb40c83b5771137f51f0e64dd89b69c8e2227e72e23c9',
  '/payments/iyzico-ile-ode.svg': '4a3fabf8992903a8fae84b5b01f5288bcedb635694d082fb0f8fde6e9d7149a6',
  '/payments/pay-with-iyzico.svg': '7d584fda356b7cd25ccc093f83e9265d75bd2da568c39415e40980dea7d6d023',
};

describe('payment logos (D234)', () => {
  it('has the same Payment.brand keys in ar, tr and en, none empty', () => {
    const keys = LOCALES.map((l) => Object.keys(brand(l)).sort());
    expect(keys[1]).toEqual(keys[0]);
    expect(keys[2]).toEqual(keys[0]);
    for (const l of LOCALES) for (const value of Object.values(brand(l))) expect(value.trim()).not.toBe('');
  });

  it('names every brand in the band in the alt text of each locale', () => {
    for (const l of LOCALES) {
      const alt = brand(l).logosAlt;
      for (const name of ['iyzico ile Öde', 'Mastercard', 'Visa', 'American Express', 'troy'])
        expect(alt).toContain(name);
    }
  });

  it('shows the Turkish mark in tr and the English mark in en and ar (iyzico has no Arabic mark)', () => {
    expect(iyzicoMark('tr')).toBe(IYZICO_MARK.tr);
    expect(iyzicoMark('en')).toBe(IYZICO_MARK.en);
    expect(iyzicoMark('ar')).toBe(IYZICO_MARK.en);
  });

  it('declares each file at its own viewBox size', () => {
    for (const logo of [PAYMENT_LOGO_BAND, PAYMENT_LOGO_BAND_WHITE, IYZICO_MARK.tr, IYZICO_MARK.en]) {
      expect(svg(logo.src)).toContain(`viewBox="0 0 ${logo.width} ${logo.height}"`);
    }
  });

  it('serves no script, handler, embedded image or outside reference in any logo', () => {
    for (const src of Object.keys(OFFICIAL)) {
      const text = svg(src);
      expect(text).not.toMatch(/<script|<foreignObject|<image|\son[a-z]+=|href="(?!#)|url\((?!#)/i);
    }
  });

  it('keeps the files as iyzico ships them', () => {
    for (const [src, hash] of Object.entries(OFFICIAL)) {
      const text = svg(src).replace(/\r\n/g, '\n');
      expect(createHash('sha256').update(text).digest('hex'), src).toBe(hash);
    }
  });
});
