import { afterEach, describe, expect, it, vi } from 'vitest';

import { landingJsonLd, serializeJsonLd } from '@/lib/seo/json-ld';

/** Spec 0005 AC-29, AC-30. Indexing is one switch, and a preview can never turn it on. */

const VALID_ENV = {
  NODE_ENV: 'test',
  APP_DEFAULT_LOCALE: 'ar',
  APP_SUPPORTED_LOCALES: 'ar,tr,en',
  NEXT_PUBLIC_SUPABASE_URL: 'https://ref.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
};

async function loadSite(env: Record<string, string>) {
  vi.resetModules();
  for (const [name, value] of Object.entries({ ...VALID_ENV, ...env })) vi.stubEnv(name, value);
  return import('@/lib/seo/site');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('indexable', () => {
  it.each([
    ['no address, not on Vercel', {}],
    ['no address on production', { VERCEL_ENV: 'production' }],
    ['an address on a preview', { APP_SITE_URL: 'https://aldebyani.com', VERCEL_ENV: 'preview' }],
    ['an address off Vercel', { APP_SITE_URL: 'https://aldebyani.com' }],
  ])('stays off with %s', async (_name, env) => {
    expect((await loadSite(env)).indexable()).toBe(false);
  });

  it('turns on with an address on production, with no code change', async () => {
    const site = await loadSite({ APP_SITE_URL: 'https://aldebyani.com', VERCEL_ENV: 'production' });
    expect(site.indexable()).toBe(true);
  });
});

describe('siteUrl', () => {
  it('prefers the configured address', async () => {
    const site = await loadSite({
      APP_SITE_URL: 'https://aldebyani.com',
      VERCEL_PROJECT_PRODUCTION_URL: 'aldebyani.vercel.app',
    });
    expect(site.siteUrl()).toBe('https://aldebyani.com');
  });

  it('then the production address on Vercel, then localhost', async () => {
    const site = await loadSite({ VERCEL_PROJECT_PRODUCTION_URL: 'aldebyani.vercel.app' });
    expect(site.siteUrl()).toBe('https://aldebyani.vercel.app');
    vi.unstubAllEnvs();
    expect((await loadSite({})).siteUrl()).toBe('http://localhost:3000');
  });

  it.each(['http://aldebyani.com', 'https://aldebyani.com/', 'aldebyani.com'])(
    'refuses %s as a site address',
    async (value) => {
      const site = await loadSite({ APP_SITE_URL: value });
      expect(() => site.siteUrl()).toThrow(/APP_SITE_URL/);
    },
  );
});

describe('legal pages and alternates', () => {
  it('holds the legal pages out of search until a lawyer has reviewed them (B10, D235)', async () => {
    const site = await loadSite({});
    expect(site.legalPageIsFinal('terms')).toBe(false);
    expect(site.legalPageIsFinal('privacy')).toBe(false);
  });

  it('lists the Contact page, which carries no noindex, but no legal text yet', async () => {
    const site = await loadSite({});
    expect(site.publicPageListed('contact')).toBe(true);
    expect(site.publicPageListed('terms')).toBe(false);
  });

  it('names the three locales and x-default', async () => {
    const site = await loadSite({});
    expect(site.languageAlternates('')).toEqual({ ar: '/ar', tr: '/tr', en: '/en', 'x-default': '/' });
  });
});

describe('the structured data', () => {
  const blocks = landingJsonLd({
    url: 'https://aldebyani.com',
    locale: 'en',
    name: 'Aldebyani',
    description: 'Home services',
    serviceName: 'Home cleaning',
    regions: [{ code: 'TR', dialCode: '+90', supportWhatsapp: null }],
    faqs: [{ question: 'Who sets the price?', answer: 'The platform.' }],
  });

  it('has the four blocks', () => {
    expect(blocks.map((block) => block['@type'])).toEqual(['Organization', 'WebSite', 'Service', 'FAQPage']);
  });

  it('serves the live regions, by name', () => {
    expect(blocks[2]?.areaServed).toEqual([{ '@type': 'Country', name: 'Türkiye' }]);
  });

  it('makes no rating or price claim (B7)', () => {
    const text = JSON.stringify(blocks);
    expect(text).not.toMatch(/aggregateRating|"price"|offers/i);
  });

  it('cannot close its own script tag', () => {
    expect(serializeJsonLd({ a: '</script><script>alert(1)</script>' })).not.toContain('<');
  });
});

describe('the business details in the structured data', () => {
  const [organization] = landingJsonLd({
    url: 'https://aldebyani.com',
    locale: 'en',
    name: 'Aldebyani',
    description: 'Home services',
    serviceName: 'Home cleaning',
    regions: [],
    faqs: [],
  });

  it('carries the contact details the footer and Contact page show', () => {
    expect(organization?.telephone).toMatch(/^\+90/);
    expect(organization?.email).toContain('@');
    expect(organization?.address).toMatchObject({ '@type': 'PostalAddress', addressCountry: 'TR' });
  });

  it('links only full https social pages', () => {
    const sameAs = organization?.sameAs as string[];
    expect(sameAs.length).toBeGreaterThan(0);
    for (const href of sameAs) expect(href).toMatch(/^https:\/\//);
  });

  it('never throws on a malformed locale from a bot', () => {
    expect(() =>
      landingJsonLd({
        url: 'https://aldebyani.com',
        locale: 'wp_login.php',
        name: 'Aldebyani',
        description: 'Home services',
        serviceName: 'Home cleaning',
        regions: [{ code: 'TR', dialCode: '+90', supportWhatsapp: null }],
        faqs: [],
      }),
    ).not.toThrow();
  });
});

describe('the rules for AI crawlers', () => {
  async function loadAi() {
    vi.resetModules();
    for (const [name, value] of Object.entries(VALID_ENV)) vi.stubEnv(name, value);
    vi.doMock('@/lib/region/public', () => ({
      getPublicRegions: async () => [{ code: 'TR', dialCode: '+90', supportWhatsapp: null }],
    }));
    return import('@/lib/seo/ai');
  }

  it('disallows everything until the site may be indexed', async () => {
    const ai = await loadAi();
    expect(ai.robotsText(false, 'https://aldebyani.com')).toBe('User-agent: *\nDisallow: /\n');
  });

  it('names the AI crawlers, signals the allowed uses and keeps private pages out', async () => {
    const ai = await loadAi();
    const text = ai.robotsText(true, 'https://aldebyani.com');
    expect(text).toMatch(/^User-agent: GPTBot$/m);
    expect(text).toMatch(/^User-agent: \*$/m);
    expect(text).toMatch(/^Content-Signal: search=yes, ai-input=yes, ai-train=yes$/m);
    expect(text).toMatch(/^Disallow: \/\*\/admin$/m);
    expect(text).toMatch(/^Sitemap: https:\/\/aldebyani\.com\/sitemap\.xml$/m);
  });

  it('summarises the business with links to the three home pages and none still held back', async () => {
    const ai = await loadAi();
    const text = await ai.llmsText('https://aldebyani.com');
    expect(text.startsWith('# ')).toBe(true);
    for (const locale of ['ar', 'tr', 'en']) expect(text).toContain(`(https://aldebyani.com/${locale})`);
    expect(text).toContain('Türkiye');
    expect(text).not.toContain('/terms');
    expect(text).toContain('https://aldebyani.com/en/contact');
    expect(text).toContain('/llms-full.txt');
  });

  it('gives the questions and answers in every language in the full text', async () => {
    const ai = await loadAi();
    const text = await ai.llmsFullText('https://aldebyani.com');
    expect(text).toContain('## العربية');
    expect(text).toContain('## Türkçe');
    expect(text).toContain('## English');
    expect(text.match(/^### /gm)?.length).toBe(21);
  });
});
