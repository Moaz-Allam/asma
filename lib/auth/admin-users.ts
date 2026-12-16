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
