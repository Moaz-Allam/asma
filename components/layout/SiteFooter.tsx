import { useTranslations } from 'next-intl';

import { PaymentLogos } from '@/components/shared/PaymentLogos';
import { SupportLink } from '@/components/shared/SupportLink';
import { COMPANY, socialLinks } from '@/lib/legal/company';
import { Link } from '@/lib/i18n/navigation';

const LINK = 'hover:text-link';
const HEADING = 'text-body-s font-semibold text-text-primary';

/** The pages iyzico asks every merchant site for (D235), on every public page, the home page included. */
const COMPANY_LINKS = [
  ['/about', 'about'],
  ['/contact', 'contact'],
] as const;

const LEGAL_LINKS = [
  ['/terms', 'terms'],
  ['/privacy', 'privacy'],
  ['/distance-sales', 'distanceSales'],
  ['/refunds', 'refunds'],
] as const;

/**
 * The footer of every public page: the brand, the company and legal pages, how to reach us (email, phone, WhatsApp and
 * social pages, each only once it exists in `lib/legal/company.ts` or the region), then the copyright and iyzico's
 * logo band, in one full width block under a single top border. The language is chosen in the header menu.
 */
export function SiteFooter({ whatsapp }: { whatsapp: string | null | undefined }) {
  const t = useTranslations('Footer');
  const brand = useTranslations('Payment.brand');
  const social = socialLinks();

  return (
    <footer className="mt-9 w-full border-t border-border bg-surface-secondary text-body-s text-text-secondary">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-5 pt-9 pb-7.5 lg:px-8.5">
        <div className="grid grid-cols-2 gap-8 lg:grid-cols-4">
          <div className="col-span-2 flex flex-col gap-3 lg:col-span-1">
            <p className="font-display text-subhead text-text-primary">{COMPANY.brand}</p>
            <p className="max-w-72">{t('tagline')}</p>
          </div>

          <nav aria-label={t('company')} className="flex flex-col gap-3">
            <h2 className={HEADING}>{t('company')}</h2>
            {COMPANY_LINKS.map(([href, key]) => (
              <Link key={href} href={href} className={LINK}>
                {t(key)}
              </Link>
            ))}
            <Link href={{ pathname: '/login', query: { mode: 'code', as: 'provider' } }} className={LINK}>
              {t('joinProvider')}
            </Link>
          </nav>

          <nav aria-label={t('legal')} className="flex flex-col gap-3">
            <h2 className={HEADING}>{t('legal')}</h2>
            {LEGAL_LINKS.map(([href, key]) => (
              <Link key={href} href={href} className={LINK}>
                {t(key)}
              </Link>
            ))}
          </nav>

          <div className="col-span-2 flex flex-col gap-3 lg:col-span-1">
            <h2 className={HEADING}>{t('contactTitle')}</h2>
            {COMPANY.email ? (
              <a href={`mailto:${COMPANY.email}`} className={LINK} dir="ltr">
                <span className="sr-only">{t('email')}: </span>
                {COMPANY.email}
              </a>
            ) : null}
            {COMPANY.phone ? (
              <a href={`tel:${COMPANY.phone.replace(/\s+/g, '')}`} className={LINK} dir="ltr">
                <span className="sr-only">{t('phone')}: </span>
                {COMPANY.phone}
              </a>
            ) : null}
            <SupportLink whatsapp={whatsapp} label={t('whatsapp')} className={LINK} />
            {social.length > 0 ? (
              <ul aria-label={t('followUs')} className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
                {social.map(({ network, href }) => (
                  <li key={network}>
                    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
                      {t(`social.${network}`)}
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-6.5 gap-y-4">
          <p>{t('copyright', { year: 2026 })}</p>
          {/* iyzico asks every merchant site to show its logo band (docs.iyzico.com, iyzico logo paketi). */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="font-medium text-text-primary">{brand('secureTitle')}</span>
            <PaymentLogos size="sm" />
          </div>
        </div>
      </div>
    </footer>
  );
}
