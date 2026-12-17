import 'server-only';

import { formatMinorFixed, MAX_MINOR } from '@/lib/money/parse';
import { iyzicoPageHostsFor } from '@/lib/payments/checkout-hosts';

import { decimalToMinor, parseIyzicoJson } from './iyzico-decimal';
import { deadlineFor, errorCode, iyzicoCall, SAME_DAY_CODE, type IyzicoConfig } from './iyzico-http';
import { MAX_PAYMENT_ID, readInitialize, readPayment, readRetrieve, readWebhook } from './iyzico-map';
import {
  PspError,
  type CheckoutRequest,
  type InitializeResult,
  type PspAdapter,
  type RefundRequest,
  type RefundResult,
  type RetrieveCheckoutResult,
  type RetrievePaymentResult,
  type WebhookEvent,
  type WebhookInput,
} from './types';

/**
 * Standard iyzico checkout (spec 0011-08b, D93): iyzico's hosted Checkout Form for one fee, into the platform's
 * own merchant account. `paymentGroup` `PRODUCT`, no sub-merchants, one basket item, one installment. Over plain
 * `fetch` (no SDK), every call signed with IYZWSv2 (`iyzico-http.ts`), every figure read as text
 * (`iyzico-decimal.ts`), every answer mapped in `iyzico-map.ts`.
 *
 * iyzico has no idempotency key. Our outbox key stands in: `conversationId` is our attempt id (checkout) or fee
 * refund id (refund), and a refund always reads the payment's refunds first (AC-7). Facts are from iyzico's docs,
 * read 2026-12-15; each one marked "confirm in sandbox" closes with S1 (B3).
 *
 * Without the `IYZICO_*` keys `createRefusingIyzicoAdapter` answers every call `psp_not_configured` (08 AC-4).
 */

const PATHS = {
  initialize: '/payment/iyzipos/checkoutform/initialize/auth/ecom',
  retrieve: '/payment/iyzipos/checkoutform/auth/ecom/detail',
  reporting: '/v2/reporting/payment/details',
  refund: '/payment/refund',
  cancel: '/payment/cancel',
} as const;

/**
 * O-1 (D239): iyzico requires a Turkish ID number; we do not collect it. This placeholder is used for every payer,
 * with iyzico's written acceptance obtained in the merchant application (`docs/launch-setup.md`).
 */
export const PLACEHOLDER_IDENTITY_NUMBER = '11111111111';
/** O-2 (D239): the email sent when the payer's profile has none (the company address). */
export const FALLBACK_BUYER_EMAIL = 'info@aldebyanigroup.com';
/** X-17: sent when the profile has no name. */
const FALLBACK_NAME = { name: 'Aldebyani', surname: 'Kullanıcı' };

const ITEM_NAME = {
  commission: 'Aldebyani komisyon',
  provider_fee: 'Aldebyani hizmet veren ücreti',
} as const;

/** The webhook signature header (AC-8). Headers are case insensitive. */
export const IYZICO_SIGNATURE_HEADER = 'x-iyz-signature-v3';

const refuse = async (): Promise<never> => {
  throw new PspError('psp_not_configured');
};

/** 08 AC-4: the slot before S1. Every call refuses. */
export function createRefusingIyzicoAdapter(): PspAdapter {
  return {
    name: 'iyzico',
    homeRegion: 'TR',
    checkoutHosts: [],
    initializeCheckout: refuse,
    retrieveCheckout: refuse,
    retrievePayment: refuse,
    refundPayment: refuse,
    verifyWebhook: refuse,
  };
}

