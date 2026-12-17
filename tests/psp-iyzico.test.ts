import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { createPsp, isPspError, type CheckoutRequest, type PspAdapter } from '@/lib/psp';
import {
  buyerName,
  createIyzicoAdapter,
  FALLBACK_BUYER_EMAIL,
  initializeBody,
  PLACEHOLDER_IDENTITY_NUMBER,
} from '@/lib/psp/iyzico';
import { iyzicoCheckoutHosts, iyzicoPageHostsFor } from '@/lib/payments/checkout-hosts';
import {
  decimalToMinor,
  parseIyzicoJson,
  readDecimal,
  signatureText,
  sumToMinorHalfUp,
} from '@/lib/psp/iyzico-decimal';
import { readPayment } from '@/lib/psp/iyzico-map';
import { authorization, iyzicoCall, type IyzicoConfig } from '@/lib/psp/iyzico-http';
import { dailyMismatch } from '@/lib/relay/reconcile';

import {
  createIyzicoSim,
  SIM_API_KEY,
  SIM_BASE,
  SIM_PAGE_HOST,
  SIM_SECRET,
  type SimOptions,
} from './fixtures/iyzico/sim';

/**
 * Spec 0011-08b: the iyzico driver's own cases, beyond the shared contract (psp-contract.test.ts). Every answer
 * comes from the recorded fixtures through the in-memory iyzico in `tests/fixtures/iyzico/sim.ts`, which also
 * checks our IYZWSv2 header on every call.
 */

const ATTEMPT = '11111111-1111-4111-8111-111111111111';
const FEE = '22222222-2222-4222-8222-222222222222';
const REFUND = '33333333-3333-4333-8333-333333333333';

const request: CheckoutRequest = {
  attemptId: ATTEMPT,
  feeId: FEE,
  feeKind: 'provider_fee',
  amount: 12_340,
  currency: 'TRY',
  locale: 'ar',
  callbackUrl: 'https://aldebyani.example/api/psp/callback',
  buyer: {
    id: 'payer-1',
    fullName: 'Ayşe Nur Yılmaz',
    email: null,
    phone: '+905551112233',
    city: 'Istanbul',
    ip: null,
  },
};

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'none';
  } catch (error) {
    return isPspError(error) ? error.code : `other: ${String(error)}`;
  }
};

function setup(options: SimOptions = {}, extra: Partial<IyzicoConfig> = {}) {
  const sim = createIyzicoSim(options);
  const config: IyzicoConfig = {
    apiKey: SIM_API_KEY,
    secretKey: SIM_SECRET,
    baseUrl: SIM_BASE,
    fetch: sim.fetch as typeof fetch,
    ...extra,
  };
  return { sim, adapter: createIyzicoAdapter(config), config };
}

async function paid(adapter: PspAdapter, sim: ReturnType<typeof createIyzicoSim>) {
  const page = await adapter.initializeCheckout(request);
  sim.pay(page.token, 'success');
  const result = await adapter.retrieveCheckout(page.token);
  if (result.status !== 'paid') throw new Error('not paid');
  return { page, result };
}

