import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Spec 0005 AC-12. The user comes from `getUser()`, the role from `app_metadata`. A refusal in a Server
 * Action is a return value; a page goes to login, onboarding or the user's own home.
 */

const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  getClaims: vi.fn(),
  signOut: vi.fn(),
  refreshSession: vi.fn(),
  redirect: vi.fn((target: unknown) => {
    throw new Error(`redirect:${JSON.stringify(target)}`);
  }),
}));

vi.mock('@/lib/db/server', () => ({
  createSupabaseServer: async () => ({
    auth: {
      getUser: auth.getUser,
      getClaims: auth.getClaims,
      signOut: auth.signOut,
      refreshSession: auth.refreshSession,
    },
  }),
}));
vi.mock('@/lib/i18n/navigation', () => ({ redirect: auth.redirect }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'tr' }));

import {
  AuthRefusal,
  getSessionUser,
  guardAdminSecurity,
  guardPage,
  requireAdminFirstStep,
  requireRole,
  requireUser,
  signOutHere,
} from '@/lib/auth/session';

function asUser(
  appMetadata: Record<string, unknown> | null,
  factors?: { factor_type: string; status: string }[],
) {
  auth.getUser.mockResolvedValue(
    appMetadata === null
      ? { data: { user: null }, error: new Error('no session') }
      : { data: { user: { id: 'u1', app_metadata: appMetadata, factors } }, error: null },
  );
}

const APP = [{ factor_type: 'totp', status: 'verified' }];

/** An admin at the given level: no factor (`enrol`), or an app factor and an `aal1` or `aal2` token. */
function asAdmin(level: 'enrol' | 'aal1' | 'aal2') {
  asUser({ role: 'admin', region: 'TR' }, level === 'enrol' ? [] : APP);
  auth.getClaims.mockResolvedValue({
    data: { claims: { aal: level === 'aal2' ? 'aal2' : 'aal1' } },
    error: null,
  });
}

beforeEach(() => {
  auth.getUser.mockReset();
  auth.getClaims.mockReset();
  auth.redirect.mockClear();
});

describe('getSessionUser', () => {
  it('reads the role and the region from app_metadata', async () => {
    asUser({ role: 'provider', region: 'TR' });
    expect(await getSessionUser()).toEqual({
      id: 'u1',
      role: 'provider',
      region: 'TR',
      hasPassword: false,
      passwordChangedAt: null,
      secondStep: 'not_needed',
    });
  });

  it('has no role before onboarding', async () => {
    asUser({ provider: 'phone' });
    expect(await getSessionUser()).toEqual({
      id: 'u1',
      role: null,
      region: null,
      hasPassword: false,
      passwordChangedAt: null,
      secondStep: 'not_needed',
    });
  });

  it('refuses an unknown role and a region it does not know', async () => {
    asUser({ role: 'superuser', region: 'XX' });
    expect(await getSessionUser()).toEqual({
      id: 'u1',
      role: null,
      region: null,
      hasPassword: false,
      passwordChangedAt: null,
      secondStep: 'not_needed',
    });
  });

  it('reads has_password and password_changed_at, written only by password_guard (spec 0012 AC-4, AC-7)', async () => {
    asUser({
      role: 'customer',
      region: 'TR',
      has_password: true,
      password_changed_at: '2026-11-20T10:00:00+00:00',
    });
    expect(await getSessionUser()).toMatchObject({
      hasPassword: true,
      passwordChangedAt: '2026-11-20T10:00:00+00:00',
    });
  });

  it('counts anything but a boolean true as no password', async () => {
    asUser({ role: 'customer', region: 'TR', has_password: 'true', password_changed_at: 5 });
    expect(await getSessionUser()).toMatchObject({ hasPassword: false, passwordChangedAt: null });
  });

  it('is null with no session', async () => {
    asUser(null);
    expect(await getSessionUser()).toBeNull();
  });
});

