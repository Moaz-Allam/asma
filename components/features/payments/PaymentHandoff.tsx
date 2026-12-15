import { LockKeyhole, ShieldCheck } from 'lucide-react';
import Image from 'next/image';
import { useLocale, useTranslations } from 'next-intl';

import { MoneyDisplay } from '@/components/shared/MoneyDisplay';
import { PaymentLogos } from '@/components/shared/PaymentLogos';
import { BRAND_LOGO, iyzicoMark } from '@/lib/payments/logos';
import type { Currency } from '@/lib/region';

type FeeKind = 'commission' | 'provider_fee';

/**
 * The top of the pay and return pages (ui-registry `PaymentHandoff`): our logo, a locked path, then iyzico, so the
 * payer sees whose card page comes next; then the fee and the amount the relay asked for. Draws only what the
 * server read (rule 4): the amount is the attempt's own, never computed here.
 */
export function PaymentHandoff({
  kind,
  amount,
  currency,
}: {
  kind: FeeKind;
  amount: number;
  currency: Currency;
}) {
  const t = useTranslations('Payment.brand');
  const tk = useTranslations('Payment.receipt.kinds');
  const mark = iyzicoMark(useLocale());
  return (
    <section
      aria-labelledby="handoff-title"
      className="flex flex-col gap-5 rounded-panel border border-border-light bg-surface p-5 lg:p-7.5"
    >
      <div className="flex items-center gap-3" aria-label={t('handoff')} role="img">
        <Image
          src={BRAND_LOGO}
          alt=""
          width={56}
          height={56}
          className="size-14 shrink-0 rounded-full"
          priority
        />
        <span aria-hidden className="h-px flex-1 border-t-2 border-dashed border-border" />
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-success-light text-success"
        >
          <LockKeyhole className="size-5" />
        </span>
        <span aria-hidden className="h-px flex-1 border-t-2 border-dashed border-border" />
        {/* iyzico's own checkout mark from its logo pack, unchanged (Turkish in `tr`, English otherwise). */}
        <Image
          src={mark.src}
          alt=""
          width={mark.width}
          height={mark.height}
          unoptimized
          className="h-auto w-28 shrink-0 lg:w-36"
        />
      </div>
      <div className="flex flex-col gap-1">
        <p id="handoff-title" className="text-body-s text-text-secondary">
          {tk(kind)}
        </p>
        <MoneyDisplay amount={amount} currency={currency} className="text-amount text-text-strong" />
        <p className="text-body-s text-text-secondary">
          {kind === 'commission' ? t('cashNoteCustomer') : t('cashNoteProvider')}
        </p>
      </div>
    </section>
  );
}

/** Below the waiter: who takes the card, what we never see, and iyzico's required logos. */
export function SecurePaymentPanel() {
  const t = useTranslations('Payment.brand');
  return (
    <section
      aria-labelledby="secure-title"
      className="flex flex-col gap-3 rounded-panel bg-surface-secondary p-5 lg:p-7.5"
    >
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden className="size-5 shrink-0 text-success" />
        <h2 id="secure-title" className="font-display text-subhead text-text-primary">
          {t('secureTitle')}
        </h2>
      </div>
      <p className="text-body-s text-text-body">{t('secureBody')}</p>
      <PaymentLogos />
    </section>
  );
}
