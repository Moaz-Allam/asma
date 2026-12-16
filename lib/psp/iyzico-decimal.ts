import 'server-only';

import { MAX_MINOR } from '@/lib/money/parse';

/**
 * iyzico's figures as exact decimals (spec 0011-08b AC-3, rule 4). iyzico answers with JSON numbers such as
 * `5.20000000`, `0.20800000` and `0E-8`; `parseIyzicoJson` keeps each number's source text, and this module reads
 * that text with integer digits only. Nothing here goes through a float.
 */

/** An exact decimal: `digits / 10^scale`. */
export type Decimal = { digits: bigint; scale: number };

const DECIMAL = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]{1,3}))?$/;

/** Decimal text (a JSON number's source, or a plain decimal string) to an exact decimal, or null. */
export function readDecimal(text: unknown): Decimal | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > 64) return null;
  const match = DECIMAL.exec(text.trim());
  if (!match) return null;
  const [, sign = '', whole = '', frac = '', exp = '0'] = match;
  let digits = BigInt(`${whole}${frac}`);
  let scale = frac.length - Number(exp);
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  if (scale > 40) return null;
  return { digits: sign === '-' ? -digits : digits, scale };
}

/** Drop the zeros at the end of the fraction: 5.20000000 becomes 5.2, 0E-8 becomes 0. */
function trim(value: Decimal): Decimal {
  let { digits, scale } = value;
  while (scale > 0 && digits % 10n === 0n) {
    digits /= 10n;
    scale -= 1;
  }
  if (digits === 0n) scale = 0;
  return { digits, scale };
}

/** (a) An amount: whole minor units only (at most two significant decimals), not negative, at most MAX_MINOR. */
export function decimalToMinor(text: unknown): number | null {
  const value = readDecimal(text);
  if (value === null || value.digits < 0n) return null;
  const { digits, scale } = trim(value);
  if (scale > 2) return null;
  const minor = digits * 10n ** BigInt(2 - scale);
  if (minor > BigInt(MAX_MINOR)) return null;
  return Number(minor);
}

/**
 * (b) iyzico's cut: the exact sum of its parts, rounded once, half up, to minor units (spec 0011-08b D-2). Null when
 * a part does not read or is negative.
 */
export function sumToMinorHalfUp(texts: readonly unknown[]): number | null {
  const parts: Decimal[] = [];
  for (const text of texts) {
    const value = readDecimal(text);
    if (value === null || value.digits < 0n) return null;
    parts.push(value);
  }
  const scale = Math.max(2, ...parts.map((p) => p.scale));
  const total = parts.reduce((sum, p) => sum + p.digits * 10n ** BigInt(scale - p.scale), 0n);
  const unit = 10n ** BigInt(scale - 2);
  const minor = (total + unit / 2n) / unit;
  if (minor > BigInt(MAX_MINOR)) return null;
  return Number(minor);
}

/** (c) The text iyzico signs: no trailing zeros, no trailing dot (50.00 → 50, 10.50 → 10.5). Null if unreadable. */
export function signatureText(text: unknown): string | null {
  const value = readDecimal(text);
  if (value === null) return null;
  const { digits, scale } = trim(value);
  const negative = digits < 0n;
  const raw = (negative ? -digits : digits).toString().padStart(scale + 1, '0');
  const whole = raw.slice(0, raw.length - scale);
  const frac = raw.slice(raw.length - scale);
  return `${negative ? '-' : ''}${whole}${frac === '' ? '' : `.${frac}`}`;
}

type Reviver = (this: unknown, key: string, value: unknown, context?: { source?: string }) => unknown;

/**
 * JSON.parse that keeps every number as its source text (Node 24's `context.source`), so no iyzico figure is ever
 * a float. Throws on text that is not JSON, like JSON.parse.
 */
export function parseIyzicoJson(text: string): unknown {
  const reviver: Reviver = (_key, value, context) => {
    if (typeof value !== 'number') return value;
    // A runtime without `context.source` would hand us the float's text: refuse rather than lose a digit.
    if (typeof context?.source !== 'string') throw new Error('json_source_unavailable');
    return context.source;
  };
  return JSON.parse(text, reviver as Parameters<typeof JSON.parse>[1]);
}
