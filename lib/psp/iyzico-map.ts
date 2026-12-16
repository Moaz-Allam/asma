import 'server-only';

import { createHash } from 'node:crypto';

import { decimalToMinor, signatureText, sumToMinorHalfUp } from './iyzico-decimal';
import { errorCode, hmacHex, sameHex, TOKEN_DEAD_CODES, type IyzicoAnswer } from './iyzico-http';
import {
  PspError,
  type RetrieveCheckoutResult,
  type RetrievePaymentResult,
  type WebhookEvent,
} from './types';

/**
 * Reading iyzico's answers (spec 0011-08b AC-5, AC-6, AC-8, AC-10). Pure functions over parsed answers (numbers
 * kept as text), so every response shape is tested on recorded fixtures. A field we need that is missing or does
 * not read is `psp_bad_response`, never a guess. Each "confirm in sandbox" mark is a B3 fact read from the docs.
 */

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const bad = (): never => {
  throw new PspError('psp_bad_response');
};

/** X-5: a payment id fits `iyzico:refund:<id>` in 200 characters. */
export const MAX_PAYMENT_ID = 150;

/** A short id or code as text (numbers arrive as their source text, X-14). */
function idText(value: unknown, max = MAX_PAYMENT_ID): string | null {
  return typeof value === 'string' && /^[0-9A-Za-z._:-]+$/.test(value) && value.length <= max ? value : null;
}

const RAW_KEYS = [
  'status',
  'errorCode',
  'errorGroup',
  'paymentStatus',
  'paymentId',
  'fraudStatus',
  'price',
  'paidPrice',
  'currency',
  'basketId',
  'conversationId',
  'iyziCommissionRateAmount',
  'iyziCommissionFee',
  'paymentRefundStatus',
  'iyziEventType',
  'iyziPaymentId',
] as const;
const ITEM_KEYS = ['paymentTransactionId', 'transactionStatus', 'price', 'paidPrice'] as const;
const REFUND_KEYS = ['refundId', 'refundPrice', 'refundStatus', 'currencyCode', 'createdDate'] as const;

function pick(source: Json, keys: readonly string[]): Json {
  const out: Json = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' || typeof value === 'boolean') out[key] = value;
  }
  return out;
}

function pickList(value: unknown, keys: readonly string[], nested?: (item: Json, out: Json) => void): Json[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObject).map((item) => {
    const out = pick(item, keys);
    nested?.(item, out);
    return out;
  });
}

/**
 * AC-10: what we keep of an answer. Never a card, buyer, token, page URL or message field; the SQL strip of 08
 * R-6 stays behind this.
 */
export function rawOf(answer: Json): Json {
  const out = pick(answer, RAW_KEYS);
  if (Array.isArray(answer.itemTransactions)) {
    out.itemTransactions = pickList(answer.itemTransactions, ITEM_KEYS, (item, o) => {
      if (Array.isArray(item.refunds)) o.refunds = pickList(item.refunds, REFUND_KEYS);
    });
  }
  if (Array.isArray(answer.cancels)) out.cancels = pickList(answer.cancels, REFUND_KEYS);
  if (Array.isArray(answer.payments)) {
    out.payments = answer.payments.filter(isObject).map((payment) => rawOf(payment));
  }
  return out;
}

/** X-2: a failure answer means a dead token only for a code the sandbox named. */
function isDeadToken(answer: IyzicoAnswer): boolean {
  const code = errorCode(answer);
  return code !== null && TOKEN_DEAD_CODES.has(code);
}

/**
 * The cut, D-2: `iyziCommissionRateAmount + iyziCommissionFee`, rounded once half up; null when iyzico does not
 * give it (07 books 0 and alerts); `psp_bad_response` when a part is there and does not read.
 */
function cutOf(answer: Json): number | null {
  const parts = [answer.iyziCommissionRateAmount, answer.iyziCommissionFee];
  if (parts.every((p) => p === undefined || p === null)) return null;
  return sumToMinorHalfUp(parts.map((p) => (p === undefined || p === null ? '0' : p))) ?? bad();
}

/**
 * AC-4, X-7, X-8: the initialize answer. Its signature over `conversationId:token` is required, and the echoed
 * conversation id must be the attempt's.
 */