const json = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('AC-3: figures as exact text, never a float', () => {
  it('keeps every JSON number as its source text', () => {
    expect(
      parseIyzicoJson('{"a": 0E-8, "b": 5.20000000, "c": [0.20800000], "id": 123456789012345678901}'),
    ).toEqual({
      a: '0E-8',
      b: '5.20000000',
      c: ['0.20800000'],
      id: '123456789012345678901',
    });
  });

  it('reads amounts in whole minor units only', () => {
    expect(decimalToMinor('5.20000000')).toBe(520);
    expect(decimalToMinor('0E-8')).toBe(0);
    expect(decimalToMinor('123.45')).toBe(12_345);
    expect(decimalToMinor('1E+2')).toBe(10_000);
    expect(decimalToMinor('0.205')).toBeNull();
    expect(decimalToMinor('-1.00')).toBeNull();
    expect(decimalToMinor('1000000.01')).toBeNull();
    expect(decimalToMinor(5.2)).toBeNull();
    expect(decimalToMinor('5,20')).toBeNull();
  });

  it('rounds the cut once, half up (D-2)', () => {
    expect(sumToMinorHalfUp(['0.20800000', '0.25000000'])).toBe(46);
    expect(sumToMinorHalfUp(['0.40040000', '0.25000000'])).toBe(65);
    expect(sumToMinorHalfUp(['0.00500000', '0E-8'])).toBe(1);
    expect(sumToMinorHalfUp(['0.00499999', '0'])).toBe(0);
    expect(sumToMinorHalfUp(['x', '0'])).toBeNull();
  });

  it('writes the signature text iyzico signs', () => {
    expect(signatureText('50.00')).toBe('50');
    expect(signatureText('10.50000000')).toBe('10.5');
    expect(signatureText('0E-8')).toBe('0');
    expect(signatureText('0.05')).toBe('0.05');
    expect(readDecimal('1.5e3')).toEqual({ digits: 1500n, scale: 0 });
  });

  it('no decimal goes through Number() or parseFloat in the driver (source test)', () => {
    // Only these Number() calls stand: a BigInt already bounded by MAX_MINOR, an exponent, the content-length.
    const allowed = ['Number(minor)', 'Number(exp)', "Number(response.headers.get('content-length')"];
    for (const file of ['iyzico.ts', 'iyzico-map.ts', 'iyzico-http.ts', 'iyzico-decimal.ts']) {
      const source = readFileSync(`lib/psp/${file}`, 'utf8');
      expect(source).not.toMatch(/parseFloat|parseInt|Number\.parseFloat|\+\s*answer\./);
      const calls = source.match(/Number\([^)]*\)?/g) ?? [];
      for (const call of calls) expect(allowed.some((a) => call.startsWith(a))).toBe(true);
    }
  });

  it('nothing in the driver logs (AC-10, source test)', () => {
    for (const file of ['iyzico.ts', 'iyzico-map.ts', 'iyzico-http.ts', 'iyzico-decimal.ts']) {
      const source = readFileSync(`lib/psp/${file}`, 'utf8');
      expect(source).not.toMatch(/console\.|observability|from '@\/lib\/observability/);
    }
  });
});

describe('AC-1: IYZWSv2', () => {
  it('signs randomKey + path + body with the secret and encodes the key line in base64', () => {
    const header = authorization({ apiKey: 'k', secretKey: 's' }, '123', '/payment/bin/check', '{"a":1}');
    const signature = createHmac('sha256', 's').update('123/payment/bin/check{"a":1}').digest('hex');
    expect(header).toBe(
      `IYZWSv2 ${Buffer.from(`apiKey:k&randomKey:123&signature:${signature}`).toString('base64')}`,
    );
  });

  it('every call the driver makes passes iyzico’s check (the sim refuses a bad header)', async () => {
    const { adapter, sim } = setup();
    await paid(adapter, sim);
    expect(sim.calls.length).toBe(2);
  });

  it('a wrong key is refused by iyzico with an auth code: psp_not_configured', async () => {
    const { adapter } = setup({}, { secretKey: 'wrong' });
    expect(await code(adapter.initializeCheckout(request))).toBe('psp_not_configured');
  });
});

