import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

/**
 * R24 (3), spec 0011-21: a meta test that every Server Action's input schema is strict, so a key the action never
 * reads is refused (`validation_failed`) instead of passing silently. It records the schema each `guardedAction` is
 * built with, for every module in `actions/`, so a new action is covered the moment it exists.
 */

const seen = vi.hoisted(() => [] as { name: string; schema: unknown }[]);

vi.mock('@/lib/auth/action', async (original) => {
  const actual = await original<typeof import('@/lib/auth/action')>();
  return {
    ...actual,
    guardedAction: (options: { name: string; schema: unknown }, handler: unknown) => {
      seen.push({ name: options.name, schema: options.schema });
      return actual.guardedAction(options as never, handler as never);
    },
  };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

type Def = {
  type: string;
  catchall?: { _zod: { def: Def } };
  options?: { _zod: { def: Def } }[];
  in?: { _zod: { def: Def } };
  innerType?: { _zod: { def: Def } };
  left?: { _zod: { def: Def } };
  right?: { _zod: { def: Def } };
};

/** Where an object accepts unknown keys, a path to it; else null. Walks unions, pipes, defaults and intersections. */
function looseAt(def: Def, path: string): string | null {
  switch (def.type) {
    case 'object':
      return def.catchall?._zod.def.type === 'never' ? null : path;
    case 'union':
      for (const [i, option] of (def.options ?? []).entries()) {
        const found = looseAt(option._zod.def, `${path}|${i}`);
        if (found) return found;
      }
      return null;
    case 'pipe':
      return def.in ? looseAt(def.in._zod.def, path) : null;
    case 'default':
    case 'optional':
    case 'nullable':
    case 'readonly':
      return def.innerType ? looseAt(def.innerType._zod.def, path) : null;
    case 'intersection':
      return (
        (def.left ? looseAt(def.left._zod.def, `${path}&l`) : null) ??
        (def.right ? looseAt(def.right._zod.def, `${path}&r`) : null)
      );
    default:
      return null;
  }
}

describe('every guardedAction schema is strict (R24 item 3)', () => {
  it('records the actions of every module in actions/', async () => {
    const files = readdirSync('actions').filter((file) => file.endsWith('.ts'));
    for (const file of files) await import(/* @vite-ignore */ join(process.cwd(), 'actions', file));
    expect(files.length).toBeGreaterThan(10);
    expect(seen.length).toBeGreaterThan(30);
    // Importing every action module is slow under a full parallel run.
  }, 60_000);

  it('refuses unknown keys at the top of every action input', () => {
    const loose = seen
      .map(({ name, schema }) => ({ name, at: looseAt((schema as z.ZodType)._zod.def as Def, 'input') }))
      .filter((entry) => entry.at !== null);
    expect(loose).toEqual([]);
  });
});
