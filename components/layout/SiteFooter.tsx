import { MailIcon, MessageCircleIcon, PhoneIcon } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';

import { PaymentLogos } from '@/components/shared/PaymentLogos';
import { SocialIcon } from '@/components/shared/SocialIcon';
import { COMPANY, socialLinks } from '@/lib/legal/company';
import { Link } from '@/lib/i18n/navigation';
import { BRAND_LOGO } from '@/lib/payments/logos';
import { supportHref } from '@/lib/region/support';

const LINK = 'self-start hover:text-link';
const CONTACT = 'inline-flex items-center gap-2.5 self-start hover:text-link';
const ICON = 'size-4 shrink-0 text-text-primary';
const HEADING = 'text-body-s font-semibold text-text-primary';
const SOCIAL_BUTTON =
  'flex size-10 items-center justify-center rounded-full border border-border bg-surface text-text-primary transition-colors hover:border-link hover:text-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-link';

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
 * the social pages as icon buttons, each only once it exists in `lib/legal/company.ts` or the region), then the
 * copyright and iyzico's logo band, in one full width block under a single top border. The language is chosen in the
 * header menu.
 */
export function SiteFooter({ whatsapp }: { whatsapp: string | null | undefined }) {
  const t = useTranslations('Footer');
  const brand = useTranslations('Payment.brand');
  const social = socialLinks();
  const whatsappHref = supportHref(whatsapp);

  return (
    <footer className="mt-9 w-full border-t border-border bg-surface-secondary text-body-s text-text-secondary">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-5 pt-9 pb-7.5 lg:px-8.5">
        <div className="grid grid-cols-2 gap-8 lg:grid-cols-4">
          <div className="col-span-2 flex flex-col gap-3 lg:col-span-1">
            <div className="flex items-center gap-3">
              <Image
                src={BRAND_LOGO}
                alt=""
                width={48}
                height={48}
                className="size-12 rounded-full object-cover"
              />
              <p className="font-display text-subhead text-text-primary">{COMPANY.brand}</p>
            </div>
            <p className="max-w-72">{t('tagline')}</p>
            {social.length > 0 ? (
              <ul aria-label={t('followUs')} className="flex flex-wrap gap-2.5 pt-2">
                {social.map(({ network, href }) => (
                  <li key={network}>
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t(`social.${network}`)}
                      title={t(`social.${network}`)}
                      className={SOCIAL_BUTTON}
                    >
                      <SocialIcon network={network} className="size-4.5" />
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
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
              <a href={`mailto:${COMPANY.email}`} className={CONTACT}>
                <MailIcon className={ICON} aria-hidden="true" />
                <span className="sr-only">{t('email')}: </span>
                <bdi dir="ltr">{COMPANY.email}</bdi>
              </a>
            ) : null}
            {COMPANY.phone ? (
              <a href={`tel:${COMPANY.phone.replace(/\s+/g, '')}`} className={CONTACT}>
                <PhoneIcon className={ICON} aria-hidden="true" />
                <span className="sr-only">{t('phone')}: </span>
                <bdi dir="ltr">{COMPANY.phone}</bdi>
              </a>
            ) : null}
            {whatsappHref ? (
              <a href={whatsappHref} target="_blank" rel="noreferrer" className={CONTACT}>
                <MessageCircleIcon className={ICON} aria-hidden="true" />
                {t('whatsapp')}
              </a>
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
