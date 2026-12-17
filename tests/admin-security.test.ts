import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Spec 0011-21 AC-1 (D240): the admin's second step. The three actions are the only admin actions open before it;
 * they refuse a non admin, a key they never read, an enrolment once an app is verified, and a code before any app.
 * The MFA door unenrols left over unverified factors before enrolling, verifies only a verified app factor, and turns
 * a wrong code into `invalid_code` while any other Auth fault throws.
 */

const m = vi.hoisted(() => ({
  user: { current: null as null | { id: string; role: string; secondStep: string } },
  listFactors: vi.fn(),
  enroll: vi.fn(),
  unenroll: vi.fn(),
  challengeAndVerify: vi.fn(),
  alert: vi.fn(),
}));

vi.mock('@/lib/db/server', () => ({
  createSupabaseServer: async () => ({
    // R29: every try is allowed (mfa_attempt), and the clear answers nothing.
    rpc: async () => ({ data: true, error: null }),
    auth: {
      mfa: {
        listFactors: m.listFactors,
        enroll: m.enroll,
        unenroll: m.unenroll,
        challengeAndVerify: m.challengeAndVerify,
      },
    },
  }),
}));
vi.mock('@/lib/observability/server', () => ({ reportServerError: vi.fn() }));
vi.mock('@/lib/observability/alert', () => ({ raiseAlert: m.alert }));
vi.mock('@/lib/auth/session', async (original) => {
  const actual = await original<typeof import('@/lib/auth/session')>();
  return {
    ...actual,
    requireAdminFirstStep: async () => {
      if (!m.user.current) throw new actual.AuthRefusal('unauthorized');
      if (m.user.current.role !== 'admin') throw new actual.AuthRefusal('forbidden');
      return m.user.current;
    },
  };
});

import {
  confirmEnrolmentAction,
  startEnrolmentAction,
  verifySecondStepAction,
} from '@/actions/admin-security';
import { confirmEnrolment, myAppFactor, startEnrolment, verifySecondStep } from '@/lib/auth/mfa';

const FACTOR = '00000000-0000-4000-8000-0000000000f1';
const OLD = '00000000-0000-4000-8000-0000000000f2';
const factor = (id: string, status: 'verified' | 'unverified') => ({
  id,
  factor_type: 'totp',
  status,
  friendly_name: 'Aldebyani admin',
  created_at: '2026-12-16T10:00:00Z',
});
const factors = (...all: ReturnType<typeof factor>[]) => ({
  data: { all, totp: all, phone: [] },
  error: null,
});

function admin(secondStep: 'enrol' | 'verify' | 'done') {
  m.user.current = { id: '00000000-0000-4000-8000-0000000000a1', role: 'admin', secondStep };
}

beforeEach(() => {
  m.user.current = null;
  for (const fn of [m.listFactors, m.enroll, m.unenroll, m.challengeAndVerify, m.alert]) fn.mockReset();
  m.unenroll.mockResolvedValue({ data: {}, error: null });
  m.challengeAndVerify.mockResolvedValue({ data: {}, error: null });
});

