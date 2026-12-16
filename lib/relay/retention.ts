import 'server-only';

import { deleteAuthUser } from '@/lib/auth/admin-users';
import type { Db } from '@/lib/db/types';
import { log } from '@/lib/observability/log';
import { isRetentionBucket, removeRetained, type RetentionBucket } from '@/lib/storage/retention';

import { call } from './db';

/**
 * Spec 0011-21 AC-6: the daily `retention` task. The database names what is due (`retention_candidates`); the
 * relay removes Auth users and Storage objects through their APIs; `retention_forget` then deletes only the rows
 * whose object is really gone. Abandoned sign ups are checked again one by one right before each delete. Logs counts
 * only, never an id or a path.
 */

export const RETENTION_LIMIT = 200;

type Candidates = {
  signups: string[];
  documents: { id: string; bucket: string | null; path: string }[];
  photos: { id: string; path: string }[];
  orphans: string[];
};

export type RetentionDeps = {
  deleteUser: (db: Db, id: string) => Promise<boolean>;
  remove: (
    db: Db,
    bucket: RetentionBucket,
    paths: readonly string[],
  ) => Promise<{ removed: number; failed: number }>;
};

const DEFAULT_DEPS: RetentionDeps = { deleteUser: deleteAuthUser, remove: removeRetained };

export type RetentionCounts = {
  signups: number;
  files: number;
  photos: number;
  orphans: number;
  failed: number;
};

export async function runRetention(db: Db, deps: RetentionDeps = DEFAULT_DEPS): Promise<RetentionCounts> {
  const due = await call<Candidates>(db, 'retention_candidates', { p_limit: RETENTION_LIMIT });
  let failed = 0;

  let signups = 0;
  for (const id of due.signups ?? []) {
    const still = await call<boolean>(db, 'retention_signup_due', { p_user: id });
    if (!still) continue;
    if (await deps.deleteUser(db, id)) signups += 1;
    else failed += 1;
  }

  // Provider files, grouped by the bucket Storage recorded; a row whose object is already gone has no bucket and
  // only needs forgetting.
  const byBucket = new Map<RetentionBucket, string[]>();
  for (const document of due.documents ?? []) {
    if (!isRetentionBucket(document.bucket) || document.bucket === 'report-photos') continue;
    byBucket.set(document.bucket, [...(byBucket.get(document.bucket) ?? []), document.path]);
  }
  for (const [bucket, paths] of byBucket) {
    failed += (await deps.remove(db, bucket, paths)).failed;
  }

  const photoPaths = (due.photos ?? []).map((photo) => photo.path);
  failed += (await deps.remove(db, 'report-photos', photoPaths)).failed;

  const orphanResult = await deps.remove(db, 'report-photos', due.orphans ?? []);
  failed += orphanResult.failed;

  const forgotten = await call<{ documents: number; photos: number }>(db, 'retention_forget', {
    p_documents: (due.documents ?? []).map((document) => document.id),
    p_photos: (due.photos ?? []).map((photo) => photo.id),
  });

  const counts: RetentionCounts = {
    signups,
    files: forgotten.documents,
    photos: forgotten.photos,
    orphans: orphanResult.removed,
    failed,
  };
  log.info('retention_done', {
    code: `signups:${counts.signups}:files:${counts.files}:photos:${counts.photos}:orphans:${counts.orphans}:failed:${counts.failed}`,
  });
  return counts;
}
