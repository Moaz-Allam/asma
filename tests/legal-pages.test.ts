import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  COMPANY,
  COMPANY_FIELDS,
  missingCompanyFields,
  SOCIAL_NETWORKS,
  socialLinks,
} from '@/lib/legal/company';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import tr from '@/messages/tr.json';

/** D235: the pages iyzico asks every merchant site for, in all three locales, and the company details they show. */

const PAGES = ['about', 'contact', 'terms', 'privacy', 'distanceSales', 'refunds'] as const;
const ROUTES = ['about', 'contact', 'terms', 'privacy', 'distance-sales', 'refunds'];
const CATALOGUES = { ar, en, tr };
const NO_SOCIAL = Object.fromEntries(SOCIAL_NETWORKS.map((network) => [network, null])) as Record<
  (typeof SOCIAL_NETWORKS)[number],
  string | null
>;

type Section = Record<string, string>;

function shape(locale: keyof typeof CATALOGUES) {
  return PAGES.map((page) => {
    const sections = CATALOGUES[locale].Legal.pages[page].sections as Record<string, Section>;
    return [page, Object.entries(sections).map(([key, section]) => [key, Object.keys(section)])];
  });
}

describe('legal pages (D235)', () => {
  it('has a route for every page', () => {
    for (const route of ROUTES) {
      const file = join(process.cwd(), 'app', '[locale]', '(public)', route, 'page.tsx');
      expect(readFileSync(file, 'utf8')).toContain('LegalDocument');
    }
  });

  it('has the same sections, paragraphs and items in ar, tr and en', () => {
    expect(shape('ar')).toEqual(shape('tr'));
    expect(shape('en')).toEqual(shape('tr'));
  });

  it('has a title, an intro and no empty text on every page', () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      for (const page of PAGES) {
        const text = JSON.stringify(catalogue.Legal.pages[page]);
        expect(catalogue.Legal.pages[page].title.trim()).not.toBe('');
        expect(catalogue.Legal.pages[page].intro.trim()).not.toBe('');
        expect(text).not.toContain('""');
        expect(text).not.toContain('[draft]');
      }
    }
  });

  it('states the rules that never bend the same way in the binding Turkish text', () => {
    const terms = JSON.stringify(tr.Legal.pages.terms);
    const refunds = JSON.stringify(tr.Legal.pages.refunds);
    // Rule 9: the job price is cash between the parties and never passes through the platform.
    expect(terms).toContain('nakit');
    expect(terms).toContain('aktarmaz');
    // Rule 2: contact details open only when both fees are paid.
    expect(terms).toContain('birlikte ödendiğinde');
    // The lifecycle: automatic refund before the reveal, none after it without review.
    expect(refunds).toContain('kendiliğinden iade edilir');
    expect(refunds).toContain('24 saat');
  });

  it('links the distance sales contract from the customer tick only; a provider is not the buyer', () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      expect(catalogue.Agreement.checkbox).toMatch(/<sales>[^<]+<\/sales>/);
      expect(catalogue.Agreement.checkboxProvider).not.toContain('<sales>');
      expect(catalogue.Agreement.checkboxProvider).toMatch(/<agreement>[^<]+<\/agreement>/);
    }
    const payButton = readFileSync(
      join(process.cwd(), 'components', 'features', 'payments', 'PayButton.tsx'),
      'utf8',
    );
    expect(payButton).toContain("payer={target.kind === 'commission' ? 'customer' : 'provider'}");
    const offers = readFileSync(
      join(process.cwd(), 'components', 'features', 'requests', 'OfferList.tsx'),
      'utf8',
    );
    expect(offers).toContain('payer="customer"');
  });

  it('asks the customer to request immediate performance in the tick (Yönetmelik m.15/1(ğ))', () => {
    expect(tr.Agreement.checkbox).toContain('hemen ifa edilmesini istiyorum');
    expect(JSON.stringify(tr.Legal.pages.distanceSales)).toContain('on dört gün');
  });

  it('names a label for every company field in every locale', () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      for (const field of COMPANY_FIELDS) expect(catalogue.Legal.company[field].trim()).not.toBe('');
    }
  });

  it('reports the company fields iyzico needs that are still empty', () => {
    const filled = { ...COMPANY, tradeName: 'X A.Ş.', mersis: '1', address: 'a', kep: 'k', phone: 'p' };
    expect(missingCompanyFields(filled, 'company')).toEqual([]);
    expect(missingCompanyFields({ ...filled, tradeName: '  ', mersis: null }, 'company')).toEqual(
      expect.arrayContaining(['tradeName', 'mersis']),
    );
  });

  it('asks a sole proprietor for the tax office and tax number in place of MERSİS', () => {
    const filled = { ...COMPANY, taxOffice: 'o', taxNumber: '1', address: 'a', kep: 'k', mersis: null };
    expect(missingCompanyFields(filled, 'sole_proprietor')).toEqual([]);
    expect(missingCompanyFields({ ...filled, taxNumber: null }, 'sole_proprietor')).toEqual(['taxNumber']);
  });

  it('holds only the details a merchant shows: never a personal identity number', () => {
    for (const value of Object.values(COMPANY)) expect(value ?? '').not.toMatch(/\b\d{11}\b/);
  });

  it('shows only full https social pages, in order, and names each network in every locale', () => {
    for (const { href } of socialLinks())
      expect(href).toMatch(/^https:\/\/www\.(instagram|facebook|tiktok)\.com\//);
    expect(
      socialLinks({
        ...NO_SOCIAL,
        instagram: ' https://instagram.com/aldebyani ',
        facebook: 'http://facebook.com/x',
        x: 'javascript:alert(1)',
        linkedin: 'https://linkedin.com/company/x',
      }),
    ).toEqual([
      { network: 'instagram', href: 'https://instagram.com/aldebyani' },
      { network: 'linkedin', href: 'https://linkedin.com/company/x' },
    ]);
    for (const catalogue of Object.values(CATALOGUES)) {
      for (const network of SOCIAL_NETWORKS) expect(catalogue.Footer.social[network]).toBeTruthy();
    }
  });

  it('keeps the language switcher out of the footer; it lives in the header menu', () => {
    const footer = readFileSync(join(process.cwd(), 'components', 'layout', 'SiteFooter.tsx'), 'utf8');
    expect(footer).not.toContain('LocaleSwitcher');
    const menu = readFileSync(join(process.cwd(), 'components', 'layout', 'PublicMenu.tsx'), 'utf8');
    expect(menu).toContain('<LocaleSwitcher');
  });
});
