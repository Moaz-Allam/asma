import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import { LegalDocument } from '@/components/shared/LegalDocument';
import { SupportLink } from '@/components/shared/SupportLink';
import { getPublicRegions } from '@/lib/region/public';
import { languageAlternates } from '@/lib/seo/site';

type Props = { params: Promise<{ locale: string }> };

/** İletişim (D235): the company details iyzico asks for, reachable from every public page's footer, and the support line. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'Legal' });
  const seo = await getTranslations({ locale, namespace: 'Seo' });
  const title = `${t('pages.contact.title')} | Aldebyani Home Care`;
  const description = t('pages.contact.intro');
  const image = { url: `/og/${locale}.png`, width: 1200, height: 630, alt: seo('imageAlt') };
  return {
    title,
    description,
    alternates: { canonical: `/${locale}/contact`, languages: languageAlternates('/contact') },
    openGraph: {
      type: 'website',
      url: `/${locale}/contact`,
      siteName: 'Aldebyani',
      locale,
      title,
      description,
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  };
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