describe('AC-4, AC-13: the initialize body', () => {
  it('sends one virtual item, one installment, PRODUCT, our ids, and the same figure three times (X-16)', () => {
    const body = initializeBody(request);
    expect(body).toMatchObject({
      locale: 'en',
      conversationId: ATTEMPT,
      price: '123.40',
      paidPrice: '123.40',
      currency: 'TRY',
      basketId: FEE,
      paymentGroup: 'PRODUCT',
      enabledInstallments: [1],
      basketItems: [{ id: FEE, price: '123.40', itemType: 'VIRTUAL', name: 'Aldebyani hizmet veren ücreti' }],
    });
    expect(body).not.toHaveProperty('shippingAddress');
    expect(JSON.stringify(body)).not.toMatch(/subMerchant/);
  });

  it('buyer data per O-1 and O-2: placeholder ID, sign in phone, fallback email, city only address, no IP', () => {
    const body = initializeBody(request);
    expect(body.buyer).toEqual({
      id: 'payer-1',
      name: 'Ayşe Nur',
      surname: 'Yılmaz',
      identityNumber: PLACEHOLDER_IDENTITY_NUMBER,
      email: FALLBACK_BUYER_EMAIL,
      gsmNumber: '+905551112233',
      registrationAddress: 'Istanbul, Türkiye',
      city: 'Istanbul',
      country: 'Turkey',
    });
    expect(body.billingAddress).toEqual({
      contactName: 'Ayşe Nur Yılmaz',
      city: 'Istanbul',
      country: 'Turkey',
      address: 'Istanbul, Türkiye',
    });
    // A one word name: the contact is that word, not the pair (slice review 2026-12-15).
    expect(
      (
        initializeBody({ ...request, buyer: { ...request.buyer, fullName: 'Ali' } }).billingAddress as {
          contactName: string;
        }
      ).contactName,
    ).toBe('Ali');
    expect(initializeBody({ ...request, buyer: { ...request.buyer, ip: '10.0.0.9' } }).buyer).toMatchObject({
      ip: '10.0.0.9',
    });
  });

  it('the card page is tr for tr and en otherwise', () => {
    expect(initializeBody({ ...request, locale: 'tr' }).locale).toBe('tr');
    expect(initializeBody({ ...request, locale: 'en' }).locale).toBe('en');
  });

  it('splits names, and names a nameless payer (X-17)', () => {
    expect(buyerName('Ali')).toEqual({ name: 'Ali', surname: 'Ali' });
    expect(buyerName('  محمد   علي ')).toEqual({ name: 'محمد', surname: 'علي' });
    expect(buyerName(null)).toEqual({ name: 'Aldebyani', surname: 'Kullanıcı' });
  });

  it('refuses SAR without a call, and a payer with no phone', async () => {
    const { adapter, sim } = setup();
    expect(await code(adapter.initializeCheckout({ ...request, currency: 'SAR' }))).toBe(
      'psp_not_configured',
    );
    expect(
      await code(adapter.initializeCheckout({ ...request, buyer: { ...request.buyer, phone: null } })),
    ).toBe('psp_bad_response');
    expect(sim.calls).toHaveLength(0);
  });

  it('a page on the sandbox card host, which is the adapter’s only host (X-18)', async () => {
    const { adapter } = setup();
    const page = await adapter.initializeCheckout(request);
    expect(new URL(page.paymentPageUrl).host).toBe(SIM_PAGE_HOST);
    expect(adapter.checkoutHosts).toEqual([SIM_PAGE_HOST]);
    // AC-11: lib/payments' union (the redirect's check) holds every host the adapter allows.
    for (const host of adapter.checkoutHosts) expect(iyzicoCheckoutHosts).toContain(host);
    expect(iyzicoPageHostsFor('https://api.iyzipay.com')).toEqual(['cpp.iyzipay.com']);
    expect(iyzicoPageHostsFor('https://api.iyzipay.com.evil.example')).toEqual([]);
    expect(iyzicoPageHostsFor('constructor')).toEqual([]);
  });

  it('an answer without its signature, or for another conversation, is refused (X-7, X-8)', async () => {
    for (const change of [
      { signature: undefined },
      { conversationId: 'other' },
      { signature: 'ab'.repeat(32) },
    ]) {
      const { adapter } = setup({
        intercept: (path) =>
          path.endsWith('/initialize/auth/ecom')
            ? json({
                status: 'success',
                conversationId: ATTEMPT,
                token: 't',
                paymentPageUrl: `https://${SIM_PAGE_HOST}?token=t`,
                signature: createHmac('sha256', SIM_SECRET).update(`${ATTEMPT}:t`).digest('hex'),
                ...change,
              })
            : undefined,
      });
      expect(await code(adapter.initializeCheckout(request))).toBe('psp_bad_response');
    }
  });
});

