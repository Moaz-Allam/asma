import { describe, expect, it } from 'vitest';

import {
  appEnv,
  appRelease,
  assertDeploymentKeys,
  isCommitSha,
  isDeployment,
  missingDeploymentKeys,
  parseEuSentryDsn,
  supabaseRefOf,
} from '@/lib/deployment';

/**
 * Spec 0004 AC-9 (D71): a deployment refuses to build or boot without its keys, and "deployment" must
 * never be decided wrongly. Too narrow, and a preview ships blind (no errors, no analytics); too wide,
 * and every local build fails for keys nobody needs. Tests first: this is the gate the rest of 00b
 * stands on.
 */

const SHA = '0123456789abcdef0123456789abcdef01234567';

describe('isDeployment: the environment matrix', () => {
  it.each([
    ['on Vercel, whatever NODE_ENV says', { VERCEL: '1', NODE_ENV: 'development' }, true],
    ['a production build or server', { NODE_ENV: 'production' }, true],
    ['the build phase even before NODE_ENV is set', { NEXT_PHASE: 'phase-production-build' }, true],
    ['the production server phase', { NEXT_PHASE: 'phase-production-server' }, true],
    [
      'a production build marked local only (CI build, e2e)',
      { NODE_ENV: 'production', APP_LOCAL_ONLY: '1' },
      false,
    ],
    ['next dev', { NODE_ENV: 'development' }, false],
    ['the dev server phase', { NEXT_PHASE: 'phase-development-server' }, false],
    ['vitest', { NODE_ENV: 'test' }, false],
    ['an empty environment', {}, false],
  ])('%s', (_name, env, expected) => {
    expect(isDeployment(env)).toBe(expected);
  });

  it('counts only exactly 1 as local only: any other value stays a deployment (fail closed)', () => {
    expect(isDeployment({ NODE_ENV: 'production', APP_LOCAL_ONLY: 'true' })).toBe(true);
    expect(isDeployment({ NODE_ENV: 'production', APP_LOCAL_ONLY: 'yes' })).toBe(true);
    expect(isDeployment({ NODE_ENV: 'production', APP_LOCAL_ONLY: ' 1' })).toBe(true);
  });

  it('treats an empty value as unset, like lib/env.ts does', () => {
    expect(isDeployment({ NODE_ENV: 'production', APP_LOCAL_ONLY: '' })).toBe(true);
    expect(isDeployment({ VERCEL: '1', APP_LOCAL_ONLY: '' })).toBe(true);
    expect(isDeployment({ VERCEL: '', NODE_ENV: 'development' })).toBe(false);
  });

  it('refuses APP_LOCAL_ONLY on Vercel: it would switch the key checks off on a real deployment', () => {
    expect(() => isDeployment({ VERCEL: '1', APP_LOCAL_ONLY: '1' })).toThrow(/APP_LOCAL_ONLY/);
    expect(() => isDeployment({ VERCEL: '1', APP_LOCAL_ONLY: 'true' })).toThrow(/APP_LOCAL_ONLY/);
  });
});

describe('missingDeploymentKeys: what a deployment needs, per phase', () => {
  it('a Vercel build needs the full commit SHA (the release name)', () => {
    expect(missingDeploymentKeys({ VERCEL: '1' }, 'build')).toContain('VERCEL_GIT_COMMIT_SHA');
    expect(missingDeploymentKeys({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: 'abc123' }, 'build')).toContain(
      'VERCEL_GIT_COMMIT_SHA',
    );
    expect(missingDeploymentKeys({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: SHA }, 'build')).not.toContain(
      'VERCEL_GIT_COMMIT_SHA',
    );
  });

  it('a build off Vercel or a boot never asks for the commit SHA', () => {
    expect(missingDeploymentKeys({ NODE_ENV: 'production' }, 'build')).not.toContain('VERCEL_GIT_COMMIT_SHA');
    expect(missingDeploymentKeys({ VERCEL: '1' }, 'runtime')).not.toContain('VERCEL_GIT_COMMIT_SHA');
  });
});

const DSN = 'https://examplepublickey@o4507000000000000.ingest.de.sentry.io/4507000000000001';

