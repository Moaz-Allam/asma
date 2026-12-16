import { describe, expect, it } from 'vitest';

import { LOCALES } from '@/lib/i18n/direction';

/**
 * R23 (5), the 17 review: every message names the same ICU arguments in all three locales. A translation that drops
 * `{name}` shows a sentence without the value; one that adds `{nmae}` throws at render time. Plural and select
 * branches are read too, so an argument used only inside one branch still counts.
 */

type Tree = { [key: string]: string | Tree };

const flatten = (tree: Tree, prefix = ''): [string, string][] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string'
      ? [[`${prefix}${key}`, value] as [string, string]]
      : flatten(value, `${prefix}${key}.`),
  );

const BRANCHING = new Set(['plural', 'select', 'selectordinal']);

/** The argument names of one ICU message. Quoted text ('{' or '') is skipped, `#` is not an argument. */
function icuArguments(message: string): string[] {
  const found = new Set<string>();
  let i = 0;

  // Reads a run of text up to an unmatched `}` (or the end), collecting every argument in it.
  function text(): void {
    while (i < message.length) {
      const c = message[i];
      if (c === "'" && (message[i + 1] === '{' || message[i + 1] === '}' || message[i + 1] === "'")) {
        const end = message.indexOf("'", i + 1);
        i = end === -1 ? message.length : end + 1;
      } else if (c === '{') {
        argument();
      } else if (c === '}') {
        return;
      } else {
        i += 1;
      }
    }
  }

  // At a `{`: the name, then an optional type and style; branches of plural and select are read as text.
  function argument(): void {
    i += 1;
    const head = /^\s*([^\s,{}]+)\s*/.exec(message.slice(i));
    if (!head) throw new Error(`malformed argument at ${i} in: ${message}`);
    found.add(head[1] ?? '');
    i += head[0].length;
    if (message[i] === '}') {
      i += 1;
      return;
    }
    if (message[i] !== ',') throw new Error(`malformed argument at ${i} in: ${message}`);
    i += 1;
    const type = /^\s*(\w+)\s*/.exec(message.slice(i));
    if (!type) throw new Error(`malformed argument type at ${i} in: ${message}`);
    i += type[0].length;
    if (!BRANCHING.has(type[1] ?? '')) {
      const close = message.indexOf('}', i);
      i = close === -1 ? message.length : close + 1;
      return;
    }
    if (message[i] === ',') i += 1;
    while (i < message.length && message[i] !== '}') {
      const open = message.indexOf('{', i);
      if (open === -1) throw new Error(`unclosed branch in: ${message}`);
      i = open + 1;
      text();
      i += 1; // the branch's closing brace
      while (i < message.length && /\s/.test(message.charAt(i))) i += 1;
    }
    i += 1; // the argument's closing brace
  }

  text();
  return [...found].sort();
}

describe('the ICU reader', () => {
  it('reads plain, typed and branching arguments, and skips # and quoted braces', () => {
    expect(icuArguments('Hello {name}')).toEqual(['name']);
    expect(icuArguments('{count, plural, one {# job by {who}} other {# jobs}}')).toEqual(['count', 'who']);
    expect(icuArguments("Paid {amount, number} on {day, date, short} '{not}'")).toEqual(['amount', 'day']);
    expect(icuArguments('{side, select, customer {Customer} other {Provider}}')).toEqual(['side']);
    expect(icuArguments("Don't worry, {name}")).toEqual(['name']);
    expect(icuArguments('No arguments here')).toEqual([]);
  });
});

describe('message placeholders (R23)', () => {
  it('names the same arguments for every key in ar, tr and en', async () => {
    const loaded = await Promise.all(
      LOCALES.map(async (locale) => {
        const tree = (await import(`../messages/${locale}.json`)).default as Tree;
        return [locale, new Map(flatten(tree))] as const;
      }),
    );
    const reference = loaded.find(([locale]) => locale === 'en')?.[1] ?? new Map<string, string>();
    const mismatches: string[] = [];
    for (const [key, english] of reference) {
      const want = icuArguments(english).join(',');
      for (const [locale, messages] of loaded) {
        const value = messages.get(key);
        if (value === undefined) continue; // a missing key is tests/i18n.test.ts's to report
        const got = icuArguments(value).join(',');
        if (got !== want) mismatches.push(`${locale} ${key}: {${got}} but en has {${want}}`);
      }
    }
    expect(mismatches).toEqual([]);
  });
});
