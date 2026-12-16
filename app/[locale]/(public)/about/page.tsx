import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { LegalDocument } from '@/components/shared/LegalDocument';
import { PRIVATE_PAGE_METADATA } from '@/lib/navigation/menus';
import { legalPageIsFinal } from '@/lib/seo/site';

type Props = { params: Promise<{ locale: string }> };

/** Hakkımızda, one of the pages iyzico asks every merchant site for (D235). */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Legal' });
  return { title: t('pages.about.title'), ...(legalPageIsFinal('about') ? {} : PRIVATE_PAGE_METADATA) };
}

export default async function Page({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <LegalDocument page="about" locale={locale} />;
}
