import 'server-only';

import { getLocale } from 'next-intl/server';
import { cache } from 'react';

import { createSupabaseServer } from '@/lib/db/server';
import { redirect } from '@/lib/i18n/navigation';
import { isRegion, type Region } from '@/lib/region';

import { homeFor, isRole, type Role } from './roles';

/**
 * Who is asking (spec 0005 AC-12). The user is verified with the Auth server through `getUser()`,
 * never `getSession()`, which only reads the cookie (lint enforced). The role comes from `app_metadata`,
 * which only the database writes, so a user cannot set it.
 *
 * `proxy.ts` is UX. These are the checks that hold: every page calls `guardPage` itself, because
 * layouts do not run again on client navigation, and every Server Action goes through `guardedAction`.
 */

export type SessionUser = {
  id: string;
  role: Role | null;
  region: Region | null;
  /** Spec 0012 AC-4: written only by `password_guard`; fresh from `getUser`, never read from the JWT. */
  hasPassword: boolean;
  /** Spec 0012 AC-7: when the password last changed, an ISO time, or null. */
  passwordChangedAt: string | null;
  /**
   * Spec 0011-21 AC-1: where an admin stands on the second step (an authenticator app code). `enrol`: no verified
   * factor yet; `verify`: a factor, but this session has only the first step (`aal1`); `done`: `aal2`. Every other
   * role is `not_needed`. The database holds the line itself: `is_admin()` is true only on an `aal2` token.
   */
  secondStep: SecondStep;
};
export type SecondStep = 'not_needed' | 'enrol' | 'verify' | 'done';
export type RoleUser = SessionUser & { role: Role };

/** A refusal in a Server Action. `guardedAction` turns it into `{ success: false, error: code }`. */
export class AuthRefusal extends Error {
  constructor(readonly code: 'unauthorized' | 'forbidden' | 'second_step_required') {
    super(code);
    this.name = 'AuthRefusal';
  }
}

async function readUser(): Promise<SessionUser | null> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  const { role, region, has_password: hasPassword, password_changed_at: changedAt } = data.user.app_metadata;
  const knownRole = isRole(role) ? role : null;
  return {
    id: data.user.id,
    role: knownRole,
    region: isRegion(region) ? region : null,
    hasPassword: hasPassword === true,
    passwordChangedAt: typeof changedAt === 'string' ? changedAt : null,
    secondStep: knownRole === 'admin' ? await adminSecondStep(supabase, data.user.factors) : 'not_needed',
  };
}

type ServerClient = Awaited<ReturnType<typeof createSupabaseServer>>;

/**
 * An admin's second step (spec 0011-21 AC-1). The level comes from `getClaims()`, which verifies the token (against
 * the project's keys, or by asking the Auth server), never from a decoded cookie. Only admins pay for this read.
 */
async function adminSecondStep(
  supabase: ServerClient,
  factors: readonly { factor_type: string; status: string }[] | undefined,
): Promise<SecondStep> {
  const verified = (factors ?? []).some(
    (factor) => factor.factor_type === 'totp' && factor.status === 'verified',
  );
  if (!verified) return 'enrol';
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) return 'verify';
  return data.claims.aal === 'aal2' ? 'done' : 'verify';
}

/** The signed in user, or null. A render reuses one check; use `requireUser` in an action. */
export const getSessionUser = cache(readUser);

/** A signed in user, role or not. Asks the Auth server every time: an action never reuses a check. */
export async function requireUser(): Promise<SessionUser> {
  const user = await readUser();
  if (!user) throw new AuthRefusal('unauthorized');
  return user;
}

/**
 * A user holding one of `roles`, or any role when none is named. When `admin` is named, an admin must have passed
 * the second step in this session (spec 0011-21 AC-1): admin power needs both factors.
 */
export async function requireRole(...roles: Role[]): Promise<RoleUser> {
  const user = await requireUser();
  const { role } = user;
  if (role === null || (roles.length > 0 && !roles.includes(role))) throw new AuthRefusal('forbidden');
  if (role === 'admin' && roles.includes('admin') && user.secondStep !== 'done') {
    throw new AuthRefusal('second_step_required');
  }
  return { ...user, role };
}

/**
 * An admin who may not have passed the second step yet: only the actions that enrol or check an authenticator app
 * use this (spec 0011-21 AC-1). Everything else that admins do goes through `requireRole('admin')`.
 */
export async function requireAdminFirstStep(): Promise<RoleUser> {
  const user = await requireUser();
  if (user.role !== 'admin') throw new AuthRefusal('forbidden');
  return { ...user, role: 'admin' };
}

/**
 * Where an admin without the second step goes (spec 0011-21 AC-1). The page they asked for is not kept: after the step
 * the form opens `/admin` (review R-4, accepted; a `next` path is a later nicety).
 */
export const ADMIN_SECURITY_PATH = '/admin/security';

/**
 * The guard at the top of every private page. Redirects, so it returns only for the right user. A page that admits
 * admins sends an admin who has not passed the second step in this session to `/admin/security` first.
 */
export async function guardPage(allowed: readonly Role[] | 'any'): Promise<RoleUser> {
  const locale = await getLocale();
  const user = await getSessionUser();
  if (!user) return redirect({ href: '/login', locale });
  const { role } = user;
  if (role === null) return redirect({ href: '/onboarding', locale });
  if (allowed !== 'any' && !allowed.includes(role)) return redirect({ href: homeFor(role), locale });
  if (role === 'admin' && allowed !== 'any' && user.secondStep !== 'done') {
    return redirect({ href: ADMIN_SECURITY_PATH, locale });
  }
  return { ...user, role };
}

/** The guard of `/admin/security` itself: any admin, with or without the second step. */
export async function guardAdminSecurity(): Promise<RoleUser> {
  const locale = await getLocale();
  const user = await getSessionUser();
  if (!user) return redirect({ href: '/login', locale });
  if (user.role === null) return redirect({ href: '/onboarding', locale });
  if (user.role !== 'admin') return redirect({ href: homeFor(user.role), locale });
  return { ...user, role: 'admin' };
}

/** Ends this device's session only. The library's default ends every device. */
export async function signOutHere(): Promise<void> {
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}

/** A new token, so RLS sees what the database just wrote into `app_metadata`. */
export async function refreshToken(): Promise<void> {
  const supabase = await createSupabaseServer();
  const { error } = await supabase.auth.refreshSession();
  if (error) throw error;
}
