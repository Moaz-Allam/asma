import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Db } from '@/lib/db/types';

/**
 * R29 (D248): the wrong code lock on the admin's second step and on an admin's password change, and the retention
 * task's removal of app factors on accounts that are not admins.
 */

const mocks = vi.hoisted(() => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  rpc: vi.fn(),
  challengeAndVerify: vi.fn(),
  listFactors: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/observability/log', () => ({ log: mocks.log }));
const fakeClient = () => ({
  rpc: mocks.rpc,
  auth: { mfa: { challengeAndVerify: mocks.challengeAndVerify, listFactors: mocks.listFactors } },
});
vi.mock('@/lib/db/server', () => ({ createSupabaseServer: async () => fakeClient() }));
vi.mock('@/lib/db/client', () => ({ createSupabaseBrowser: () => fakeClient() }));

const { verifySecondStep } = await import('@/lib/auth/mfa');
const { changePassword } = await import('@/lib/auth/password');
const { runRetention } = await import('@/lib/relay/retention');

const VERIFIED = { data: { all: [], totp: [{ id: 'f1', status: 'verified' }] }, error: null };
const REFUSED = { error: { code: 'mfa_verification_failed' } };

function rpcAnswers(locked: boolean, lockedAfter: boolean) {
  mocks.rpc.mockImplementation(async (fn: string) => {
    if (fn === 'mfa_locked') return { data: locked, error: null };
    if (fn === 'mfa_record') return { data: lockedAfter, error: null };
    // signInWithPassword is not an rpc; nothing else is called.
    return { data: null, error: null };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listFactors.mockResolvedValue(VERIFIED);
});

describe('the second step lock (lib/auth/mfa)', () => {
  it('refuses while locked, without asking Auth', async () => {
    rpcAnswers(true, true);
    expect(await verifySecondStep('123456')).toBe('locked');
    expect(mocks.challengeAndVerify).not.toHaveBeenCalled();
  });

  it('records a wrong code and reports it', async () => {
    rpcAnswers(false, false);
    mocks.challengeAndVerify.mockResolvedValue(REFUSED);
    expect(await verifySecondStep('123456')).toBe('invalid_code');
    expect(mocks.rpc).toHaveBeenCalledWith('mfa_record', { p_ok: false });
  });

  it('answers locked when the wrong code was the fifth', async () => {
    rpcAnswers(false, true);
    mocks.challengeAndVerify.mockResolvedValue(REFUSED);
    expect(await verifySecondStep('123456')).toBe('locked');
  });

  it('clears the count on a right code', async () => {
    rpcAnswers(false, false);
    mocks.challengeAndVerify.mockResolvedValue({ error: null });
    expect(await verifySecondStep('123456')).toBe('ok');
    expect(mocks.rpc).toHaveBeenCalledWith('mfa_record', { p_ok: true });
  });
});

describe('the password change step up (lib/auth/password)', () => {
  // The sign in with the current password goes through auth.signInWithPassword and auth.updateUser.
  const signInWithPassword = vi.fn(async () => ({ error: null }));
  const updateUser = vi.fn(async () => ({ error: null }));

  beforeEach(() => {
    signInWithPassword.mockClear();
    updateUser.mockClear();
    vi.doMock('@/lib/db/client', () => ({
      createSupabaseBrowser: () => {
        const client = fakeClient();
        return { ...client, auth: { ...client.auth, signInWithPassword, updateUser } };
      },
    }));
  });

  it('never changes the password with a wrong code', async () => {
    vi.resetModules();
    const { changePassword: change } = await import('@/lib/auth/password');
    rpcAnswers(false, false);
    mocks.challengeAndVerify.mockResolvedValue(REFUSED);
    const result = await change('+905550000000', 'old-password', 'new-password-1', 'token', '123456');
    expect(result).toEqual({ ok: false, error: 'bad_code', report: false });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('refuses while locked', async () => {
    vi.resetModules();
    const { changePassword: change } = await import('@/lib/auth/password');
    rpcAnswers(true, true);
    const result = await change('+905550000000', 'old-password', 'new-password-1', 'token', '123456');
    expect(result).toEqual({ ok: false, error: 'locked', report: false });
    expect(mocks.challengeAndVerify).not.toHaveBeenCalled();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('changes it after a right code', async () => {
    vi.resetModules();
    const { changePassword: change } = await import('@/lib/auth/password');
    rpcAnswers(false, false);
    mocks.challengeAndVerify.mockResolvedValue({ error: null });
    const result = await change('+905550000000', 'old-password', 'new-password-1', 'token', '123456');
    expect(result).toEqual({ ok: true });
    expect(updateUser).toHaveBeenCalledTimes(1);
  });

  it('asks for no code when none is needed', () => {
    expect(typeof changePassword).toBe('function');
    const page = readFileSync(join(process.cwd(), 'app/[locale]/(account)/account/page.tsx'), 'utf8');
    expect(page).toContain("needsCode={user.secondStep === 'verify' || user.secondStep === 'done'}");
  });
});

describe('stray app factors in the retention task', () => {
  it('removes each factor the database names, through the Auth door', async () => {
    const rpc = vi.fn(async (fn: string) => {
      if (fn === 'retention_candidates') {
        return {
          data: {
            signups: [],
            documents: [],
            photos: [],
            orphans: [],
            factors: [
              { id: 'f-ok', user_id: 'u1' },
              { id: 'f-fails', user_id: 'u2' },
            ],
          },
          error: null,
        };
      }
      if (fn === 'retention_forget') return { data: { documents: 0, photos: 0 }, error: null };
      return { data: null, error: null };
    });
    const deleteFactor = vi.fn(async (_db: Db, _user: string, id: string) => id === 'f-ok');
    const counts = await runRetention({ rpc } as unknown as Db, {
      deleteUser: vi.fn(async () => true),
      deleteFactor,
      remove: vi.fn(async () => ({ removed: 0, failed: 0 })),
    });
    expect(deleteFactor).toHaveBeenCalledWith(expect.anything(), 'u1', 'f-ok');
    expect(deleteFactor).toHaveBeenCalledWith(expect.anything(), 'u2', 'f-fails');
    expect(counts.factors).toBe(1);
    expect(counts.failed).toBe(1);
  });
});
