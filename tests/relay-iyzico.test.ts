import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '@/lib/db/types';
import { createIyzicoAdapter } from '@/lib/psp/iyzico';
import type { IyzicoConfig } from '@/lib/psp/iyzico-http';
import { isPspError, type CheckoutRequest } from '@/lib/psp/types';

import {
  createIyzicoSim,
  SIM_API_KEY,
  SIM_BASE,
  SIM_PAGE_HOST,
  SIM_SECRET,
  type SimOptions,
} from './fixtures/iyzico/sim';

/**
 * Spec 0011-08b AC-7, AC-9, AC-13 (slice review 2026-12-15): the relay's handlers against the iyzico adapter on the
 * recorded sim, not the fake: what the relay hands the adapter reaches iyzico (the phone, the attempt and fee ids,
 * the refund id), and each PSP error ends the way 08 maps it. Two refunds at once post once (X-3).
 */

const mocks = vi.hoisted(() => ({
  raiseAlert: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  isEnabled: vi.fn(async () => true),
}));
vi.mock('@/lib/observability/alert', () => ({ raiseAlert: mocks.raiseAlert }));
vi.mock('@/lib/observability/log', () => ({ log: mocks.log }));
vi.mock('@/lib/flags', () => ({ isEnabled: mocks.isEnabled }));
vi.mock('@/lib/http/origin', () => ({ appOrigin: () => 'https://aldebyani.example' }));

const { initializeCheckout, refundPayment } = await import('@/lib/relay/handlers');

const ATTEMPT = '11111111-1111-4111-8111-111111111111';
const FEE = '22222222-2222-4222-8222-222222222222';
const REFUND = '33333333-3333-4333-8333-333333333333';
const ROW = '44444444-4444-4444-8444-444444444444';
const PHONE = '+905551234567';

type Call = { fn: string; args: Record<string, unknown> };

function scriptedDb(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const db = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown> = {}) => {
      calls.push({ fn, args });
      const value = answers[fn];
      if (value instanceof Error) return { data: null, error: { message: value.message } };
      return { data: value ?? null, error: null };
    }),
  } as unknown as Db;
  return { db, calls };
}

function context(overrides: Record<string, unknown> = {}) {
  return {
    attempt_id: ATTEMPT,
    attempt_status: 'queued',
    locale: 'tr',
    psp_token: null,
    region: 'TR',
    attempt_age_seconds: 5,
    payer_ip: '203.0.113.7',
    fee_payment_id: FEE,
    fee_kind: 'commission',
    fee_status: 'pending',
    amount: 12_340,
    currency: 'TRY',
    payer_id: 'p-1',
    full_name: 'Ayşe Yılmaz',
    email: null,
    phone: PHONE,
    settings: { hold_minutes: 15, buyer_city: 'Istanbul' },
    ...overrides,
  };
}

function row(kind: string, payload: Record<string, unknown>, attempts = 1) {
  return {
    id: ROW,
    kind,
    idempotency_key: 'k',
    payload,
    attempts,
    region: 'TR',
    claim_token: '2026-12-16T10:00:00.123456+00:00',
  };
}

function setup(options: SimOptions = {}) {
  const sim = createIyzicoSim(options);
  const config: IyzicoConfig = {
    apiKey: SIM_API_KEY,
    secretKey: SIM_SECRET,
    baseUrl: SIM_BASE,
    fetch: sim.fetch as typeof fetch,
  };
  return { sim, psp: createIyzicoAdapter(config) };
}

const request: CheckoutRequest = {
  attemptId: ATTEMPT,
  feeId: FEE,
  feeKind: 'commission',
  amount: 10_000,
  currency: 'TRY',
  locale: 'tr',
  callbackUrl: 'https://aldebyani.example/api/psp/callback',
  buyer: { id: 'p-1', fullName: 'Ayşe Yılmaz', email: null, phone: PHONE, city: 'Istanbul', ip: null },
};

/** A paid payment on the sim; its payment id. */
async function paidPayment(setupResult: ReturnType<typeof setup>): Promise<string> {
  const page = await setupResult.psp.initializeCheckout(request);
  setupResult.sim.pay(page.token, 'success');
  const result = await setupResult.psp.retrieveCheckout(page.token);
  if (result.status !== 'paid') throw new Error('not paid');
  return result.pspPaymentId;
}

const refundRow = (pspPaymentId: string, attempts = 1) =>
  row(
    'refund.request',
    { fee_refund_id: REFUND, psp_payment_id: pspPaymentId, amount: 10_000, currency: 'TRY' },
    attempts,
  );

beforeEach(() => {
  mocks.raiseAlert.mockClear();
  mocks.isEnabled.mockReset();
  mocks.isEnabled.mockResolvedValue(true);
});

const alerts = () => mocks.raiseAlert.mock.calls.map(([reason, detail]) => [reason, detail.recordId]);