describe('the Sentry keys (task 5): an EU DSN on build and boot, the auth token on build only', () => {
  const full = {
    VERCEL: '1',
    VERCEL_GIT_COMMIT_SHA: SHA,
    NEXT_PUBLIC_SENTRY_DSN: DSN,
    SENTRY_AUTH_TOKEN: 'sntrys_x',
  };

  it('a complete Vercel build lacks no Sentry key', () => {
    const missing = missingDeploymentKeys(full, 'build');
    expect(missing).not.toContain('NEXT_PUBLIC_SENTRY_DSN');
    expect(missing).not.toContain('SENTRY_AUTH_TOKEN');
    expect(missing).not.toContain('VERCEL_GIT_COMMIT_SHA');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['in the US region', 'https://key@o1.ingest.us.sentry.io/2'],
    ['on the bare sentry.io host', 'https://key@o1.ingest.sentry.io/2'],
    ['on a non ingest de host', 'https://key@o1.de.sentry.io/2'],
    ['plain http', 'http://key@o1.ingest.de.sentry.io/2'],
    ['without a public key', 'https://o1.ingest.de.sentry.io/2'],
    ['with a non numeric project', 'https://key@o1.ingest.de.sentry.io/abc'],
    ['a look alike host', 'https://key@evil.example/o1.ingest.de.sentry.io/2'],
    ['a suffix trick', 'https://key@o1.ingest.de.sentry.io.evil.example/2'],
    ['not a URL', 'nonsense'],
  ])('refuses a DSN that is %s, at build and at boot', (_name, dsn) => {
    const env = { ...full, NEXT_PUBLIC_SENTRY_DSN: dsn };
    expect(missingDeploymentKeys(env, 'build')).toContain('NEXT_PUBLIC_SENTRY_DSN');
    expect(missingDeploymentKeys(env, 'runtime')).toContain('NEXT_PUBLIC_SENTRY_DSN');
  });

  it('asks for the auth token at build only', () => {
    const { SENTRY_AUTH_TOKEN: _omitted, ...withoutToken } = full;
    expect(missingDeploymentKeys(withoutToken, 'build')).toContain('SENTRY_AUTH_TOKEN');
    expect(missingDeploymentKeys(withoutToken, 'runtime')).not.toContain('SENTRY_AUTH_TOKEN');
  });

  it('parses the DSN into the parts the CSP report endpoint needs', () => {
    expect(parseEuSentryDsn(DSN)).toEqual({
      publicKey: 'examplepublickey',
      host: 'o4507000000000000.ingest.de.sentry.io',
      projectId: '4507000000000001',
    });
    expect(parseEuSentryDsn('https://key@o1.ingest.us.sentry.io/2')).toBeNull();
  });
});

describe('the PostHog key (task 10): a project key on build and boot', () => {
  const full = {
    VERCEL: '1',
    VERCEL_GIT_COMMIT_SHA: SHA,
    NEXT_PUBLIC_SENTRY_DSN: DSN,
    SENTRY_AUTH_TOKEN: 'sntrys_x',
    NEXT_PUBLIC_POSTHOG_KEY: 'phc_exampleprojectkey',
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: '0x4AAAAAAAexample',
  };

  it('a complete deployment lacks nothing, at build or at boot', () => {
    expect(missingDeploymentKeys(full, 'build')).toEqual([]);
    expect(missingDeploymentKeys(full, 'runtime')).toEqual([]);
  });

  it.each([
    ['missing', undefined],
    ['a personal API key, which must never be public', 'phx_examplepersonalkey'],
    ['just the prefix', 'phc_'],
    ['something else', 'abc'],
  ])('refuses a key that is %s', (_name, key) => {
    const env = { ...full, NEXT_PUBLIC_POSTHOG_KEY: key };
    expect(missingDeploymentKeys(env, 'build')).toEqual(['NEXT_PUBLIC_POSTHOG_KEY']);
    expect(missingDeploymentKeys(env, 'runtime')).toEqual(['NEXT_PUBLIC_POSTHOG_KEY']);
  });
});

describe('assertDeploymentKeys: refuse with a message naming each variable', () => {
  it('throws on a deployment that lacks a key, naming it and the phase', () => {
    expect(() => assertDeploymentKeys({ VERCEL: '1' }, 'build')).toThrow(/build[\s\S]*VERCEL_GIT_COMMIT_SHA/);
  });

  it('does nothing off a deployment, even with every key missing', () => {
    expect(() => assertDeploymentKeys({ NODE_ENV: 'development' }, 'build')).not.toThrow();
    expect(() =>
      assertDeploymentKeys({ NODE_ENV: 'production', APP_LOCAL_ONLY: '1' }, 'runtime'),
    ).not.toThrow();
  });

  it('carries the Vercel plus APP_LOCAL_ONLY refusal through', () => {
    expect(() => assertDeploymentKeys({ VERCEL: '1', APP_LOCAL_ONLY: '1' }, 'runtime')).toThrow(
      /APP_LOCAL_ONLY/,
    );
  });

  it('never echoes a value into the message, only names', () => {
    const secretish = 'sntrys_do_not_print_me';
    try {
      assertDeploymentKeys({ VERCEL: '1', VERCEL_GIT_COMMIT_SHA: secretish }, 'build');
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(String(error)).not.toContain(secretish);
    }
  });
});

