import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * A small in-memory iyzico for the contract suite (spec 0011-08b AC-12). It answers from the recorded fixtures
 * in this folder, keeps their exact number text (`5.20000000`, `0E-8`), signs what iyzico signs with a test
 * secret, and checks our IYZWSv2 header on every call. The fixtures are iyzico's documented examples until S1
 * replaces them with sandbox answers (B3).
 */

export const SIM_API_KEY = 'sandbox-test-api-key';
export const SIM_SECRET = 'sandbox-test-secret-key';
export const SIM_BASE = 'https://sandbox-api.iyzipay.com';
export const SIM_PAGE_HOST = 'sandbox-cpp.iyzipay.com';

const here = fileURLToPath(new URL('.', import.meta.url));
const fixture = (name: string): string => readFileSync(`${here}${name}.json`, 'utf8');

const hmac = (text: string) => createHmac('sha256', SIM_SECRET).update(text, 'utf8').digest('hex');

/** Minor units as iyzico's eight decimal text: 12345 → 123.45000000. */
export function iyzicoText(minor: number): string {
  const digits = String(minor).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}000000`;
}

/** iyzico's signature text: no trailing zeros. */
function sigText(minor: number): string {
  const digits = String(minor).padStart(3, '0');
  const frac = digits.slice(-2).replace(/0+$/, '');
  return frac === '' ? digits.slice(0, -2) : `${digits.slice(0, -2)}.${frac}`;
}

/** Fill a fixture: `"__KEY__"` becomes the raw text given (a JSON number, string or array text). */
function fill(name: string, values: Record<string, string>): string {
  let text = fixture(name);
  for (const [key, value] of Object.entries(values)) text = text.split(`"__${key}__"`).join(value);
  return text;
}

const str = (value: string) => JSON.stringify(value);

export type SimOutcome = 'success' | 'failure' | 'review' | 'threeds' | 'no_fraud_status';

type Checkout = {
  conversationId: string;
  basketId: string;
  amount: number;
  callbackUrl: string;
  outcome: SimOutcome | null;
  paymentId: string | null;
};

type Payment = {
  paymentId: string;
  conversationId: string;
  basketId: string;
  amount: number;
  tx: string;
  refunds: number[];
  cancelled: boolean;
};

export type SimOptions = {
  /** The bank's day is not closed: a refund answers the same day code (AC-7). */
  sameDay?: boolean;
  /** The reporting service does not show refunds yet (X-3). */
  reportingLag?: boolean;
  /** Override one answer: return a Response to use it, or undefined for the normal answer. */
  intercept?: (path: string, body: Record<string, unknown> | null) => Response | undefined;
  /** The currency the retrieve answer says. */
  currency?: string;
};

export type Sim = ReturnType<typeof createIyzicoSim>;

export function createIyzicoSim(options: SimOptions = {}) {
  const checkouts = new Map<string, Checkout>();
  const payments = new Map<string, Payment>();
  const calls: { path: string; body: Record<string, unknown> | null }[] = [];
  let seq = 0;

  const json = (text: string, status = 200) =>
    new Response(text, { status, headers: { 'content-type': 'application/json' } });
  const failure = (code: string, conversationId = '') =>
    json(fill('error', { CODE: str(code), MESSAGE: str('sim'), CONVERSATION: str(conversationId) }), 400);

  function checkAuth(path: string, headers: Headers, body: string): boolean {
    const rnd = headers.get('x-iyzi-rnd') ?? '';
    const auth = headers.get('authorization') ?? '';
    if (!auth.startsWith('IYZWSv2 ')) return false;
    const plain = Buffer.from(auth.slice(8), 'base64').toString('utf8');
    return plain === `apiKey:${SIM_API_KEY}&randomKey:${rnd}&signature:${hmac(`${rnd}${path}${body}`)}`;
  }

  function retrieveAnswer(token: string, c: Checkout): Response {
    const status = c.outcome === 'failure' ? 'FAILURE' : c.outcome === 'threeds' ? 'INIT_THREEDS' : 'SUCCESS';
    const fraud = c.outcome === 'review' ? '0' : '1';
    const paymentId = c.paymentId ?? '0';
    const currency = options.currency ?? 'TRY';
    const signature = hmac(
      [
        status,
        paymentId,
        currency,
        c.basketId,
        c.conversationId,
        sigText(c.amount),
        sigText(c.amount),
        token,
      ].join(':'),
    );
    let text = fill('cf-retrieve', {
      CONVERSATION: str(c.conversationId),
      PRICE: iyzicoText(c.amount),
      PAID_PRICE: iyzicoText(c.amount),
      PAYMENT_ID: str(paymentId),
      FRAUD: fraud,
      BASKET: str(c.basketId),
      CURRENCY: str(currency),
      TX: str(payments.get(paymentId)?.tx ?? '0'),
      TOKEN: str(token),
      CALLBACK: str(c.callbackUrl),
      STATUS: str(status),
      SIGNATURE: str(signature),
    });
    if (c.outcome === 'no_fraud_status') text = text.replace('"fraudStatus": 1,', '');
    return json(text);
  }

  function refundEntries(p: Payment): { cancels: string; refunds: string } {
    if (options.reportingLag) return { cancels: '[]', refunds: '[]' };
    const entry = (amount: number, i: number) =>
      `{"refundId": ${9000 + i}, "refundPrice": ${iyzicoText(amount)}, "refundStatus": 1, "currencyCode": "TRY"}`;
    return {
      cancels: p.cancelled ? `[${entry(p.amount, 0)}]` : '[]',
      refunds: `[${p.refunds.map((a, i) => entry(a, i + 1)).join(', ')}]`,
    };
  }

  function refunded(p: Payment): number {
    return (p.cancelled ? p.amount : 0) + p.refunds.reduce((s, a) => s + a, 0);
  }

  async function handle(url: string, init: RequestInit): Promise<Response> {
    const parsed = new URL(url);
    const path = parsed.pathname;
    const rawBody = typeof init.body === 'string' ? init.body : '';
    const body = rawBody === '' ? null : (JSON.parse(rawBody) as Record<string, unknown>);
    calls.push({ path, body });
    const override = options.intercept?.(path, body);
    if (override !== undefined) return override;
    if (!checkAuth(path, new Headers(init.headers), rawBody)) return failure('1001');

    if (path === '/payment/iyzipos/checkoutform/initialize/auth/ecom' && body !== null) {
      seq += 1;
      const token = `tok-${seq}-${String(body.conversationId)}`;
      const minor = Number(String(body.price).replace('.', ''));
      checkouts.set(token, {
        conversationId: String(body.conversationId),
        basketId: String(body.basketId),
        amount: minor,
        callbackUrl: String(body.callbackUrl),
        outcome: null,
        paymentId: null,
      });
      return json(
        fill('cf-initialize-success', {
          CONVERSATION: str(String(body.conversationId)),
          TOKEN: str(token),
          PAGE_URL: str(`https://${SIM_PAGE_HOST}?token=${token}&lang=tr`),
          SIGNATURE: str(hmac(`${String(body.conversationId)}:${token}`)),
        }),
      );
    }
    if (path === '/payment/iyzipos/checkoutform/auth/ecom/detail' && body !== null) {
      const token = String(body.token);
      const c = checkouts.get(token);
      if (c === undefined) return failure('5160');
      if (c.outcome === null) {
        // Nobody paid yet: no payment status (pending).
        return json(
          `{"status": "success", "locale": "en", "systemTime": 1, "token": ${str(token)}, "callbackUrl": ${str(c.callbackUrl)}}`,
        );
      }
      return retrieveAnswer(token, c);
    }
    if (path === '/v2/reporting/payment/details') {
      const p = payments.get(parsed.searchParams.get('paymentId') ?? '');
      if (p === undefined)
        return json('{"status": "success", "locale": "en", "systemTime": 1, "payments": []}');
      const { cancels, refunds } = refundEntries(p);
      const total = options.reportingLag ? 0 : refunded(p);
      return json(
        fill('reporting-payment-details', {
          CONVERSATION: str(''),
          PAYMENT_ID: str(p.paymentId),
          REFUND_STATUS: str(
            total === 0 ? 'NOT_REFUNDED' : total === p.amount ? 'TOTALLY_REFUNDED' : 'PARTIALLY_REFUNDED',
          ),
          PRICE: iyzicoText(p.amount),
          PAID_PRICE: iyzicoText(p.amount),
          PAYMENT_CONVERSATION: str(p.conversationId),
          BASKET: str(p.basketId),
          CANCELS: cancels,
          TX: str(p.tx),
          REFUNDS: refunds,
        }),
      );
    }
    if (path === '/payment/refund' && body !== null) {
      const p = [...payments.values()].find((x) => x.tx === body.paymentTransactionId);
      if (p === undefined) return failure('5086', String(body.conversationId));
      if (options.sameDay) return failure('10223', String(body.conversationId));
      const amount = Number(String(body.price).replace('.', ''));
      if (refunded(p) + amount > p.amount) return failure('5091', String(body.conversationId));
      p.refunds.push(amount);
      return json(
        fill('refund-success', {
          CONVERSATION: str(String(body.conversationId)),
          PAYMENT_ID: str(p.paymentId),
          TX: str(p.tx),
          REFUND_PRICE: iyzicoText(amount),
        }),
      );
    }
    if (path === '/payment/cancel' && body !== null) {
      const p = payments.get(String(body.paymentId));
      if (p === undefined) return failure('5086', String(body.conversationId));
      if (p.cancelled || p.refunds.length > 0) return failure('5092', String(body.conversationId));
      p.cancelled = true;
      return json(
        fill('cancel-success', {
          CONVERSATION: str(String(body.conversationId)),
          PAYMENT_ID: str(p.paymentId),
          REFUND_PRICE: iyzicoText(p.amount),
        }),
      );
    }
    return json('{"status": "failure", "errorCode": "404"}', 404);
  }

  return {
    calls,
    fetch: (input: string | URL | Request, init: RequestInit = {}) => handle(String(input), init),
    /** The buyer finishes the card page with this outcome. */
    pay(token: string, outcome: SimOutcome) {
      const c = checkouts.get(token);
      if (c === undefined) throw new Error('unknown token');
      c.outcome = outcome;
      if (outcome !== 'failure' && outcome !== 'threeds') {
        seq += 1;
        const paymentId = `2088${seq}`;
        c.paymentId = paymentId;
        payments.set(paymentId, {
          paymentId,
          conversationId: c.conversationId,
          basketId: c.basketId,
          amount: c.amount,
          tx: `2259${seq}`,
          refunds: [],
          cancelled: false,
        });
      }
    },
    payment: (paymentId: string) => payments.get(paymentId),
    /** A webhook as iyzico sends it for a hosted page, signed with the test secret unless `valid` is false. */
    webhook(
      fields: { token: string; paymentId: string; conversationId?: string; status?: string },
      valid = true,
    ) {
      const event = {
        paymentConversationId: fields.conversationId ?? 'conv',
        merchantId: 12345,
        token: fields.token,
        status: fields.status ?? 'SUCCESS',
        iyziReferenceCode: 'ref-1',
        iyziEventType: 'CHECKOUT_FORM_AUTH',
        iyziEventTime: 1734256000000,
        iyziPaymentId: Number.isNaN(Number(fields.paymentId)) ? fields.paymentId : Number(fields.paymentId),
      };
      const signed = `${SIM_SECRET}${event.iyziEventType}${String(event.iyziPaymentId)}${event.token}${event.paymentConversationId}${event.status}`;
      const signature = valid ? hmac(signed) : 'f'.repeat(64);
      return { rawBody: JSON.stringify(event), headers: new Headers({ 'X-IYZ-SIGNATURE-V3': signature }) };
    },
  };
}