describe('the second step actions', () => {
  it('refuse a signed out caller and a non admin, before reading the input', async () => {
    expect(await verifySecondStepAction({ code: '123456' })).toEqual({
      success: false,
      error: 'unauthorized',
    });
    m.user.current = { id: 'x', role: 'customer', secondStep: 'not_needed' };
    expect(await startEnrolmentAction({})).toEqual({ success: false, error: 'forbidden' });
    expect(m.listFactors).not.toHaveBeenCalled();
  });

  it('refuse a key they never read, and a code that is not six digits', async () => {
    admin('verify');
    expect(await verifySecondStepAction({ code: '123456', factorId: FACTOR })).toEqual({
      success: false,
      error: 'validation_failed',
    });
    expect(await verifySecondStepAction({ code: '12345' })).toEqual({
      success: false,
      error: 'validation_failed',
    });
    expect(await startEnrolmentAction({ friendlyName: 'x' })).toEqual({
      success: false,
      error: 'validation_failed',
    });
  });

  it('enrol only an admin with no verified app', async () => {
    admin('verify');
    expect(await startEnrolmentAction({})).toEqual({ success: false, error: 'already_enrolled' });
    expect(await confirmEnrolmentAction({ factorId: FACTOR, code: '123456' })).toEqual({
      success: false,
      error: 'already_enrolled',
    });
    expect(m.enroll).not.toHaveBeenCalled();
  });

  it('ask for a code only once an app is enrolled', async () => {
    admin('enrol');
    expect(await verifySecondStepAction({ code: '123456' })).toEqual({ success: false, error: 'no_factor' });
    expect(m.challengeAndVerify).not.toHaveBeenCalled();
  });

  it('pass the step with the right code, and map a wrong one', async () => {
    admin('verify');
    m.listFactors.mockResolvedValue(factors(factor(FACTOR, 'verified')));
    expect(await verifySecondStepAction({ code: '123456' })).toEqual({ success: true, data: { done: true } });
    expect(m.challengeAndVerify).toHaveBeenCalledWith({ factorId: FACTOR, code: '123456' });
    m.challengeAndVerify.mockResolvedValue({
      data: null,
      error: { code: 'mfa_verification_failed', status: 422 },
    });
    expect(await verifySecondStepAction({ code: '654321' })).toEqual({
      success: false,
      error: 'invalid_code',
    });
  });

  it('alert the owner on every enrolment, and only on a verified one', async () => {
    admin('enrol');
    m.listFactors.mockResolvedValue(factors(factor(FACTOR, 'unverified')));
    m.challengeAndVerify.mockResolvedValueOnce({ data: null, error: { code: 'mfa_verification_failed' } });
    expect(await confirmEnrolmentAction({ factorId: FACTOR, code: '000000' })).toEqual({
      success: false,
      error: 'invalid_code',
    });
    expect(m.alert).not.toHaveBeenCalled();
    expect(await confirmEnrolmentAction({ factorId: FACTOR, code: '123456' })).toEqual({
      success: true,
      data: { done: true },
    });
    expect(m.alert).toHaveBeenCalledWith('admin_factor_enrolled', { recordId: m.user.current?.id });
  });

  it('treat a 422 that is not a code refusal as a fault (review R-5)', async () => {
    admin('verify');
    m.listFactors.mockResolvedValue(factors(factor(FACTOR, 'verified')));
    m.challengeAndVerify.mockResolvedValue({ data: null, error: { code: 'validation_failed', status: 422 } });
    expect(await verifySecondStepAction({ code: '123456' })).toEqual({
      success: false,
      error: 'action_failed',
    });
  });

  it('report an Auth fault as action_failed, never as a wrong code', async () => {
    admin('verify');
    m.listFactors.mockResolvedValue(factors(factor(FACTOR, 'verified')));
    m.challengeAndVerify.mockResolvedValue({
      data: null,
      error: { code: 'unexpected_failure', status: 500 },
    });
    expect(await verifySecondStepAction({ code: '123456' })).toEqual({
      success: false,
      error: 'action_failed',
    });
  });
});

describe('the MFA door (lib/auth/mfa)', () => {
  it('drops left over unverified app factors, then enrols one and returns a data URL QR', async () => {
    m.listFactors.mockResolvedValue(factors(factor(OLD, 'unverified')));
    m.enroll.mockResolvedValue({
      data: { id: FACTOR, totp: { qr_code: '<svg/>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://x' } },
      error: null,
    });
    expect(await startEnrolment()).toEqual({
      factorId: FACTOR,
      qrCode: 'data:image/svg+xml;utf-8,<svg/>',
      secret: 'JBSWY3DPEHPK3PXP',
    });
    expect(m.unenroll).toHaveBeenCalledWith({ factorId: OLD });
    expect(m.enroll).toHaveBeenCalledWith(expect.objectContaining({ factorType: 'totp' }));
  });

  it('confirms only a factor of this user, and verifies only a verified one', async () => {
    m.listFactors.mockResolvedValue(factors(factor(OLD, 'unverified')));
    expect(await confirmEnrolment(FACTOR, '123456')).toBe('no_factor');
    expect(await verifySecondStep('123456')).toBe('no_factor');
    expect(m.challengeAndVerify).not.toHaveBeenCalled();
    expect(await confirmEnrolment(OLD, '123456')).toBe('ok');
    expect(m.challengeAndVerify).toHaveBeenCalledWith({ factorId: OLD, code: '123456' });
  });

  it('names the verified app for the security page', async () => {
    m.listFactors.mockResolvedValue(factors(factor(OLD, 'unverified')));
    expect(await myAppFactor()).toBeNull();
    m.listFactors.mockResolvedValue(factors(factor(FACTOR, 'verified')));
    expect(await myAppFactor()).toEqual({ name: 'Aldebyani admin', createdAt: '2026-12-16T10:00:00Z' });
  });

  it('throws when Auth cannot list the factors', async () => {
    m.listFactors.mockResolvedValue({ data: null, error: new Error('down') });
    await expect(verifySecondStep('123456')).rejects.toThrow('down');
  });
});

describe('only the second step actions run before the second step', () => {
  it('names admin_first_step in actions/admin-security.ts alone, three times', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const uses = readdirSync('actions')
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) =>
        [...readFileSync(`actions/${file}`, 'utf8').matchAll(/'admin_first_step'/g)].map(() => file),
      );
    expect(uses).toEqual(['admin-security.ts', 'admin-security.ts', 'admin-security.ts']);
  });
});
