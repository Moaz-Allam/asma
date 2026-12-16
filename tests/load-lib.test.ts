import { describe, expect, it } from 'vitest';

// @ts-expect-error: a plain .mjs script helper with no type declarations.
import { percentile, refuseProduction, sessionCookie, summarize, toMarkdown } from '../scripts/load-lib.mjs';

describe('the load check helpers (spec 0011-21 AC-5)', () => {
  it('refuses production, by site and by Supabase project', () => {
    expect(() => refuseProduction('https://aldebyani.vercel.app', 'https://staging-ref.supabase.co')).toThrow(
      /production/,
    );
    expect(() =>
      refuseProduction('https://www.aldebyanigroup.com', 'https://staging-ref.supabase.co'),
    ).toThrow(/production/);
    expect(() =>
      refuseProduction('https://staging.example.app', 'https://lrejqpcgsugjiijuakoq.supabase.co'),
    ).toThrow(/production/);
    expect(() =>
      refuseProduction('https://staging.example.app', 'https://staging-ref.supabase.co'),
    ).not.toThrow();
  });

  it('takes nearest rank percentiles', () => {
    expect(percentile([], 95)).toBe(0);
    expect(percentile([5], 95)).toBe(5);
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(hundred, 50)).toBe(50);
    expect(percentile(hundred, 95)).toBe(95);
    expect(percentile([300, 100, 200], 50)).toBe(200);
  });

  it('fails on a slow p95, a 5xx or a call with no answer, and passes a clean run', () => {
    const fast = Array.from({ length: 20 }, () => ({ op: 'feed', kind: 'action', ms: 120, status: 200 }));
    expect(summarize(fast).pass).toBe(true);
    const slow = [
      ...fast,
      ...Array.from({ length: 5 }, () => ({ op: 'feed', kind: 'action', ms: 1500, status: 200 })),
    ];
    expect(summarize(slow).failures).toEqual(['feed: p95 1500 ms is not under 1000 ms']);
    const broken = [
      ...fast,
      { op: 'apply', kind: 'action', ms: 90, status: 502 },
      { op: 'apply', kind: 'action', ms: 90, status: 0 },
    ];
    expect(summarize(broken).failures).toEqual([
      'apply: 1 server errors (5xx)',
      'apply: 1 calls got no answer',
    ]);
    // A refusal (4xx) is the app saying no, not a failure of the load check.
    expect(summarize([...fast, { op: 'apply', kind: 'action', ms: 90, status: 409 }]).pass).toBe(true);
  });

  it('writes Markdown with the verdict and one row per operation', () => {
    const result = summarize([{ op: 'landing', kind: 'page', ms: 210, status: 200 }]);
    const markdown = toMarkdown(result, {
      date: '2027-01-02',
      host: 'staging.example.app',
      vus: 50,
      minutes: 10,
      budgetMs: 1000,
    });
    expect(markdown).toContain('Verdict: **pass**');
    expect(markdown).toContain('| landing | page | 1 | 210 | 210 | 210 | 1 | 0 | 0 | 0 |');
  });

  it('builds the @supabase/ssr session cookie for the project ref', () => {
    const cookie = sessionCookie('https://abcref.supabase.co', { access_token: 't' });
    expect(cookie.startsWith('sb-abcref-auth-token=base64-')).toBe(true);
    const value = cookie.split('=base64-')[1] ?? '';
    expect(JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))).toEqual({ access_token: 't' });
  });
});
