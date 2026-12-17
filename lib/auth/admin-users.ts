import 'server-only';

import type { Db } from '@/lib/db/types';

/**
 * Spec 0011-21 AC-6: the retention job removes an abandoned sign up (an Auth user with no profile after 30 days,
 * D101) through the Auth admin API, the only way to delete an Auth user. The relay passes its own handle; this door
 * never imports the service role. Only lib/relay imports it (lint). Answers true only when Auth confirmed the delete.
 */
export async function deleteAuthUser(db: Db, userId: string): Promise<boolean> {
  try {
    const { error } = await db.auth.admin.deleteUser(userId);
    return !error;
  } catch {
    return false;
  }
}

/**
 * R29 (D248, review S21-3): an authenticator app factor on an account that is not an admin is removed by the daily
 * retention task, through the Auth admin API. Answers true only when Auth confirmed the delete.
 */
export async function deleteAuthFactor(db: Db, userId: string, factorId: string): Promise<boolean> {
  // The session that enrolled it is likely stolen: end every session of the account first (never an admin's).
  const ended = await db.rpc('retention_end_sessions', { p_user: userId });
  if (ended.error) return false;
  try {
    const { error } = await db.auth.admin.mfa.deleteFactor({ id: factorId, userId });
    return !error;
  } catch {
    return false;
  }
}
