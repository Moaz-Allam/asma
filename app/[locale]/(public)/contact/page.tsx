import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { LegalDocument } from '@/components/shared/LegalDocument';
import { SupportLink } from '@/components/shared/SupportLink';
import { getPublicRegions } from '@/lib/region/public';

type Props = { params: Promise<{ locale: string }> };

/** İletişim (D235): the company details iyzico asks for, reachable from every public page's footer, and the support line. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Legal' });
  return { title: t('pages.contact.title') };
}

export default async function Page({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [t, regions] = await Promise.all([getTranslations('Legal'), getPublicRegions()]);
  return (
    <LegalDocument page="contact" locale={locale} showCompany>
      <SupportLink
        whatsapp={regions[0]?.supportWhatsapp}
        label={t('contactWhatsapp')}
        className="self-start text-body text-link underline underline-offset-4"
      />
    </LegalDocument>
  );
}
