import { z } from 'zod';

import { RequestAddressInput } from '@/lib/address/parts';

import { CANCEL_REASONS } from './constants';

/**
 * The inputs of the three request actions (spec 0008, API surface). Shapes only: the database is the
 * check (D106, D125). The two expected figures are what the form showed; `create_request` compares them
 * and never stores them (rule 1, D140).
 */

const Uuid = z.string().uuid();

/** One answer as the form sends it: a number, a string, a boolean, a list of option values, or none. */
const Answer = z.union([
  z.number().finite(),
  z.string().max(4000),
  z.boolean(),
  z.array(z.string().max(40)).max(30),
  z.null(),
]);

export const Answers = z
  .record(z.string().max(40), Answer)
  .refine((answers) => Object.keys(answers).length <= 100, { message: 'too_many_answers' });

export const QuoteRequestInput = z.strictObject({
  serviceId: Uuid,
  zoneId: Uuid,
  addonIds: z.array(Uuid).max(50),
  answers: Answers,
});
export type QuoteRequestInput = z.infer<typeof QuoteRequestInput>;

export const CreateRequestInput = QuoteRequestInput.extend({
  clientKey: Uuid,
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startHour: z.number().int().min(0).max(23),
  // Spec 0011-20b AC-3: the parts and the optional pin; Postgres checks each and composes the line.
  address: RequestAddressInput,
  notes: z.string().max(2000).nullable(),
  expectedPrice: z.number().int().positive(),
  expectedCommission: z.number().int().nonnegative(),
});
export type CreateRequestInput = z.infer<typeof CreateRequestInput>;

export { CANCEL_REASONS, type CancelReason } from './constants';

export const CancelRequestInput = z.strictObject({
  requestId: Uuid,
  reason: z.enum(CANCEL_REASONS).nullable(),
});

/** The version of the service agreement a payer ticked (spec 0011-20 AC-2 to AC-4); Postgres checks it. */
export const AgreementVersion = z.string().regex(/^[a-z0-9._-]{1,40}$/);

/** Spec 0010 AC-7: two ids; spec 0011-20 AC-4: and the agreement version, read only by a carried re-pick. */
export const ChooseProviderInput = z
  .object({
    requestId: Uuid,
    applicationId: Uuid,
    agreementVersion: AgreementVersion.nullable(),
  })
  .strict();

/**
 * Spec 0011-09 AC-9: Pay takes the request id (the locale and the IP are read on the server); spec 0011-20 AC-2: and
 * the agreement version the customer ticked.
 */
export const PayCommissionInput = z.object({ requestId: Uuid, agreementVersion: AgreementVersion }).strict();

/** Spec 0011-09 AC-9: the pay and return pages ask about one attempt. */
export const CheckoutStatusInput = z.object({ attemptId: Uuid }).strict();

export const REQUEST_TABS = ['all', 'active', 'closed'] as const;
export type RequestTab = (typeof REQUEST_TABS)[number];

/** `?tab=`, falling back to All (AC-13). */
export function parseTab(value: unknown): RequestTab {
  return typeof value === 'string' && (REQUEST_TABS as readonly string[]).includes(value)
    ? (value as RequestTab)
    : 'all';
}

/** Rate the provider (spec 0011-17 AC-1): the request and four whole scores from 1 to 5; Postgres checks again. */
const Score = z.number().int().min(1).max(5);
export const RateProviderInput = z
  .object({ requestId: Uuid, punctuality: Score, quality: Score, professionalism: Score, value: Score })
  .strict();
export type RateProviderInput = z.infer<typeof RateProviderInput>;
