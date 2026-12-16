import { describe, expect, it, vi } from 'vitest';

/**
 * Spec 0011-08b AC-2 (slice review 2026-12-15): the driver is configured only with all three `IYZICO_*` keys; any
 * one missing builds the refusing slot, which refuses every call with `psp_not_configured`.
 */

const mocks = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));
vi.mock('@/lib/env', () => ({ getEnv: () => mocks.env, pspDriver: () => 'iyzico' }));

const { createPsp, iyzicoConfigFromEnv, isPspError } = await import('@/lib/psp');

const FULL = {
  IYZICO_API_KEY: 'k',
  IYZICO_SECRET_KEY: 's',
  IYZICO_BASE_URL: 'https://sandbox-api.iyzipay.com',
};

describe('iyzicoConfigFromEnv (AC-2)', () => {
  it('all three keys give a config', () => {
    mocks.env = { ...FULL };
    expect(iyzicoConfigFromEnv()).toEqual({ apiKey: 'k', secretKey: 's', baseUrl: FULL.IYZICO_BASE_URL });
  });

  it.each(Object.keys(FULL))('without %s: no config, and the slot refuses', async (missing) => {
    mocks.env = { ...FULL, [missing]: undefined };
    expect(iyzicoConfigFromEnv()).toBeNull();
    const psp = createPsp({ driver: 'iyzico', origin: 'https://aldebyani.example' });
    expect(psp.checkoutHosts).toEqual([]);
    const error = await psp.retrieveCheckout('t').catch((e: unknown) => e);
    expect(isPspError(error) && error.code).toBe('psp_not_configured');
  });
});
