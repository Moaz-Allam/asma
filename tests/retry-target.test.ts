import { describe, expect, it } from 'vitest';

import { retryTarget } from '@/components/features/payments/retry-target';

/** R15 S10-10 (spec 0011-10 AC-9, R14): Try again pays the fee the failed attempt was for, never the other one. */
describe('retryTarget', () => {
  const base = { request_id: 'req-1', application_id: 'app-1' };

  it('a provider fee attempt pays that pick', () => {
    expect(retryTarget({ ...base, fee_kind: 'provider_fee' }, 'v2')).toEqual({
      kind: 'provider_fee',
      applicationId: 'app-1',
      agreementVersion: 'v2',
    });
  });

  it('a commission attempt pays the request, even when the status names an application', () => {
    expect(retryTarget({ ...base, fee_kind: 'commission' }, 'v2')).toEqual({
      kind: 'commission',
      requestId: 'req-1',
      agreementVersion: 'v2',
    });
  });

  it('a provider fee with no application takes the commission call, which refuses anyone but the customer', () => {
    expect(retryTarget({ ...base, application_id: null, fee_kind: 'provider_fee' }, 'v2').kind).toBe(
      'commission',
    );
  });

  it('without an accepted agreement nothing is paid', () => {
    expect(retryTarget({ ...base, fee_kind: 'provider_fee' }, null)).toEqual({
      kind: 'refused',
      error: 'agreement_required',
    });
  });
});
