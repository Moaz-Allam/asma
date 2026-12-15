import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { COMPANY, COMPANY_FIELDS, missingCompanyFields } from '@/lib/legal/company';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import tr from '@/messages/tr.json';

/** D235: the pages iyzico asks every merchant site for, in all three locales, and the company details they show. */

const PAGES = ['about', 'contact', 'terms', 'privacy', 'distanceSales', 'refunds'] as const;
const ROUTES = ['about', 'contact', 'terms', 'privacy', 'distance-sales', 'refunds'];
const CATALOGUES = { ar, en, tr };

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

  it('links the distance sales contract from the agreement tick before every payment', () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      expect(catalogue.Agreement.checkbox).toMatch(/<sales>[^<]+<\/sales>/);
    }
  });

  it('names a label for every company field in every locale', () => {
    for (const catalogue of Object.values(CATALOGUES)) {
      for (const field of COMPANY_FIELDS) expect(catalogue.Legal.company[field].trim()).not.toBe('');
    }
  });

  it('reports the company fields iyzico needs that are still empty', () => {
    expect(
      missingCompanyFields({
        ...COMPANY,
        tradeName: 'X A.Ş.',
        mersis: '1',
        address: 'a',
        kep: 'k',
        phone: 'p',
      }),
    ).toEqual([]);
    expect(missingCompanyFields({ ...COMPANY, tradeName: '  ', mersis: null })).toEqual(
      expect.arrayContaining(['tradeName', 'mersis']),
    );
  });
});