describe('AC-5: retrieve', () => {
  it('a paid page: amount, currency, the cut rounded once, our ids, the payment id', async () => {
    const { adapter, sim } = setup();
    const { result } = await paid(adapter, sim);
    expect(result).toMatchObject({
      status: 'paid',
      amount: 12_340,
      currency: 'TRY',
      pspFee: 46,
      conversationId: ATTEMPT,
      basketId: FEE,
    });
  });

  it.each([
    ['review', 'pending'],
    ['threeds', 'pending'],
    ['no_fraud_status', 'pending'],
    ['failure', 'failed'],
  ] as const)('%s reads %s (X-6)', async (outcome, status) => {
    const { adapter, sim } = setup();
    const page = await adapter.initializeCheckout(request);
    sim.pay(page.token, outcome);
    expect((await adapter.retrieveCheckout(page.token)).status).toBe(status);
  });

  it('a paid answer with a wrong signature, another token, another currency or no conversation is refused', async () => {
    const tamper = [
      (t: string) => t.replace(/"signature": "[0-9a-f]+"/, `"signature": "${'0'.repeat(64)}"`),
      (t: string) => t.replace(/"token": "[^"]+"/, '"token": "someone-else"'),
      (t: string) => t.replace(/"conversationId": "[^"]+",/, ''),
      (t: string) => t.replace(/,\s*"signature": "[0-9a-f]+"/, ''),
    ];
    for (const change of tamper) {
      const sim = createIyzicoSim();
      const config = { apiKey: SIM_API_KEY, secretKey: SIM_SECRET, baseUrl: SIM_BASE };
      const adapter = createIyzicoAdapter({
        ...config,
        fetch: (async (url: string, init: RequestInit) => {
          const answer = await sim.fetch(url, init);
          if (!String(url).endsWith('/ecom/detail')) return answer;
          return json(change(await answer.text()));
        }) as typeof fetch,
      });
      const page = await adapter.initializeCheckout(request);
      sim.pay(page.token, 'success');
      expect(await code(adapter.retrieveCheckout(page.token))).toBe('psp_bad_response');
    }
    const other = setup({ currency: 'USD' });
    const page = await other.adapter.initializeCheckout(request);
    other.sim.pay(page.token, 'success');
    expect(await code(other.adapter.retrieveCheckout(page.token))).toBe('psp_bad_response');
  });

  it('an unknown failure code tries again, never reads as nothing paid (X-2)', async () => {
    const { adapter } = setup({
      intercept: (path) =>
        path.endsWith('/ecom/detail') ? json({ status: 'failure', errorCode: '99999' }) : undefined,
    });
    expect(await code(adapter.retrieveCheckout('t'))).toBe('psp_error');
  });

  it('a payment id over 150 characters is refused (X-5)', async () => {
    const { adapter, sim } = setup();
    const page = await adapter.initializeCheckout(request);
    sim.pay(page.token, 'success');
    const tampered = createIyzicoAdapter({
      apiKey: SIM_API_KEY,
      secretKey: SIM_SECRET,
      baseUrl: SIM_BASE,
      fetch: (async (url: string, init: RequestInit) => {
        const answer = await sim.fetch(url, init);
        if (!String(url).endsWith('/ecom/detail')) return answer;
        const text = await answer.text();
        const id = /"paymentId": "([^"]+)"/.exec(text)?.[1] ?? '';
        const longId = '9'.repeat(151);
        const signature = createHmac('sha256', SIM_SECRET)
          .update(['SUCCESS', longId, 'TRY', FEE, ATTEMPT, '123.4', '123.4', page.token].join(':'))
          .digest('hex');
        return json(
          text
            .split(`"paymentId": "${id}"`)
            .join(`"paymentId": "${longId}"`)
            .replace(/"signature": "[0-9a-f]+"/, `"signature": "${signature}"`),
        );
      }) as typeof fetch,
    });
    expect(await code(tampered.retrieveCheckout(page.token))).toBe('psp_bad_response');
  });
});

