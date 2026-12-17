import 'server-only';

import { createSupabaseServer } from '@/lib/db/server';

/**
 * The admin's second step (spec 0011-21 AC-1, D240): a time based code from an authenticator app, through Supabase
 * Auth's own MFA (TOTP). Only `lib/auth` calls `supabase.auth`. The session cookie is rewritten by the server client
 * when a code is verified, so the next request carries an `aal2` token, the one level `is_admin()` accepts.
 *
 * Nothing here logs or returns the secret beyond the enrolment answer the admin's own browser shows once.
 */

/** A six digit code, as authenticator apps show it. */
export const TOTP_CODE = /^\d{6}$/;

export type Enrolment = {
  factorId: string;
  /** An SVG data URL of the QR code, as Auth returns it. */
  qrCode: string;
  /** The secret in base32, for typing into the app by hand. */
  secret: string;
};

export type VerifyResult = 'ok' | 'invalid_code' | 'no_factor' | 'locked';

/** The friendly name Auth stores with the factor; one per enrolment, so a retry never meets a name clash. */
function factorName(): string {
  return `Aldebyani admin ${new Date().toISOString().slice(0, 19)}`;
}

/**
 * Starts an enrolment: drops every unverified app factor this user left behind (Auth caps the count), then enrols a
 * new one. The factor counts only once a code from it is verified (`confirmEnrolment`).
 */
export async function startEnrolment(): Promise<Enrolment> {
  const supabase = await createSupabaseServer();
  const listed = await supabase.auth.mfa.listFactors();
  if (listed.error) throw listed.error;
  for (const factor of listed.data.all) {
    if (factor.factor_type === 'totp' && factor.status === 'unverified') {
      const removed = await supabase.auth.mfa.unenroll({ factorId: factor.id });
      if (removed.error) throw removed.error;
    }
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: factorName() });
  if (error) throw error;
  const qr = data.totp.qr_code;
  return {
    factorId: data.id,
    qrCode: qr.startsWith('data:') ? qr : `data:image/svg+xml;utf-8,${qr}`,
    secret: data.totp.secret,
  };
}

/** A wrong or expired code is the person's to fix; anything else is a fault and throws. */
function isCodeRefusal(error: { code?: string; status?: number }): boolean {
  return (
    error.code === 'mfa_verification_failed' ||
    error.code === 'mfa_challenge_expired' ||
    error.code === 'mfa_factor_not_found'
  );
}

/**
 * R29 (D248): each try through our forms is counted in Postgres before it goes to Auth (`mfa_attempt`, at most 5 a
 * quarter hour, serialised per user); a right code clears the count (`mfa_clear`, on the new aal2 token). A caller who
 * calls Auth directly is not counted: only the Teams plan hook could, so Auth's per IP limit bounds that.
 */
async function challengeAndVerify(factorId: string, code: string): Promise<VerifyResult> {
  const supabase = await createSupabaseServer();
  const allowed = await supabase.rpc('mfa_attempt');
  if (allowed.error) throw allowed.error;
  if (allowed.data !== true) return 'locked';
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (!error) {
    // Best effort: an uncleared count expires within 15 minutes anyway.
    await supabase.rpc('mfa_clear');
    return 'ok';
  }
  if (isCodeRefusal(error)) return 'invalid_code';
  throw error;
}

/** Ends an enrolment with the first code from the app; the session becomes `aal2`. */
export async function confirmEnrolment(factorId: string, code: string): Promise<VerifyResult> {
  const supabase = await createSupabaseServer();
  const listed = await supabase.auth.mfa.listFactors();
  if (listed.error) throw listed.error;
  const factor = listed.data.all.find((f) => f.id === factorId && f.factor_type === 'totp');
  if (!factor) return 'no_factor';
  return challengeAndVerify(factor.id, code);
}

/** The second step of a sign in: a code from the verified app factor; the session becomes `aal2`. */
export async function verifySecondStep(code: string): Promise<VerifyResult> {
  const supabase = await createSupabaseServer();
  const listed = await supabase.auth.mfa.listFactors();
  if (listed.error) throw listed.error;
  const factor = listed.data.totp.find((f) => f.status === 'verified');
  if (!factor) return 'no_factor';
  return challengeAndVerify(factor.id, code);
}

/** The verified app factor's name and date, for the security page. */
export async function myAppFactor(): Promise<{ name: string | null; createdAt: string } | null> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  const factor = data.totp.find((f) => f.status === 'verified');
  return factor ? { name: factor.friendly_name ?? null, createdAt: factor.created_at } : null;
}
