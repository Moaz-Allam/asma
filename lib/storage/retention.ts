import 'server-only';

import type { Db } from '@/lib/db/types';

import { DOCUMENTS_BUCKET, PHOTOS_BUCKET, REPORTS_BUCKET } from './buckets';

/**
 * Spec 0011-21 AC-6: the retention job's removes, with the relay's own handle (this door never imports the service
 * role; only lib/relay imports it, lint). Only the three buckets that hold expiring files; agreements are kept for good. The
 * database decides what is due and forgets a row only once its object is gone, so a failed remove just waits for the
 * next run. Nothing here logs a path.
 */

export const RETENTION_BUCKETS = [DOCUMENTS_BUCKET, PHOTOS_BUCKET, REPORTS_BUCKET] as const;
export type RetentionBucket = (typeof RETENTION_BUCKETS)[number];

export function isRetentionBucket(value: unknown): value is RetentionBucket {
  return (RETENTION_BUCKETS as readonly unknown[]).includes(value);
}

/** Storage takes up to 1000 paths per remove; the job asks for at most 1000 of each kind. */
export async function removeRetained(
  db: Db,
  bucket: RetentionBucket,
  paths: readonly string[],
): Promise<{ removed: number; failed: number }> {
  const unique = [...new Set(paths)].filter((path) => path.length > 0);
  if (unique.length === 0) return { removed: 0, failed: 0 };
  try {
    const { data, error } = await db.storage.from(bucket).remove(unique);
    if (error || !data) return { removed: 0, failed: unique.length };
    return { removed: data.length, failed: Math.max(unique.length - data.length, 0) };
  } catch {
    return { removed: 0, failed: unique.length };
  }
}