describe('appEnv and appRelease: the environment and release names (AC-1)', () => {
  it.each([
    [{ VERCEL_ENV: 'production' }, 'production'],
    [{ VERCEL_ENV: 'preview' }, 'preview'],
    [{ VERCEL_ENV: 'development' }, 'local'],
    [{}, 'local'],
  ])('%j → %s', (env, expected) => {
    expect(appEnv(env)).toBe(expected);
  });

  it('names the release by the full commit SHA, else local', () => {
    expect(appRelease({ VERCEL_GIT_COMMIT_SHA: SHA })).toBe(SHA);
    expect(appRelease({ VERCEL_GIT_COMMIT_SHA: 'abc123' })).toBe('local');
    expect(appRelease({})).toBe('local');
  });

  it('accepts only a full lowercase 40 character SHA', () => {
    expect(isCommitSha(SHA)).toBe(true);
    expect(isCommitSha(SHA.toUpperCase())).toBe(false);
    expect(isCommitSha(SHA.slice(0, 7))).toBe(false);
    expect(isCommitSha(`${SHA}0`)).toBe(false);
  });
});

describe('the Supabase project by deployment (spec 0011-21 AC-2)', () => {
  const PROD = 'productionrefaaaaaaa';
  const STAGING = 'abcdefghijabcdefghij';
  const url = (ref: string) => `https://${ref}.supabase.co`;
  const refs = { SUPABASE_PRODUCTION_REF: PROD, SUPABASE_STAGING_REF: STAGING };
  const on = (VERCEL_ENV: string, extra: Record<string, string>) => ({ VERCEL: '1', VERCEL_ENV, ...extra });

  it('reads the ref of a hosted project URL only', () => {
    expect(supabaseRefOf(url(PROD))).toBe(PROD);
    expect(supabaseRefOf('http://127.0.0.1:54321')).toBeNull();
    expect(supabaseRefOf(`http://${PROD}.supabase.co`)).toBeNull();
    expect(supabaseRefOf(`https://${PROD}.supabase.co.evil.example`)).toBeNull();
    expect(supabaseRefOf('not a url')).toBeNull();
  });

  it('refuses production on the staging project and a preview on the production project', () => {
    for (const phase of ['build', 'runtime'] as const) {
      expect(
        missingDeploymentKeys(on('production', { ...refs, NEXT_PUBLIC_SUPABASE_URL: url(STAGING) }), phase),
      ).toContain('NEXT_PUBLIC_SUPABASE_URL');
      expect(
        missingDeploymentKeys(on('preview', { ...refs, NEXT_PUBLIC_SUPABASE_URL: url(PROD) }), phase),
      ).toContain('NEXT_PUBLIC_SUPABASE_URL');
      expect(
        missingDeploymentKeys(on('production', { ...refs, NEXT_PUBLIC_SUPABASE_URL: url(PROD) }), phase),
      ).not.toContain('NEXT_PUBLIC_SUPABASE_URL');
      expect(
        missingDeploymentKeys(on('preview', { ...refs, NEXT_PUBLIC_SUPABASE_URL: url(STAGING) }), phase),
      ).not.toContain('NEXT_PUBLIC_SUPABASE_URL');
    }
  });

  it('stays off while the refs are unset (the shared pre launch project, R4)', () => {
    expect(
      missingDeploymentKeys(on('preview', { NEXT_PUBLIC_SUPABASE_URL: url(PROD) }), 'runtime'),
    ).not.toContain('NEXT_PUBLIC_SUPABASE_URL');
  });

  it('refuses a malformed ref, and the same ref for both', () => {
    expect(missingDeploymentKeys(on('preview', { SUPABASE_STAGING_REF: 'Short' }), 'runtime')).toContain(
      'SUPABASE_STAGING_REF',
    );
    expect(
      missingDeploymentKeys(
        on('preview', { SUPABASE_STAGING_REF: PROD, SUPABASE_PRODUCTION_REF: PROD }),
        'runtime',
      ),
    ).toContain('SUPABASE_PRODUCTION_REF');
  });
});