describe('requireUser and requireRole', () => {
  it('refuses no session as unauthorized', async () => {
    asUser(null);
    await expect(requireUser()).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(requireRole()).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('refuses no role and the wrong role as forbidden', async () => {
    asUser({ provider: 'phone' });
    await expect(requireRole()).rejects.toBeInstanceOf(AuthRefusal);
    await expect(requireRole()).rejects.toMatchObject({ code: 'forbidden' });
    asUser({ role: 'customer', region: 'TR' });
    await expect(requireRole('admin')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('passes the right role, or any role when none is named', async () => {
    asUser({ role: 'customer', region: 'TR' });
    await expect(requireRole('customer', 'admin')).resolves.toMatchObject({ role: 'customer' });
    await expect(requireRole()).resolves.toMatchObject({ role: 'customer' });
  });

  it('asks the Auth server on every call in an action, never trusting an earlier answer', async () => {
    asUser({ role: 'customer', region: 'TR' });
    await requireRole();
    await requireRole();
    expect(auth.getUser).toHaveBeenCalledTimes(2);
  });
});

describe('guardPage', () => {
  it('sends no session to login', async () => {
    asUser(null);
    await expect(guardPage('any')).rejects.toThrow(/redirect/);
    expect(auth.redirect).toHaveBeenCalledWith({ href: '/login', locale: 'tr' });
  });

  it('sends no role to onboarding', async () => {
    asUser({ provider: 'phone' });
    await expect(guardPage('any')).rejects.toThrow(/redirect/);
    expect(auth.redirect).toHaveBeenCalledWith({ href: '/onboarding', locale: 'tr' });
  });

  it('sends the wrong role to their own home', async () => {
    asUser({ role: 'customer', region: 'TR' });
    await expect(guardPage(['admin'])).rejects.toThrow(/redirect/);
    expect(auth.redirect).toHaveBeenCalledWith({ href: '/requests', locale: 'tr' });
  });

  it('returns the user for the right role', async () => {
    asUser({ role: 'provider', region: 'TR' });
    await expect(guardPage(['provider'])).resolves.toMatchObject({ id: 'u1', role: 'provider' });
    expect(auth.redirect).not.toHaveBeenCalled();
  });
});

describe('the admin second step (spec 0011-21 AC-1)', () => {
  it('reads where an admin stands from the factors and the verified token', async () => {
    asAdmin('enrol');
    expect(await requireUser()).toMatchObject({ secondStep: 'enrol' });
    asAdmin('aal1');
    expect(await requireUser()).toMatchObject({ secondStep: 'verify' });
    asAdmin('aal2');
    expect(await requireUser()).toMatchObject({ secondStep: 'done' });
  });

  it('counts an unverified factor as none, and a failed claim read as aal1', async () => {
    asUser({ role: 'admin', region: 'TR' }, [{ factor_type: 'totp', status: 'unverified' }]);
    expect(await requireUser()).toMatchObject({ secondStep: 'enrol' });
    asUser({ role: 'admin', region: 'TR' }, APP);
    auth.getClaims.mockResolvedValue({ data: null, error: new Error('bad token') });
    expect(await requireUser()).toMatchObject({ secondStep: 'verify' });
  });

  it('never reads the claims of a user who is not an admin', async () => {
    asUser({ role: 'customer', region: 'TR' }, APP);
    expect(await requireUser()).toMatchObject({ secondStep: 'not_needed' });
    expect(auth.getClaims).not.toHaveBeenCalled();
  });

  it('refuses an admin action before the second step, and passes one after it', async () => {
    asAdmin('aal1');
    await expect(requireRole('admin')).rejects.toMatchObject({ code: 'second_step_required' });
    await expect(requireRole('customer', 'admin')).rejects.toMatchObject({ code: 'second_step_required' });
    await expect(requireAdminFirstStep()).resolves.toMatchObject({ role: 'admin' });
    asAdmin('aal2');
    await expect(requireRole('admin')).resolves.toMatchObject({ role: 'admin', secondStep: 'done' });
  });

  it('lets an aal1 admin reach only what names no role (their own account)', async () => {
    asAdmin('aal1');
    await expect(requireRole()).resolves.toMatchObject({ role: 'admin' });
  });

  it('sends an admin page visitor without the second step to /admin/security', async () => {
    asAdmin('enrol');
    await expect(guardPage(['admin'])).rejects.toThrow(/redirect/);
    expect(auth.redirect).toHaveBeenCalledWith({ href: '/admin/security', locale: 'tr' });
    auth.redirect.mockClear();
    asAdmin('aal1');
    await expect(guardPage(['customer', 'admin'])).rejects.toThrow(/redirect/);
    expect(auth.redirect).toHaveBeenCalledWith({ href: '/admin/security', locale: 'tr' });
  });

  it('opens admin pages after the second step, and the account pages before it', async () => {
    asAdmin('aal2');
    await expect(guardPage(['admin'])).resolves.toMatchObject({ role: 'admin' });
    asAdmin('aal1');
    await expect(guardPage('any')).resolves.toMatchObject({ role: 'admin' });
    expect(auth.redirect).not.toHaveBeenCalled();
  });

  it('opens /admin/security to an admin at any level and to no one else', async () => {
    asAdmin('aal1');
    await expect(guardAdminSecurity()).resolves.toMatchObject({ role: 'admin' });
    asUser({ role: 'provider', region: 'TR' });
    await expect(guardAdminSecurity()).rejects.toThrow(/redirect/);
    expect(auth.redirect).toHaveBeenCalledWith({ href: '/provider', locale: 'tr' });
    await expect(requireAdminFirstStep()).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('signOutHere', () => {
  it('ends this device only: the library default ends every device (AC-19)', async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await signOutHere();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});
