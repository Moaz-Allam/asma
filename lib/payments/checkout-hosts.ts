import 'server-only';

import { pspDriver } from '@/lib/env';
import { appOrigin } from '@/lib/http/origin';

/**
 * The card page hosts of each PSP driver (spec 0011-08 AC-21, R-5), with no `lib/psp` import, so 09's redirect
 * can check a URL too. The adapters read their `checkoutHosts` from here, and a test asserts they match.
 */

/**
 * Spec 0011-08b AC-11, X-18: iyzico's hosted card page host for each of its API hosts. The adapter takes the list
 * of its own base URL; an unknown base URL gets none, so every card page URL is refused. Confirm in sandbox (B3).
 */
export const iyzicoPageHostsByApi: Readonly<Record<string, readonly string[]>> = {
  'https://sandbox-api.iyzipay.com': ['sandbox-cpp.iyzipay.com'],
  'https://api.iyzipay.com': ['cpp.iyzipay.com'],
};

/** The card page hosts of one iyzico API host (`IYZICO_BASE_URL`, read in `lib/psp` only). */
export function iyzicoPageHostsFor(baseUrl: string): readonly string[] {
  return Object.hasOwn(iyzicoPageHostsByApi, baseUrl) ? iyzicoPageHostsByApi[baseUrl]! : [];
}

/**
 * Every iyzico card page host, for a check made outside `lib/psp`, which cannot read the base URL (lint): both are
 * iyzico's own hosts, and the relay checks the narrower list of its own base URL first.
 */
export const iyzicoCheckoutHosts: readonly string[] = [
  ...new Set(Object.values(iyzicoPageHostsByApi).flat()),
];

export type PspDriverName = 'off' | 'fake' | 'iyzico';

export function checkoutHostsFor(driver: PspDriverName, origin: string): readonly string[] {
  if (driver === 'fake') return [new URL(origin).host];
  if (driver === 'iyzico') return iyzicoCheckoutHosts;
  return [];
}

/** The hosts of the driver this deployment runs. */
export function activeCheckoutHosts(): readonly string[] {
  return checkoutHostsFor(pspDriver(), appOrigin());
}
