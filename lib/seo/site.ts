import 'server-only';

import { appEnv } from '@/lib/deployment';
import { getEnv } from '@/lib/env';
import { LOCALES } from '@/lib/i18n/direction';
import { LEGAL_REVIEWED } from '@/lib/legal/review';
import en from '@/messages/en.json';

/**
 * Where the site lives, and whether search engines may see it (spec 0005 AC-29, AC-30). Indexing is one
 * switch: `APP_SITE_URL` set, on production. An empty value or any preview says `noindex` everywhere, the
 * sitemap is empty and `robots.txt` disallows all, so no code changes on launch day.
 */

export function siteUrl(): string {
  const configured = getEnv().APP_SITE_URL;
  if (configured) return configured;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : 'http://localhost:3000';
}

export function indexable(): boolean {
  return Boolean(getEnv().APP_SITE_URL) && appEnv(process.env) === 'production';
}

/** When the public pages last changed, for the sitemap's lastmod. Move it on when their content changes. */
export const CONTENT_UPDATED = '2026-12-20';

/** A legal page stays out of search until a lawyer has reviewed the texts (B10) and while any text is a draft (D100, D235). */
export function legalPageIsFinal(page: keyof typeof en.Legal.pages): boolean {
  return LEGAL_REVIEWED && !JSON.stringify(en.Legal.pages[page]).includes('[draft]');
}

/**
 * Whether a public page belongs in the sitemap and llms.txt. Contact carries no noindex (it holds the company details
 * and support line, not legal text), so it is listed now; the legal texts wait for the lawyer.
 */
export function publicPageListed(page: keyof typeof en.Legal.pages): boolean {
  return page === 'contact' || legalPageIsFinal(page);
}

/** `hreflang` for one public path: the three locales, and `x-default` on the bare path (D19). */
export function languageAlternates(path: string): Record<string, string> {
  const entries = LOCALES.map((locale) => [locale, `/${locale}${path}`]);
  return { ...Object.fromEntries(entries), 'x-default': path === '' ? '/' : path };
}