describe('checkout.initialize on iyzico (AC-4, AC-13)', () => {
  const init = row('checkout.initialize', { attempt_id: ATTEMPT, fee_payment_id: FEE });

  it('sends the attempt, the fee and the payer’s phone, and stores the card page on iyzico’s host', async () => {
    const { sim, psp } = setup();
    const { db, calls } = scriptedDb({ checkout_context: context(), mark_checkout_ready: { changed: true } });
    expect(await initializeCheckout(db, psp, init)).toEqual({ ok: true });
    const sent = sim.calls[0]?.body as Record<string, unknown>;
    expect(sent.conversationId).toBe(ATTEMPT);
    expect(sent.basketId).toBe(FEE);
    expect(sent.price).toBe('123.40');
    expect(sent.callbackUrl).toBe('https://aldebyani.example/api/psp/callback');
    const buyer = sent.buyer as Record<string, unknown>;
    expect(buyer.gsmNumber).toBe(PHONE);
    expect(buyer.ip).toBe('203.0.113.7');
    expect(buyer.registrationAddress).toBe('Istanbul, Türkiye');
    expect(JSON.stringify(sent)).not.toContain('Moda');
    const ready = calls.find((c) => c.fn === 'mark_checkout_ready');
    expect(new URL(String(ready?.args.p_url)).host).toBe(SIM_PAGE_HOST);
  });

  it('a wrong key (an auth code) fails the attempt at once and alerts psp_not_configured', async () => {
    const { psp } = setup({
      intercept: () =>
        new Response('{"status": "failure", "errorCode": "1001", "errorMessage": "x"}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const { db, calls } = scriptedDb({ checkout_context: context(), mark_checkout_failed: {} });
    expect(await initializeCheckout(db, psp, init)).toEqual({ ok: true });
    expect(calls.at(-1)?.args).toEqual({ p_attempt_id: ATTEMPT, p_reason: 'psp_not_configured' });
    expect(alerts()).toEqual([['psp_not_configured', ATTEMPT]]);
  });

  it.each([
    ['a 503', () => new Response('down', { status: 503 }), 'psp_error'],
    ['a bare 401', () => new Response('no', { status: 401 }), 'psp_error'],
    ['not JSON', () => new Response('<html>', { status: 200 }), 'psp_bad_response'],
  ])('%s retries by the schedule (%s)', async (_name, answer, code) => {
    const { psp } = setup({ intercept: answer });
    const { db, calls } = scriptedDb({ checkout_context: context() });
    expect(await initializeCheckout(db, psp, init)).toEqual({ ok: false, error: code });
    expect(calls.map((c) => c.fn)).toEqual(['checkout_context']);
  });

  it('a payer with no phone is never sent to iyzico', async () => {
    const { sim, psp } = setup();
    const { db } = scriptedDb({ checkout_context: context({ phone: null }) });
    expect(await initializeCheckout(db, psp, init)).toEqual({ ok: false, error: 'psp_bad_response' });
    expect(sim.calls).toHaveLength(0);
  });
});

describe('refund.request on iyzico (AC-7)', () => {
  it('refunds with the fee refund id as the conversation and hands over iyzico:refund:<payment id>', async () => {
    const s = setup();
    const paymentId = await paidPayment(s);
    const { db, calls } = scriptedDb({ apply_fee_refunded: { status: 'refunded', alerts: [] } });
    expect(await refundPayment(db, s.psp, refundRow(paymentId))).toEqual({ ok: true });
    const posted = s.sim.calls.find((c) => c.path === '/payment/refund')?.body;
    expect(posted?.conversationId).toBe(REFUND);
    expect(posted?.price).toBe('100.00');
    expect(calls).toEqual([
      {
        fn: 'apply_fee_refunded',
        args: { p_fee_refund_id: REFUND, p_psp_refund_id: `iyzico:refund:${paymentId}` },
      },
    ]);
  });

  it('a crash after the refund: the next try finds it and posts nothing', async () => {
    const s = setup();
    const paymentId = await paidPayment(s);
    const first = scriptedDb({ apply_fee_refunded: new Error('db down') });
    await expect(refundPayment(first.db, s.psp, refundRow(paymentId))).rejects.toThrow('apply_fee_refunded');
    const posts = () => s.sim.calls.filter((c) => c.path === '/payment/refund').length;
    expect(posts()).toBe(1);
    const second = scriptedDb({ apply_fee_refunded: { status: 'refunded', alerts: [] } });
    expect(await refundPayment(second.db, s.psp, refundRow(paymentId, 2))).toEqual({ ok: true });
    expect(posts()).toBe(1);
    expect(second.calls[0]?.args.p_psp_refund_id).toBe(`iyzico:refund:${paymentId}`);
  });

  it('a refund of less than the payment is refused and alerted, never posted (security review 2026-12-15)', async () => {
    const s = setup();
    const paymentId = await paidPayment(s);
    const { db } = scriptedDb({});
    const partial = row('refund.request', {
      fee_refund_id: REFUND,
      psp_payment_id: paymentId,
      amount: 9_999,
      currency: 'TRY',
    });
    expect(await refundPayment(db, s.psp, partial)).toEqual({ ok: false, error: 'reconcile_mismatch' });
    expect(alerts()).toEqual([['reconcile_mismatch', REFUND]]);
    expect(s.sim.calls.some((c) => c.path === '/payment/refund')).toBe(false);
  });

  it('two tries at once under reporting lag post once: iyzico refuses the second (X-3)', async () => {
    const s = setup({ reportingLag: true });
    const paymentId = await paidPayment(s);
    const outcomes = await Promise.allSettled([
      s.psp.refundPayment({ pspPaymentId: paymentId, amount: 10_000, currency: 'TRY', reference: REFUND }),
      s.psp.refundPayment({ pspPaymentId: paymentId, amount: 10_000, currency: 'TRY', reference: REFUND }),
    ]);
    expect(s.sim.payment(paymentId)?.refunds).toEqual([10_000]);
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((o) => o.status === 'rejected');
    expect(rejected?.status === 'rejected' && isPspError(rejected.reason)).toBe(true);
  });
});
