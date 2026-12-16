import 'server-only';

import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { parseIyzicoJson } from './iyzico-decimal';
import { PspError } from './types';

/**
 * iyzico over plain HTTPS (spec 0011-08b AC-1, AC-9). No SDK. Every call is signed with IYZWSv2:
 * `hex(HMAC-SHA256(secretKey, randomKey + path + body))`, sent as
 * `IYZWSv2 base64("apiKey:" + apiKey + "&randomKey:" + randomKey + "&signature:" + signature)` with `x-iyzi-rnd`.
 * The body is serialised once; the same string is signed and sent. Confirm in sandbox (B3): the path rule for a
 * GET with a query string, and that an empty body adds nothing.
 */

/** X-1: one deadline per adapter method, inside createPsp's 15 second race. */
export const IYZICO_METHOD_BUDGET_MS = 14_000;
/** X-1: no call starts with less than this left, so nothing is posted after the race gave up. */
export const IYZICO_MIN_CALL_MS = 3_000;
/** X-19: a larger answer is refused before parsing. */
export const IYZICO_MAX_ANSWER_BYTES = 512 * 1024;

export type IyzicoConfig = {
  apiKey: string;
  secretKey: string;
  /** `https://sandbox-api.iyzipay.com` or `https://api.iyzipay.com`, no trailing slash. */
  baseUrl: string;
  /** Tests answer from recorded fixtures through this. */
  fetch?: typeof fetch;
  /** Tests fix the random key. */
  randomKey?: () => string;
  /** Tests move the clock. */
  now?: () => number;
  /** X-1: the method budget, 14 s unless a test says otherwise. */
  budgetMs?: number;
};

/** X-1: the moment a method must be done by. One per adapter method call, shared by its calls. */
export function deadlineFor(config: IyzicoConfig): number {
  return (config.now ?? Date.now)() + (config.budgetMs ?? IYZICO_METHOD_BUDGET_MS);
}

/**
 * iyzico error codes that mean the checkout token is unknown or dead (spec 0011-08b X-2). Empty until the sandbox
 * names them (B3): until then no failure answer is read as `expired`, so nothing is abandoned on a guess.
 */
export const TOKEN_DEAD_CODES: ReadonlySet<string> = new Set<string>([]);
/** iyzico error codes that mean our keys or signature are wrong (X-2, X-13). Confirm in sandbox (B3). */
export const AUTH_CODES: ReadonlySet<string> = new Set(['1000', '1001', '1003']);
/** The refund answer when the bank's day is not closed: cancel instead (AC-7). Confirm in sandbox (B3). */
export const SAME_DAY_CODE = '10223';

export function hmacHex(secretKey: string, text: string): string {
  return createHmac('sha256', secretKey).update(text, 'utf8').digest('hex');
}

/** Constant time compare of two hex digests; false on any shape difference. */
export function sameHex(expected: string, given: unknown): boolean {
  if (typeof given !== 'string' || !/^[0-9a-f]+$/i.test(given) || given.length !== expected.length)
    return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(given.toLowerCase(), 'hex'));
}

export function newRandomKey(): string {
  let digits = '';
  for (let i = 0; i < 9; i += 1) digits += String(randomInt(10));
  return `${Date.now()}${digits}`;
}

/** The Authorization header for one call (AC-1). `path` has no query string; `body` is the exact text sent. */
export function authorization(
  config: Pick<IyzicoConfig, 'apiKey' | 'secretKey'>,
  randomKey: string,
  path: string,
  body: string,
): string {
  const signature = hmacHex(config.secretKey, `${randomKey}${path}${body}`);
  const plain = `apiKey:${config.apiKey}&randomKey:${randomKey}&signature:${signature}`;
  return `IYZWSv2 ${Buffer.from(plain, 'utf8').toString('base64')}`;
}

export type IyzicoAnswer = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The error code of a failure answer as text, or null. */
export function errorCode(answer: IyzicoAnswer): string | null {
  const code = answer.errorCode;
  return typeof code === 'string' && code.length > 0 && code.length <= 20 ? code : null;
}

export type Call = {
  method: 'POST' | 'GET';
  /** The path, starting with `/`, without a query string. */
  path: string;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
};

/**
 * One signed call. Answers the parsed JSON (numbers kept as text) of a 2xx or 4xx answer; iyzico reports its own
 * refusals as `status: failure` (often with HTTP 200), so the caller reads `status`. Throws `psp_timeout` (no
 * answer in time, or too little time left to start, X-1), `psp_not_configured` (an auth error code in the body),
 * `psp_error` (401, 403, 5xx, network: X-13), `psp_bad_response` (not a JSON object, or over 512 KiB: X-19).
 */
export async function iyzicoCall(config: IyzicoConfig, deadline: number, call: Call): Promise<IyzicoAnswer> {
  const left = deadline - (config.now ?? Date.now)();
  if (left < IYZICO_MIN_CALL_MS) throw new PspError('psp_timeout');
  const body = call.body === undefined ? '' : JSON.stringify(call.body);
  const randomKey = (config.randomKey ?? newRandomKey)();
  const query = call.query === undefined ? '' : `?${new URLSearchParams(call.query).toString()}`;
  const doFetch = config.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(`${config.baseUrl}${call.path}${query}`, {
      method: call.method,
      headers: {
        Authorization: authorization(config, randomKey, call.path, body),
        'x-iyzi-rnd': randomKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: call.method === 'POST' ? body : undefined,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(left),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    throw new PspError(name === 'TimeoutError' || name === 'AbortError' ? 'psp_timeout' : 'psp_error');
  }
  // X-13: a 5xx, or a bare 401 or 403, may be an outage or a WAF, not a wrong key: try again later. A 401 or 403
  // whose body names an auth code is a wrong key (slice review 2026-12-15).
  if (response.status >= 500) throw new PspError('psp_error');
  if (response.status === 401 || response.status === 403) {
    let denied: unknown = null;
    try {
      denied = parseIyzicoJson(await readCapped(response));
    } catch {
      // A body that is not JSON (or not readable) stays a bare refusal.
    }
    const deniedCode = isObject(denied) ? errorCode(denied) : null;
    throw new PspError(
      deniedCode !== null && AUTH_CODES.has(deniedCode) ? 'psp_not_configured' : 'psp_error',
    );
  }
  const length = Number(response.headers.get('content-length') ?? '0');
  if (length > IYZICO_MAX_ANSWER_BYTES) throw new PspError('psp_bad_response');

  const text = await readCapped(response);
  let answer: unknown;
  try {
    answer = parseIyzicoJson(text);
  } catch {
    throw new PspError('psp_bad_response');
  }
  if (!isObject(answer)) throw new PspError('psp_bad_response');
  const code = errorCode(answer);
  if (answer.status === 'failure' && code !== null && AUTH_CODES.has(code)) {
    throw new PspError('psp_not_configured');
  }
  if (answer.status !== 'success' && answer.status !== 'failure') throw new PspError('psp_bad_response');
  return answer;
}

/**
 * X-19: the answer's text, read chunk by chunk and given up past the cap, so an oversized body is never held whole
 * (security review 2026-12-15).
 */
async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > IYZICO_MAX_ANSWER_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new PspError('psp_bad_response');
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof PspError) throw error;
    const name = error instanceof Error ? error.name : '';
    throw new PspError(name === 'TimeoutError' || name === 'AbortError' ? 'psp_timeout' : 'psp_error');
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks));
}
