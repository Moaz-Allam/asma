import { LOGIN_STEP_KEY, LOGIN_STEP_MS } from './limits';
import type { CodeChannel } from './otp-channel';

/**
 * The phone and send time, kept across a reload on the code step (spec 0005 AC-6): phones often reload
 * after a trip to the SMS app. Holds nothing a caller could trust. It can come back empty in a private
 * window, so every touch is wrapped.
 */

/**
 * `reset`: the code is for a password reset (spec 0012 AC-3), kept so a reload on the code step keeps it.
 * `channel`: how the last code went (D236), so the code step names it; absent means SMS.
 */
export type LoginStep = { phone: string; sentAt: number; reset?: boolean; channel?: CodeChannel };

/** The raw value, for `useSyncExternalStore`: a string stays equal between reads, an object would not. */
export function rawLoginStep(): string | null {
  try {
    return sessionStorage.getItem(LOGIN_STEP_KEY);
  } catch {
    return null;
  }
}

export function parseLoginStep(raw: string | null, now = Date.now()): LoginStep | null {
  try {
    const stored: unknown = JSON.parse(raw ?? 'null');
    if (typeof stored !== 'object' || stored === null) return null;
    const { phone, sentAt, reset, channel } = stored as Partial<LoginStep>;
    if (typeof phone !== 'string' || typeof sentAt !== 'number') return null;
    if (now - sentAt >= LOGIN_STEP_MS) return null;
    return {
      phone,
      sentAt,
      ...(reset === true ? { reset } : {}),
      ...(channel === 'whatsapp' ? { channel } : {}),
    };
  } catch {
    return null;
  }
}

export function saveLoginStep(step: LoginStep): void {
  try {
    sessionStorage.setItem(LOGIN_STEP_KEY, JSON.stringify(step));
  } catch {
    // A reload loses the step. The form still works.
  }
}

export function clearLoginStep(): void {
  try {
    sessionStorage.removeItem(LOGIN_STEP_KEY);
  } catch {
    // Nothing to clear.
  }
}
