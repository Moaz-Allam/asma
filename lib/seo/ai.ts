import 'server-only';

import { COMPANY, socialLinks } from '@/lib/legal/company';
import { LOCALES } from '@/lib/i18n/direction';
import { getPublicRegions } from '@/lib/region/public';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import tr from '@/messages/tr.json';

import { publicPageListed, siteUrl } from './site';

/**
 * What AI search tools read about the business: `robots.txt` rules for their crawlers and the
 * `llms.txt` summaries (llmstxt.org). Built from the same messages and company details the public pages
 * show, so nothing here says more than the site does. Pages still held out of search are never listed.
 */

const MESSAGES = { ar, tr, en } as const;
type Locale = keyof typeof MESSAGES;

/** The crawlers of AI search and assistants, named so the rules for them are explicit. */
export const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'Bingbot',
] as const;

/** contentsignals.org: the content may be used for search, for AI answers and for training. */
export const CONTENT_SIGNAL = 'search=yes, ai-input=yes, ai-train=yes';

/** Paths only a signed in user may open, or machine endpoints: never crawled. */
export const PRIVATE_PATHS = [
  '/api/',
  '/*/requests',
  '/*/provider',
  '/*/admin',
  '/*/account',
  '/*/login',
  '/*/onboarding',
] as const;

export function robotsText(indexable: boolean, base: string): string {
  if (!indexable) return 'User-agent: *\nDisallow: /\n';
  const agents = [...AI_CRAWLERS, '*'].map((agent) => `User-agent: ${agent}`);
  return [
    ...agents,
    `Content-Signal: ${CONTENT_SIGNAL}`,
    'Allow: /',
    ...PRIVATE_PATHS.map((path) => `Disallow: ${path}`),
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

const LANGUAGE_NAME: Readonly<Record<Locale, string>> = { ar: 'العربية', tr: 'Türkçe', en: 'English' };

const LEGAL = [
  ['/about', 'about'],
  ['/contact', 'contact'],
  ['/terms', 'terms'],
  ['/privacy', 'privacy'],
  ['/distance-sales', 'distanceSales'],
  ['/refunds', 'refunds'],
] as const;

function steps(locale: Locale): string[] {
  const l = MESSAGES[locale].Landing;
  return [
    `${l.step1Title}: ${l.step1Body}`,
    `${l.step2Title}: ${l.step2Body}`,
    `${l.step3Title}: ${l.step3Body}`,
    `${l.step4Title}: ${l.step4Body}`,
  ];
}

const FAQ_KEYS = ['price', 'pay', 'data', 'contact', 'unhappy', 'cancel', 'provider'] as const;

function faqs(locale: Locale): string[] {
  const faq = MESSAGES[locale].Landing.faq as Record<string, string>;
  return FAQ_KEYS.flatMap((key) => {
    const q = faq[`${key}Q`];
    const a = faq[`${key}A`];
    return q && a ? [`### ${q}`, '', a, ''] : [];
  });
}

async function countries(): Promise<string[]> {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const iso: Readonly<Record<string, string>> = { TR: 'TR', KSA: 'SA' };
  return (await getPublicRegions()).map((region) => names.of(iso[region.code] ?? region.code) ?? region.code);
}

function contactLines(): string[] {
  return [
    ...(COMPANY.email ? [`- Email: ${COMPANY.email}`] : []),
    ...(COMPANY.phone ? [`- Phone: ${COMPANY.phone}`] : []),
    ...(COMPANY.address ? [`- Address: ${COMPANY.address}`] : []),
    ...socialLinks().map(({ network, href }) => `- ${en.Footer.social[network]}: ${href}`),
  ];
}

function pageLinks(base: string): string[] {
  const home = LOCALES.map(
    (locale) =>
      `- [${MESSAGES[locale].Seo.title} (${LANGUAGE_NAME[locale]})](${base}/${locale}): ${MESSAGES[locale].Seo.description}`,
  );
  const legal = LEGAL.flatMap(([path, page]) =>
    publicPageListed(page) ? [`- [${en.Legal.pages[page].title}](${base}/en${path})`] : [],
  );
  return [...home, ...legal];
}

/** The short summary at /llms.txt, in English with links to every language. */
export async function llmsText(base: string = siteUrl()): Promise<string> {
  const served = await countries();
  return [
    `# ${en.Seo.title.split(' | ')[0]}`,
    '',
    `> ${en.Seo.description}`,
    '',
    en.Footer.tagline,
    ...(served.length ? ['', `Serves: ${served.join(', ')}. Languages: Arabic, Turkish and English.`] : []),
    '',
    '## Pages',
    '',
    ...pageLinks(base),
    '',
    '## How it works',
    '',
    ...steps('en').map((step) => `- ${step}`),
    '',
    '## Contact',
    '',
    ...contactLines(),
    '',
    '## Optional',
    '',
    `- [Full details and questions in Arabic, Turkish and English](${base}/llms-full.txt)`,
    '',
  ].join('\n');
}

/** The full text at /llms-full.txt: how it works and the questions and answers, in each language. */
export async function llmsFullText(base: string = siteUrl()): Promise<string> {
  const head = await llmsText(base);
  const sections = LOCALES.flatMap((locale) => {
    const m = MESSAGES[locale];
    return [
      `## ${LANGUAGE_NAME[locale]}: ${m.Seo.title}`,
      '',
      `${m.Seo.description}`,
      '',
      `Page: ${base}/${locale}`,
      '',
      ...steps(locale).map((step) => `- ${step}`),
      '',
      ...faqs(locale),
    ];
  });
  return [head.trimEnd(), '', ...sections].join('\n');
}