describe('AC-7: refund once, without an idempotency key', () => {
  it('refunds by the item transaction with our refund id as the conversation, and a deterministic id', async () => {
    const { adapter, sim } = setup();
    const { result } = await paid(adapter, sim);
    const refund = await adapter.refundPayment({
      pspPaymentId: result.pspPaymentId,
      amount: 12_340,
      currency: 'TRY',
      reference: REFUND,
    });
    expect(refund).toEqual({ pspRefundId: `iyzico:refund:${result.pspPaymentId}`, existing: false });
    const post = sim.calls.find((c) => c.path === '/payment/refund');
    expect(post?.body).toMatchObject({
      conversationId: REFUND,
      paymentTransactionId: sim.payment(result.pspPaymentId)?.tx,
      price: '123.40',
    });
  });

  it('a same day refusal cancels instead; a retry then finds it, and the daily compare passes (X-4, X-10)', async () => {
    const { adapter, sim } = setup({ sameDay: true });
    const { result } = await paid(adapter, sim);
    const input = {
      pspPaymentId: result.pspPaymentId,
      amount: 12_340,
      currency: 'TRY' as const,
      reference: REFUND,
    };
    expect(await adapter.refundPayment(input)).toEqual({
      pspRefundId: `iyzico:refund:${result.pspPaymentId}`,
      existing: false,
    });
    expect(sim.payment(result.pspPaymentId)?.cancelled).toBe(true);
    expect(await adapter.refundPayment(input)).toEqual({
      pspRefundId: `iyzico:refund:${result.pspPaymentId}`,
      existing: true,
    });
    const found = await adapter.retrievePayment(result.pspPaymentId);
    expect(found).toMatchObject({ status: 'refunded', refundedAmount: 12_340, pspFee: 46 });
    const row = {
      kind: 'fee' as const,
      ref_id: FEE,
      psp_payment_id: result.pspPaymentId,
      status: 'refunded' as const,
      amount: 12_340,
      currency: 'TRY',
      psp_fee_amount: 46,
    };
    expect(dailyMismatch(row, found)).toBe(false);
  });

  it('a lost answer, a lagging report: the second refund is refused by iyzico and nothing is paid twice (X-3)', async () => {
    const lag = { reportingLag: true };
    const { adapter, sim } = setup(lag);
    const { result } = await paid(adapter, sim);
    const input = {
      pspPaymentId: result.pspPaymentId,
      amount: 12_340,
      currency: 'TRY' as const,
      reference: REFUND,
    };
    await adapter.refundPayment(input);
    // D249: a refusal under reporting lag still reads as psp_refused, which is why that cause stays advisory.
    expect(await code(adapter.refundPayment(input))).toBe('psp_refused');
    expect(sim.payment(result.pspPaymentId)?.refunds).toEqual([12_340]);
    lag.reportingLag = false;
  });

  it('a refused refund at HTTP 200 never counts (X-9)', async () => {
    const { adapter, sim } = setup({
      intercept: (path) =>
        path === '/payment/refund'
          ? json({ status: 'failure', errorCode: '5091', price: 123.4 }, 200)
          : undefined,
    });
    const { result } = await paid(adapter, sim);
    expect(
      await code(
        adapter.refundPayment({
          pspPaymentId: result.pspPaymentId,
          amount: 12_340,
          currency: 'TRY',
          reference: REFUND,
        }),
      ),
    ).toBe('psp_refused');
  });

  it('a payment the report does not list yet is tried again (X-3)', async () => {
    const { adapter } = setup();
    expect(
      await code(
        adapter.refundPayment({ pspPaymentId: '42', amount: 100, currency: 'TRY', reference: REFUND }),
      ),
    ).toBe('psp_error');
  });

  it('refuses SAR, and a refund above the payment (X-16)', async () => {
    const { adapter, sim } = setup();
    const { result } = await paid(adapter, sim);
    expect(
      await code(
        adapter.refundPayment({
          pspPaymentId: result.pspPaymentId,
          amount: 1,
          currency: 'SAR',
          reference: REFUND,
        }),
      ),
    ).toBe('psp_not_configured');
    expect(
      await code(
        adapter.refundPayment({
          pspPaymentId: result.pspPaymentId,
          amount: 12_341,
          currency: 'TRY',
          reference: REFUND,
        }),
      ),
    ).toBe('reconcile_mismatch');
  });

  it('never posts a refund with less than 3 seconds left (X-1)', async () => {
    let now = 1_000_000;
    const sim = createIyzicoSim();
    const adapter = createIyzicoAdapter({
      apiKey: SIM_API_KEY,
      secretKey: SIM_SECRET,
      baseUrl: SIM_BASE,
      now: () => now,
      fetch: (async (url: string, init: RequestInit) => {
        // The report takes 12 of the 14 seconds.
        if (String(url).includes('/v2/reporting/')) now += 12_000;
        return sim.fetch(url, init);
      }) as typeof fetch,
    });
    const page = await adapter.initializeCheckout(request);
    sim.pay(page.token, 'success');
    const result = await adapter.retrieveCheckout(page.token);
    if (result.status !== 'paid') throw new Error('not paid');
    expect(
      await code(
        adapter.refundPayment({
          pspPaymentId: result.pspPaymentId,
          amount: 12_340,
          currency: 'TRY',
          reference: REFUND,
        }),
      ),
    ).toBe('psp_timeout');
    expect(sim.calls.some((c) => c.path === '/payment/refund')).toBe(false);
  });
});