/** X-17: a full name split at its last space; one word repeats as the surname. */
export function buyerName(fullName: string | null): { name: string; surname: string } {
  const clean = (fullName ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (clean === '') return FALLBACK_NAME;
  const cut = clean.lastIndexOf(' ');
  return cut <= 0
    ? { name: clean, surname: clean }
    : { name: clean.slice(0, cut), surname: clean.slice(cut + 1) };
}

/** AC-4, AC-13, O-1, O-2, X-16: the Checkout Form initialize body. Never the street line, never a real ID number. */
export function initializeBody(request: CheckoutRequest): Record<string, unknown> {
  const price = formatMinorFixed(request.amount);
  const { name, surname } = buyerName(request.buyer.fullName);
  const address = `${request.buyer.city}, Türkiye`;
  // AC-13: the full name as given (a one word name stays one word); the pair only when there is none.
  const given = (request.buyer.fullName ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const contactName = given === '' ? `${name} ${surname}` : given;
  const buyer: Record<string, unknown> = {
    id: request.buyer.id,
    name,
    surname,
    identityNumber: PLACEHOLDER_IDENTITY_NUMBER,
    email: request.buyer.email ?? FALLBACK_BUYER_EMAIL,
    gsmNumber: request.buyer.phone ?? undefined,
    registrationAddress: address,
    city: request.buyer.city,
    country: 'Turkey',
  };
  // The docs list the IP as optional (08 AC-4 (l)): sent only when the attempt has one.
  if (request.buyer.ip !== null) buyer.ip = request.buyer.ip;
  return {
    locale: request.locale === 'tr' ? 'tr' : 'en',
    conversationId: request.attemptId,
    price,
    paidPrice: price,
    currency: 'TRY',
    basketId: request.feeId,
    paymentGroup: 'PRODUCT',
    callbackUrl: request.callbackUrl,
    enabledInstallments: [1],
    buyer,
    billingAddress: { contactName, city: request.buyer.city, country: 'Turkey', address },
    basketItems: [
      {
        id: request.feeId,
        name: ITEM_NAME[request.feeKind],
        category1: 'Hizmet',
        itemType: 'VIRTUAL',
        price,
      },
    ],
  };
}

function header(headers: Headers, name: string): string | null {
  const value = headers.get(name);
  return value === null ? null : value.trim();
}

export function createIyzicoAdapter(config: IyzicoConfig): PspAdapter {
  async function initializeCheckout(request: CheckoutRequest): Promise<InitializeResult> {
    // X-16: iyzico has no SAR; KSA stays off.
    if (request.currency !== 'TRY') throw new PspError('psp_not_configured');
    if (!Number.isSafeInteger(request.amount) || request.amount <= 0 || request.amount > MAX_MINOR) {
      throw new PspError('psp_bad_response');
    }
    if (request.buyer.phone === null) throw new PspError('psp_bad_response');
    const answer = await iyzicoCall(config, deadlineFor(config), {
      method: 'POST',
      path: PATHS.initialize,
      body: initializeBody(request),
    });
    return readInitialize(answer, config.secretKey, request.attemptId);
  }

  async function retrieveCheckout(token: string): Promise<RetrieveCheckoutResult> {
    if (token.length < 1 || token.length > 500) return { status: 'expired', raw: {} };
    const answer = await iyzicoCall(config, deadlineFor(config), {
      method: 'POST',
      path: PATHS.retrieve,
      body: { locale: 'en', token },
    });
    return readRetrieve(answer, token, config.secretKey);
  }

  async function paymentFacts(pspPaymentId: string, deadline: number) {
    if (!/^[0-9A-Za-z._:-]+$/.test(pspPaymentId) || pspPaymentId.length > MAX_PAYMENT_ID) {
      throw new PspError('psp_bad_response');
    }
    const answer = await iyzicoCall(config, deadline, {
      method: 'GET',
      path: PATHS.reporting,
      query: { paymentId: pspPaymentId },
    });
    return readPayment(answer, pspPaymentId);
  }

  async function retrievePayment(pspPaymentId: string): Promise<RetrievePaymentResult> {
    const { transactionIds: _ids, ...result } = await paymentFacts(pspPaymentId, deadlineFor(config));
    return result;
  }

  /**
   * AC-7, X-1, X-3, X-9, X-10: refund once. Read the payment's refunds first on every try (never blind); an equal
   * refund already there is returned with no call; another amount is `reconcile_mismatch`. Then refund by the
   * payment's one item transaction; a same day refusal cancels instead. The id is `iyzico:refund:<paymentId>` on
   * every path (D-3), so a replay presents the id 07 stored.
   */
  async function refundPayment(request: RefundRequest): Promise<RefundResult> {
    if (request.currency !== 'TRY') throw new PspError('psp_not_configured');
    if (!Number.isSafeInteger(request.amount) || request.amount <= 0) throw new PspError('psp_bad_response');
    const deadline = deadlineFor(config);
    const pspRefundId = `iyzico:refund:${request.pspPaymentId}`;
    const facts = await paymentFacts(request.pspPaymentId, deadline);
    if (facts.refundedAmount === request.amount) return { pspRefundId, existing: true };
    // Only a full refund (security review 2026-12-15): two tries under reporting lag must not each post a part.
    if (facts.refundedAmount > 0 || request.amount !== facts.amount) throw new PspError('reconcile_mismatch');
    if (facts.status !== 'paid') throw new PspError('psp_error');
    if (facts.transactionIds.length !== 1) throw new PspError('psp_bad_response');

    const refunded = await iyzicoCall(config, deadline, {
      method: 'POST',
      path: PATHS.refund,
      body: {
        locale: 'en',
        conversationId: request.reference,
        paymentTransactionId: facts.transactionIds[0],
        price: formatMinorFixed(request.amount),
        currency: 'TRY',
      },
    });
    if (refunded.status === 'success') {
      // X-9: the refund counts only when iyzico echoes the amount we asked for.
      if (decimalToMinor(refunded.price) !== request.amount) throw new PspError('psp_bad_response');
      return { pspRefundId, existing: false };
    }
    if (errorCode(refunded) !== SAME_DAY_CODE || request.amount !== facts.amount) {
      // X-3: refused (an over refund included); the next try reads the payment again. D249: its own code, so a
      // refund that ends here is told apart from one whose outcome is unknown.
      throw new PspError('psp_refused');
    }
    const cancelled = await iyzicoCall(config, deadline, {
      method: 'POST',
      path: PATHS.cancel,
      body: { locale: 'en', conversationId: request.reference, paymentId: request.pspPaymentId },
    });
    // X-10: a refused cancel (already cancelled included) is found by the next try's read.
    if (cancelled.status !== 'success') throw new PspError('psp_error');
    if (decimalToMinor(cancelled.price) !== request.amount) throw new PspError('psp_bad_response');
    return { pspRefundId, existing: false };
  }

  async function verifyWebhook(input: WebhookInput): Promise<WebhookEvent> {
    let body: unknown;
    try {
      body = parseIyzicoJson(input.rawBody);
    } catch {
      throw new PspError('webhook_invalid');
    }
    return readWebhook(body, header(input.headers, IYZICO_SIGNATURE_HEADER), config.secretKey);
  }

  return {
    name: 'iyzico',
    homeRegion: 'TR',
    checkoutHosts: iyzicoPageHostsFor(config.baseUrl),
    initializeCheckout,
    retrieveCheckout,
    retrievePayment,
    refundPayment,
    verifyWebhook,
  };
}
