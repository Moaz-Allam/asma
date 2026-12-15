import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { COMPANY, COMPANY_FIELDS } from '@/lib/legal/company';
import { Link } from '@/lib/i18n/navigation';

export type LegalPage = 'about' | 'contact' | 'terms' | 'privacy' | 'distanceSales' | 'refunds';

/** A section in the catalogue: `heading`, paragraphs `p01`, `p02`, … and list items `i01`, `i02`, … in order. */
type Section = Record<string, string> & { heading: string };

function parts(section: Section, prefix: 'p' | 'i'): string[] {
  return Object.keys(section)
    .filter((key) => key.startsWith(prefix))
    .sort()
    .map((key) => section[key] ?? '');
}

/**
 * One legal or company page (D235): the title, the date, the company block where the text refers to it, then the
 * sections from `Legal.pages.<page>` in the reader's locale. Turkish is binding; the other locales say so.
 */
export async function LegalDocument({
  page,
  locale,
  showCompany = false,
  children,
}: {
  page: LegalPage;
  locale: string;
  showCompany?: boolean;
  children?: ReactNode;
}) {
  const t = await getTranslations('Legal');
  const sections = Object.values(t.raw(`pages.${page}.sections`) as Record<string, Section>).map(
    (section) => ({
      heading: section.heading,
      paragraphs: parts(section, 'p'),
      items: parts(section, 'i'),
    }),
  );

  return (
    <div className="flex flex-col gap-6 pt-4 pb-8 lg:pt-6.5">
      <PageHeader title={t(`pages.${page}.title`)} intro={t(`pages.${page}.intro`)} />
      <article className="flex max-w-4xl flex-col gap-6 rounded-panel border-2 border-border bg-surface-secondary p-6.5 lg:p-9">
        <p className="text-body-s text-text-secondary">
          {t('updated', { date: t('updatedDate') })}
          {locale === 'tr' ? null : <span className="block">{t('translationNote')}</span>}
        </p>
        {showCompany ? <CompanyDetails /> : null}
        {children}
        {sections.map((section) => (
          <section key={section.heading} className="flex flex-col gap-3">
            <h2 className="font-display text-subhead text-text-primary">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph} className="max-w-88ch text-body leading-relaxed text-text-primary">
                {paragraph}
              </p>
            ))}
            {section.items.length > 0 ? (
              <ul className="flex max-w-88ch list-disc flex-col gap-2 ps-6 text-body leading-relaxed text-text-primary">
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        <div className="pt-2">
          <Button asChild variant="white">
            <Link href="/">{t('backHome')}</Link>
          </Button>
        </div>
      </article>
    </div>
  );
}

/** The company's details, only the ones the owner has filled in (`lib/legal/company.ts`). */
export async function CompanyDetails() {
  const t = await getTranslations('Legal');
  const rows = COMPANY_FIELDS.flatMap((field) => {
    const value = COMPANY[field];
    return value ? [{ field, value }] : [];
  });

  return (
    <section
      aria-labelledby="company-details"
      className="flex flex-col gap-3 rounded-card border-2 border-border bg-surface p-5"
    >
      <h2 id="company-details" className="font-display text-subhead text-text-primary">
        {t('companyTitle')}
      </h2>
      <dl className="grid gap-x-6 gap-y-2 text-body sm:grid-cols-[max-content_1fr]">
        {rows.map(({ field, value }) => (
          <div key={field} className="contents">
            <dt className="text-text-secondary">{t(`company.${field}`)}</dt>
            <dd className="text-text-primary">
              {field === 'email' ? (
                <a href={`mailto:${value}`} className="text-link underline underline-offset-4" dir="ltr">
                  {value}
                </a>
              ) : field === 'phone' ? (
                <a
                  href={`tel:${value.replace(/\s/g, '')}`}
                  className="text-link underline underline-offset-4"
                  dir="ltr"
                >
                  {value}
                </a>
              ) : field === 'kep' || field === 'mersis' || field === 'taxNumber' ? (
                <span dir="ltr">{value}</span>
              ) : (
                value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
