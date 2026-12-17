/**
 * Spec 0011-10 AC-9 (R14, R15 S10-10): which fee Try again pays. The attempt names its fee; a provider fee pays the
 * pick it belongs to, anything else is the request's commission. Without an accepted agreement version nothing is
 * paid. Pure, so the routing is unit tested (`tests/retry-target.test.ts`).
 */
export type RetryTarget =
  | { kind: 'provider_fee'; applicationId: string; agreementVersion: string }
  | { kind: 'commission'; requestId: string; agreementVersion: string }
  | { kind: 'refused'; error: 'agreement_required' };

export function retryTarget(
  status: { fee_kind: string | null; application_id: string | null; request_id: string },
  agreementVersion: string | null,
): RetryTarget {
  if (agreementVersion === null) return { kind: 'refused', error: 'agreement_required' };
  if (status.fee_kind === 'provider_fee' && status.application_id) {
    return { kind: 'provider_fee', applicationId: status.application_id, agreementVersion };
  }
  return { kind: 'commission', requestId: status.request_id, agreementVersion };
}