export function readInitialize(
  answer: IyzicoAnswer,
  secretKey: string,
  conversationId: string,
): { token: string; paymentPageUrl: string } {
  if (answer.status !== 'success') throw new PspError('psp_error');
  const token = answer.token;
  const url = answer.paymentPageUrl;
  if (typeof token !== 'string' || token.length < 1 || token.length > 500) return bad();
  if (typeof url !== 'string' || url.length < 1 || url.length > 2000) return bad();
  if (answer.conversationId !== conversationId) return bad();
  if (!sameHex(hmacHex(secretKey, `${conversationId}:${token}`), answer.signature)) return bad();
  return { token, paymentPageUrl: url };
}

/** AC-5: the retrieve signature, over the eight fields iyzico names, the two figures as signature text. */
export function retrieveSignature(answer: Json, token: string, secretKey: string): string | null {
  const paidPrice = signatureText(answer.paidPrice);
  const price = signatureText(answer.price);
  if (paidPrice === null || price === null) return null;
  const fields = [
    answer.paymentStatus,
    answer.paymentId,
    answer.currency,
    answer.basketId,
    answer.conversationId,
    paidPrice,
    price,
    token,
  ].map((f) => (typeof f === 'string' ? f : ''));
  return hmacHex(secretKey, fields.join(':'));
}

/** AC-5: a checkout form retrieve answer as the contract's result. */
export function readRetrieve(answer: IyzicoAnswer, token: string, secretKey: string): RetrieveCheckoutResult {
  const raw = rawOf(answer);
  if (answer.status === 'failure') {
    // X-2: only a code the sandbox named is a dead token (the relay abandons only on a final check, 08 R-2);
    // anything else is tried again, never read as "nothing was paid".
    if (isDeadToken(answer)) return { status: 'expired', raw };
    throw new PspError('psp_error');
  }
  const paymentStatus = typeof answer.paymentStatus === 'string' ? answer.paymentStatus.toUpperCase() : null;
  if (paymentStatus === null || paymentStatus === 'INIT_THREEDS' || paymentStatus === 'CALLBACK_THREEDS') {
    return { status: 'pending', raw };
  }
  if (paymentStatus === 'FAILURE') return { status: 'failed', raw };
  if (paymentStatus !== 'SUCCESS') return bad();
  const fraud = answer.fraudStatus;
  // X-6: under review, or no fraud verdict at all, is not paid yet.
  if (fraud === undefined || fraud === null || fraud === '0') return { status: 'pending', raw };
  if (fraud === '-1') return { status: 'failed', raw };
  if (fraud !== '1') return bad();

  // X-7: the answer must be about the token we asked for, and name its conversation.
  if (answer.token !== token || typeof answer.conversationId !== 'string') return bad();
  // Paid only on a signed answer (AC-5): a missing or wrong signature applies nothing.
  const expected = retrieveSignature(answer, token, secretKey);
  if (expected === null || !sameHex(expected, answer.signature)) return bad();
  const pspPaymentId = idText(answer.paymentId) ?? bad();
  const amount = decimalToMinor(answer.paidPrice) ?? bad();
  if (decimalToMinor(answer.price) === null) return bad();
  if (answer.currency !== 'TRY') return bad();
  return {
    status: 'paid',
    pspPaymentId,
    amount,
    currency: 'TRY',
    pspFee: cutOf(answer),
    conversationId: answer.conversationId,
    basketId: typeof answer.basketId === 'string' ? answer.basketId : null,
    raw,
  };
}

/** Refund entries iyzico counts as done. Confirm in sandbox (B3, spec AC-6): the status values. */
const DONE_REFUND = new Set(['1', 'SUCCESS']);

function refundedOf(payment: Json): number {
  const entries: unknown[] = [];
  if (Array.isArray(payment.cancels)) entries.push(...payment.cancels);
  if (Array.isArray(payment.itemTransactions)) {
    for (const item of payment.itemTransactions) {
      if (isObject(item) && Array.isArray(item.refunds)) entries.push(...item.refunds);
    }
  }
  let total = 0;
  for (const entry of entries) {
    if (!isObject(entry)) return bad();
    const status = typeof entry.refundStatus === 'string' ? entry.refundStatus.toUpperCase() : '';
    // Only an entry iyzico marks done counts: counting a failed one could book money that never went back.
    if (!DONE_REFUND.has(status)) continue;
    total += decimalToMinor(entry.refundPrice) ?? bad();
  }
  return total;
}

