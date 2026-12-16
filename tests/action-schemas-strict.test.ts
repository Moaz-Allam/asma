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

type Inner = { _zod: { def: Def } };
type Def = {
  type: string;
  catchall?: Inner;
  shape?: Record<string, Inner>;
  element?: Inner;
  options?: Inner[];
  in?: Inner;
  out?: Inner;
  innerType?: Inner;
  left?: Inner;
  right?: Inner;
  keyType?: Inner;
  valueType?: Inner;
  items?: Inner[];
  rest?: Inner | null;
};

/** Leaves: nothing inside them can hold an object. */
const LEAVES = new Set([
  'string',
  'number',
  'int',
  'bigint',
  'boolean',
  'date',
  'enum',
  'literal',
  'null',
  'undefined',
  'void',
  'never',
  'nan',
  'unknown',
  'any',
  'template_literal',
  'success',
  // `z.instanceof(FormData)` (markAllNoticesRead's form post): an opaque check with no keys to accept.
  'custom',
]);

/**
 * Where an object accepts unknown keys, a path to it; else null. Walks every object's shape, arrays, records, tuples,
 * unions, intersections, pipes and wrappers (review R-9). A schema type this walk does not know fails the test, so a
 * new wrapper can never pass unchecked.
 */
function looseAt(def: Def, path: string): string | null {
  const walk = (inner: Inner | null | undefined, at: string) => (inner ? looseAt(inner._zod.def, at) : null);
  switch (def.type) {
    case 'object': {
      if (def.catchall?._zod.def.type !== 'never') return path;
      for (const [key, value] of Object.entries(def.shape ?? {})) {
        const found = walk(value, `${path}.${key}`);
        if (found) return found;
      }
      return null;
    }
    case 'array':
      return walk(def.element, `${path}[]`);
    case 'record':
      return walk(def.valueType, `${path}{}`);
    case 'tuple':
      for (const [i, item] of (def.items ?? []).entries()) {
        const found = walk(item, `${path}[${i}]`);
        if (found) return found;
      }
      return walk(def.rest, `${path}[...]`);
    case 'union':
      for (const [i, option] of (def.options ?? []).entries()) {
        const found = walk(option, `${path}|${i}`);
        if (found) return found;
      }
      return null;
    case 'intersection':
      return walk(def.left, `${path}&l`) ?? walk(def.right, `${path}&r`);
    case 'pipe':
      return walk(def.in, path) ?? walk(def.out, path);
    case 'default':
    case 'prefault':
    case 'optional':
    case 'nullable':
    case 'nonoptional':
    case 'readonly':
    case 'catch':
      return walk(def.innerType, path);
    case 'transform':
      return null;
    default:
      return LEAVES.has(def.type) ? null : `${path} (unknown schema type ${def.type})`;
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

  it('refuses unknown keys anywhere in every action input', () => {
    expect(seen.length).toBeGreaterThan(30);
    const loose = seen
      .map(({ name, schema }) => ({ name, at: looseAt((schema as z.ZodType)._zod.def as Def, 'input') }))
      .filter((entry) => entry.at !== null);
    expect(loose).toEqual([]);
  });
});
