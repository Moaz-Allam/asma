import Image from 'next/image';
import { useTranslations } from 'next-intl';

import { PAYMENT_LOGO_BAND } from '@/lib/payments/logos';
import { cn } from '@/lib/utils';

/**
 * iyzico's required logo band ("iyzico ile Öde", Mastercard, Visa, American Express, troy), iyzico's own file from
 * its logo pack, never redrawn. `sm` for the footer, `md` for the pay pages. The band is one image, so its marks keep
 * iyzico's order in every locale.
 */
export function PaymentLogos({ size = 'md', className }: { size?: 'sm' | 'md'; className?: string }) {
  const t = useTranslations('Payment.brand');
  return (
    <Image
      src={PAYMENT_LOGO_BAND.src}
      alt={t('logosAlt')}
      width={PAYMENT_LOGO_BAND.width}
      height={PAYMENT_LOGO_BAND.height}
      unoptimized
      // Width led, so a narrow column shrinks the band without changing its proportions.
      className={cn('h-auto w-full', size === 'sm' ? 'max-w-67' : 'max-w-80 lg:max-w-94', className)}
    />
  );
}