/** What the refund needs besides the contract's result. */
export type PaymentFacts = RetrievePaymentResult & { transactionIds: string[] };

/**
 * AC-6, X-3, X-4: one payment from the reporting service. A refusal or a payment not listed yet is `psp_error`
 * (the service may lag: try again), never a guess.
 */
export function readPayment(answer: IyzicoAnswer, pspPaymentId: string): PaymentFacts {
  if (answer.status !== 'success') throw new PspError('psp_error');
  const payments = Array.isArray(answer.payments) ? answer.payments.filter(isObject) : [];
  const matches = payments.filter((p) => p.paymentId === pspPaymentId);
  if (matches.length === 0) throw new PspError('psp_error');
  if (matches.length !== 1) return bad();
  const payment = matches[0] as Json;
  const amount = decimalToMinor(payment.paidPrice) ?? bad();
  if (payment.currency !== 'TRY') return bad();
  const refundedAmount = refundedOf(payment);
  const refundStatus = payment.paymentRefundStatus;
  let status: RetrievePaymentResult['status'] = 'failed';
  if (refundedAmount > amount) return bad();
  if (refundedAmount === amount && amount > 0) {
    // X-4: a full refund, or a same day cancel (which may leave the refund status unchanged).
    status = 'refunded';
  } else if (refundedAmount > 0) {
    status = 'partially_refunded';
  } else if (payment.paymentStatus === '1') {
    // A refund status that claims money went back while no done entry shows it does not read.
    // The entries may lag the status (X-3): try again rather than guess.
    // A missing or null status makes no claim (review 2026-12-15).
    if (refundStatus != null && refundStatus !== 'NOT_REFUNDED') throw new PspError('psp_error');
    status = 'paid';
  }
  const transactionIds = Array.isArray(payment.itemTransactions)
    ? payment.itemTransactions
        .filter(isObject)
        .map((t) => idText(t.paymentTransactionId))
        .filter((id): id is string => id !== null)
    : [];
  return {
    status,
    amount,
    currency: 'TRY',
    pspFee: cutOf(payment),
    refundedAmount,
    raw: rawOf(answer),
    transactionIds,
  };
}

/** The webhook fields iyzico signs, in its order (AC-8). */
const WEBHOOK_FIELDS = [
  'iyziEventType',
  'iyziPaymentId',
  'token',
  'paymentConversationId',
  'status',
] as const;
const WEBHOOK_KEEP = [
  'iyziEventType',
  'iyziPaymentId',
  'paymentConversationId',
  'status',
  'iyziReferenceCode',
  'iyziEventTime',
] as const;

/**
 * AC-8: `X-IYZ-SIGNATURE-V3` = hex(HMAC-SHA256(secretKey, secretKey + iyziEventType + iyziPaymentId + token +
 * paymentConversationId + status)). The event key is the SHA-256 of the signed fields (D-4), so iyzico's retries,
 * which carry a new event time, dedupe, and the token never appears in clear.
 */
export function readWebhook(body: unknown, signature: string | null, secretKey: string): WebhookEvent {
  if (!isObject(body) || signature === null) throw new PspError('webhook_invalid');
  const values: string[] = [];
  for (const field of WEBHOOK_FIELDS) {
    const value = body[field];
    if (value !== undefined && value !== null && typeof value !== 'string')
      throw new PspError('webhook_invalid');
    values.push(typeof value === 'string' ? value : '');
  }
  if (!sameHex(hmacHex(secretKey, `${secretKey}${values.join('')}`), signature)) {
    throw new PspError('webhook_invalid');
  }
  const [, paymentId = '', token = ''] = values;
  const payload: Json = {};
  for (const key of WEBHOOK_KEEP) {
    if (typeof body[key] === 'string') payload[key] = body[key];
  }
  return {
    eventKey: `iyzico:${createHash('sha256').update(values.join('|'), 'utf8').digest('hex')}`,
    token: token.length > 0 && token.length <= 500 ? token : null,
    pspPaymentId: idText(paymentId),
    payload,
  };
}
