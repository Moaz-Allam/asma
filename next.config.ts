// The build wrapper is the one Sentry import allowed outside lib/observability (spec 0004 AC-8).
import { withSentryConfig } from '@sentry/nextjs/config';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// Node's native TypeScript resolver loads this file: a relative import needs its `.ts` extension, and
// lib/deployment.ts stays free of dependencies and `@/` imports for the same reason.
import { appEnv, appRelease, assertDeploymentKeys, isCommitSha, isDeployment } from './lib/deployment.ts';
import { SECURITY_HEADERS } from './lib/security/headers.ts';

// Points next-intl at the per-request config (locale + messages).
const withNextIntl = createNextIntlPlugin('./lib/i18n/request.ts');

// The value of PHASE_PRODUCTION_BUILD in next/constants, written out so this file needs no CommonJS import.
const PHASE_PRODUCTION_BUILD = 'phase-production-build';

function config(phase: string): NextConfig {
  const env = { ...process.env, NEXT_PHASE: phase };
  // Spec 0004 AC-9: a deployment build without its keys stops here, naming each missing one. The boot
  // check is the same function, called from register() in instrumentation.ts.
  if (phase === PHASE_PRODUCTION_BUILD) assertDeploymentKeys(env, 'build');
  const deploymentBuild = phase === PHASE_PRODUCTION_BUILD && isDeployment(env);

  const nextConfig: NextConfig = {
    reactStrictMode: true,

    // Page speed (2026-12-20): `radix-ui` re-exports every primitive, and without this each page that used one
    // shipped all of them (Select, Toast, Tabs, ...). Next rewrites the imports to the one primitive used.
    experimental: {
      optimizePackageImports: ['radix-ui'],
      // Hostinger's build servers refuse the loopback connections Turbopack's default child-process workers use for
      // PostCSS, and Next.js turns worker threads off on Node 24.13.1+ over a Node bug that can only abort the build
      // (nodejs/node#65100). build:hostinger sets this flag to force worker threads; every other build is unchanged.
      ...(process.env.TURBOPACK_FORCE_WORKER_THREADS === '1'
        ? { turbopackPluginRuntimeStrategy: 'forceWorkerThreads' as const }
        : {}),
    },

    // A type error must fail the build. Silencing this is how a codebase with
    // `strict: true` quietly stops being strict.
    //
    // There is no `eslint` key here: Next.js 16 removed `next lint` and the
    // build-time ESLint integration with it. Lint runs as its own CI job
    // (`npm run lint`), which is stricter — it cannot be skipped by a build flag.
    typescript: { ignoreBuildErrors: false },

    // The browser cannot read VERCEL_ENV or VERCEL_GIT_COMMIT_SHA, so their derived names are inlined
    // at build: the environment (`production`, `preview`, `local`) and the release (full SHA or `local`)
    // that Sentry and PostHog tag every browser event with.
    env: {
      NEXT_PUBLIC_APP_ENV: appEnv(process.env),
      NEXT_PUBLIC_APP_RELEASE: appRelease(process.env),
    },

    // Static security headers on every response (spec 0004 AC-12). The Content Security Policy is per
    // request, with its nonce, in proxy.ts.
    async headers() {
      return [{ source: '/:path*', headers: [...SECURITY_HEADERS] }];
    },

    // One address per page for search engines (2026-12-20): www.<domain> answers with a permanent redirect to the bare
    // domain, path and query kept. Vercel did this at its edge; Hostinger serves both names from the same app.
    async redirects() {
      return [
        {
          source: '/:path*',
          has: [{ type: 'host', value: 'www\\.(?<bare>.+)' }],
          destination: 'https://:bare/:path*',
          permanent: true,
        },
      ];
    },

    // No rewrites: the telemetry paths /api/e, /api/a/* and /api/csp are our own Route Handlers, which
    // forward no visitor header and only for our own DSN or key (D83).
    // PostHog calls its endpoints with a trailing slash (/api/a/e/), which must reach the handler as a
    // POST, not a redirect; the cost is that /ar and /ar/ both answer.
    skipTrailingSlashRedirect: true,

    // Spec 0011-20 AC-6: the relay renders the service agreement PDF with pdfkit, loaded with Node's own require
    // (it reads files next to itself), and the vendored Noto Sans travels with the relay route's bundle.
    serverExternalPackages: ['pdfkit', 'fontkit'],
    outputFileTracingIncludes: {
      '/api/relay': ['./lib/agreements/fonts/**/*'],
    },
  };

  const release = appRelease(process.env);

  return withSentryConfig(withNextIntl(nextConfig), {
    // Org, project and region are constants (D62: EU). Vercel's Sentry integration may add SENTRY_ORG
    // and SENTRY_PROJECT; nothing reads them.
    org: 'aldebyani',
    project: 'aldebyani',
    sentryUrl: 'https://de.sentry.io',
    // A secret, read here only (lint enforced). Required on a deployment build (lib/deployment.ts).
    authToken: process.env.SENTRY_AUTH_TOKEN,
    telemetry: false,
    silent: !process.env.CI,

    // The release is the full commit SHA, the name Vercel's Sentry integration uses (AC-1). Only a
    // deployment build creates one.
    release: deploymentBuild && isCommitSha(release) ? { name: release } : { create: false },

    // No `tunnelRoute`: its rewrite forwards the visitor's headers and serves any Sentry org. The browser
    // SDK's `tunnel` option points at our own /api/e handler instead (lib/observability/client.ts, D83).

    // Source maps: on a deployment build they are uploaded, then deleted, and never served (AC-1). The
    // plugin only logs a failed upload by default; rethrowing makes it fail the build instead. Every
    // other build makes none: the plugin would otherwise pick up a local `.env.sentry-build-plugin`
    // token and upload a developer's build to the real project.
    widenClientFileUpload: true,
    sourcemaps: deploymentBuild ? { deleteSourcemapsAfterUpload: true } : { disable: true },
    errorHandler: (error) => {
      throw error;
    },
  });
}

// Exported as a plain object, resolved once, not as a function of the phase: Hostinger's Node.js build wraps
// next.config and drops a function export, which silently loses next-intl's plugin (every page then fails with
// "Couldn't find next-intl config file"). Only the build phase changes anything above, and `next build` is the one
// command that passes `build`, so Vercel, CI and local builds get the same config as before.
export default config(process.argv.includes('build') ? PHASE_PRODUCTION_BUILD : 'phase-production-server');