describe('AC-6: retrieve a payment', () => {
  it('paid, then refunded with the refunded amount', async () => {
    const { adapter, sim } = setup();
    const { result } = await paid(adapter, sim);
    expect(await adapter.retrievePayment(result.pspPaymentId)).toMatchObject({
      status: 'paid',
      amount: 12_340,
      refundedAmount: 0,
      pspFee: 46,
    });
  });

  it('a null refund status makes no claim; a claim with no done entry tries again (review 2026-12-15)', () => {
    const answer = (refundStatus: unknown) =>
      ({
        status: 'success',
        payments: [
          {
            paymentId: '27',
            paymentStatus: '1',
            paidPrice: '123.40',
            currency: 'TRY',
            paymentRefundStatus: refundStatus,
            refunds: [],
          },
        ],
      }) as never;
    expect(readPayment(answer(null), '27').status).toBe('paid');
    expect(readPayment(answer(undefined), '27').status).toBe('paid');
    expect(() => readPayment(answer('TOTAL_REFUNDED'), '27')).toThrow();
  });
});

describe('AC-8: the webhook', () => {
  it('accepts the V3 signature in any header case, with a numeric payment id kept exact', async () => {
    const { adapter, sim } = setup();
    const event = await adapter.verifyWebhook(sim.webhook({ token: 'tok', paymentId: '20885695' }));
    expect(event).toMatchObject({ token: 'tok', pspPaymentId: '20885695' });
    expect(event.eventKey).toMatch(/^iyzico:[0-9a-f]{64}$/);
    expect(event.payload).not.toHaveProperty('token');
    expect(event.payload).not.toHaveProperty('merchantId');
  });

  it('refuses no header, a short or uppercase-wrong signature, a forged one, and junk', async () => {
    const { adapter, sim } = setup();
    const good = sim.webhook({ token: 'tok', paymentId: '1' });
    const signature = good.headers.get('x-iyz-signature-v3') ?? '';
    const cases = [
      { rawBody: good.rawBody, headers: new Headers() },
      { rawBody: good.rawBody, headers: new Headers({ 'x-iyz-signature-v3': signature.slice(0, 60) }) },
      { rawBody: good.rawBody, headers: new Headers({ 'x-iyz-signature-v3': 'Z'.repeat(64) }) },
      sim.webhook({ token: 'tok', paymentId: '1' }, false),
      { rawBody: 'not json', headers: good.headers },
      { rawBody: good.rawBody.replace('"tok"', '{"x":1}'), headers: good.headers },
    ];
    for (const input of cases) expect(await code(adapter.verifyWebhook(input))).toBe('webhook_invalid');
    // Uppercase hex of the right digest is the same signature.
    expect(
      await code(
        adapter.verifyWebhook({
          rawBody: good.rawBody,
          headers: new Headers({ 'X-IYZ-SIGNATURE-V3': signature.toUpperCase() }),
        }),
      ),
    ).toBe('none');
  });

  it('another status is another event (X-12)', async () => {
    const { adapter, sim } = setup();
    const a = await adapter.verifyWebhook(sim.webhook({ token: 'tok', paymentId: '1', status: 'SUCCESS' }));
    const b = await adapter.verifyWebhook(sim.webhook({ token: 'tok', paymentId: '1', status: 'FAILURE' }));
    expect(a.eventKey).not.toBe(b.eventKey);
  });
});

