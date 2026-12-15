import { useTranslations } from 'next-intl';

import { LocaleSwitcher } from '@/components/layout/LocaleSwitcher';
import { PaymentLogos } from '@/components/shared/PaymentLogos';
import { SupportLink } from '@/components/shared/SupportLink';
import { Link } from '@/lib/i18n/navigation';

const LINK = 'hover:text-link';

/** The pages iyzico asks every merchant site for (D235), on every public page, the home page included. */
const LEGAL_LINKS = [
  ['/about', 'about'],
  ['/contact', 'contact'],
  ['/terms', 'terms'],
  ['/privacy', 'privacy'],
  ['/distance-sales', 'distanceSales'],
  ['/refunds', 'refunds'],
] as const;

/** The footer of `s1`, with the language added. The support link appears only when the region has a number (AC-34). */
export function SiteFooter({ whatsapp }: { whatsapp: string | null | undefined }) {
  const t = useTranslations('Footer');

  return (
    <footer className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-6.5 gap-y-3 px-5 pt-6.5 pb-7.5 text-body-s text-text-secondary lg:px-8.5">
      <p>{t('copyright', { year: 2026 })}</p>
      <nav aria-label={t('label')} className="flex flex-wrap items-center gap-x-6.5 gap-y-3">
        {LEGAL_LINKS.map(([href, key]) => (
          <Link key={href} href={href} className={LINK}>
            {t(key)}
          </Link>
        ))}
        <Link href={{ pathname: '/login', query: { mode: 'code', as: 'provider' } }} className={LINK}>
          {t('joinProvider')}
        </Link>
        <SupportLink whatsapp={whatsapp} label={t('support')} className={LINK} />
      </nav>
      <div className="ms-auto flex flex-wrap items-center gap-x-6.5 gap-y-3">
        {/* iyzico asks every merchant site to show its logo band (docs.iyzico.com, iyzico logo paketi). */}
        <PaymentLogos size="sm" />
        <LocaleSwitcher />
      </div>
    </footer>
  );
}
