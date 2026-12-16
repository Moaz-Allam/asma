import 'server-only';

import { createSupabaseServer } from '@/lib/db/server';

import type { Bucket } from './buckets';

/**
 * Server side Storage calls, always as the signed in user, so the Storage policies decide (spec 0006
 * AC-16, AC-22). No service role: an admin's link is signed only with a fresh view row
 * (`admin_may_read`), and a provider deletes only objects no row points to.
 *
 * A signed link works for anyone holding it until it expires, so it is never logged, never put in a URL
 * of ours, and never sent to telemetry (`scrubUrl` cuts any Storage URL after its bucket as well).
 */

/** A signed link, or null when Storage refuses or the object is gone. */
export async function signedLink(
  bucket: Bucket,
  path: string,
  seconds: number,
  options: { download?: string } = {},
): Promise<string | null> {
  const supabase = await createSupabaseServer();
  // Spec 0011-20 AC-9: an agreement opens as a file download under its own name.
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, seconds, options.download ? { download: options.download } : undefined);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/** How long a first bytes read may take before it counts as failed. */
export const FIRST_BYTES_TIMEOUT_MS = 5_000;

/**
 * The first `count` bytes of an object, read as the signed in user through a 60 second signed link and a Range
 * request (R19: the server checks what a file really is, not the type the browser declared). Only `count` bytes are
 * ever read, even when Storage ignores the Range header. `refused` when Storage will not sign the link or answers
 * 4xx (no such object, or not the caller's); `failed` on a 5xx, a network error or after 5 seconds, so a caller can
 * tell a retry from a refusal. The link is never logged.
 */
export async function firstBytes(
  bucket: Bucket,
  path: string,
  count: number,
): Promise<Uint8Array | 'refused' | 'failed'> {
  const link = await signedLink(bucket, path, 60);
  if (!link) return 'refused';
  try {
    const response = await fetch(link, {
      headers: { Range: `bytes=0-${count - 1}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(FIRST_BYTES_TIMEOUT_MS),
    });
    if (response.status >= 400 && response.status < 500) return 'refused';
    if (!response.ok || !response.body) return 'failed';
    const reader = response.body.getReader();
    const bytes = new Uint8Array(count);
    let filled = 0;
    while (filled < count) {
      const { done, value } = await reader.read();
      if (done) break;
      const take = value.subarray(0, count - filled);
      bytes.set(take, filled);
      filled += take.length;
    }
    await reader.cancel().catch(() => undefined);
    return bytes.slice(0, filled);
  } catch {
    return 'failed';
  }
}

/**
 * Deletes objects no row points to any more (AC-8). `remove()` answers with what it really deleted, and
 * a hidden or kept object is simply missing from that list, so the two are compared: `failed` is every
 * path asked for that is still there.
 */
export async function removeOld(bucket: Bucket, paths: readonly string[]): Promise<{ failed: string[] }> {
  const unique = [...new Set(paths)].filter((path) => path.length > 0);
  if (unique.length === 0) return { failed: [] };
  try {
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.storage.from(bucket).remove(unique);
    if (error || !data) return { failed: unique };
    const removed = new Set(data.map((object) => object.name));
    return { failed: unique.filter((path) => !removed.has(path)) };
  } catch {
    return { failed: unique };
  }
}