describe('AC-9: transport errors', () => {
  const answer = (response: Response | Error) =>
    createIyzicoAdapter({
      apiKey: SIM_API_KEY,
      secretKey: SIM_SECRET,
      baseUrl: SIM_BASE,
      fetch: (async () => {
        if (response instanceof Error) throw response;
        return response;
      }) as typeof fetch,
    });

  it.each([
    ['a 403 HTML page', new Response('<html>blocked</html>', { status: 403 }), 'psp_error'],
    ['a 401', new Response('', { status: 401 }), 'psp_error'],
    ['a 401 naming an auth code', json({ status: 'failure', errorCode: '1000' }, 401), 'psp_not_configured'],
    ['a 403 naming another code', json({ status: 'failure', errorCode: '5001' }, 403), 'psp_error'],
    ['a 502', new Response('', { status: 502 }), 'psp_error'],
    ['not JSON', new Response('<html/>', { status: 200 }), 'psp_bad_response'],
    ['an array', json([1]), 'psp_bad_response'],
    ['no status', json({ token: 't' }), 'psp_bad_response'],
    ['an auth code', json({ status: 'failure', errorCode: '1001' }), 'psp_not_configured'],
    ['over 512 KiB', json({ status: 'success', pad: 'x'.repeat(600 * 1024) }), 'psp_bad_response'],
    ['a network error', new TypeError('fetch failed'), 'psp_error'],
    ['a timeout', Object.assign(new Error('timed out'), { name: 'TimeoutError' }), 'psp_timeout'],
  ])('%s', async (_name, response, expected) => {
    expect(await code(answer(response).retrieveCheckout('t'))).toBe(expected);
  });

  it('a call is never started with less than 3 seconds left', async () => {
    const config: IyzicoConfig = { apiKey: 'k', secretKey: 's', baseUrl: SIM_BASE, now: () => 0 };
    expect(await code(iyzicoCall(config, 2_999, { method: 'POST', path: '/x', body: {} }))).toBe(
      'psp_timeout',
    );
  });
});

describe('AC-2: without the keys, iyzico refuses cleanly', () => {
  it('createPsp with no config builds the refusing slot', async () => {
    const psp = createPsp({ driver: 'iyzico', origin: 'https://x.example', iyzico: null });
    expect(await code(psp.initializeCheckout(request))).toBe('psp_not_configured');
    expect(psp.checkoutHosts).toEqual([]);
  });
});
