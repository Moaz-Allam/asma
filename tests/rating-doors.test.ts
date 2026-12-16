import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * R23 (5), the 17 review: each rating function is called from its one door, and no app code reads the two rating
 * tables directly. The customer's rating goes through `lib/requests`, the provider's own summary through
 * `lib/provider-feed`, admin's view and hide through `lib/admin-ratings` (AGENTS.md, single doors).
 */

const ROOT = join(__dirname, '..');
const SOURCES = ['app', 'actions', 'components', 'lib'];

const DOORS: Record<string, string> = {
  rate_provider: 'lib/requests/index.ts',
  request_rating: 'lib/requests/index.ts',
  my_provider_rating: 'lib/provider-feed/index.ts',
  admin_provider_ratings: 'lib/admin-ratings/index.ts',
  admin_hide_rating: 'lib/admin-ratings/index.ts',
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const files = SOURCES.flatMap((dir) => walk(join(ROOT, dir)))
  .map((path) => ({ path: relative(ROOT, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }))
  .filter(({ path }) => path !== 'lib/db/database.types.ts');

describe('the rating doors (R23)', () => {
  it.each(Object.entries(DOORS))('calls %s only from %s', (fn, door) => {
    const call = new RegExp(`(?:\\bcall|\\.rpc)\\s*(?:<[^>]*>)?\\(\\s*['"\`]${fn}['"\`]`);
    const callers = files.filter(({ text }) => call.test(text)).map(({ path }) => path);
    expect(callers).toEqual([door]);
  });

  it('reads neither rating table directly', () => {
    const table = /\.from\(\s*['"`](?:ratings|rating_hides)['"`]/;
    expect(files.filter(({ text }) => table.test(text)).map(({ path }) => path)).toEqual([]);
  });
});
