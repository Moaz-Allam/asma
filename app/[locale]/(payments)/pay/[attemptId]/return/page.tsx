import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { CheckoutWaiter } from '@/components/features/payments/CheckoutWaiter';
import { PaymentHandoff, SecurePaymentPanel } from '@/components/features/payments/PaymentHandoff';
import { guardPage } from '@/lib/auth/session';
import { REGION_CONFIG } from '@/lib/region';
import { loadCheckoutPage } from '@/lib/requests/checkout-page';

type Props = { params: Promise<{ locale: string; attemptId: string }> };

/**
 * The return page (spec 0011-09 AC-12, A-3): the callback lands here and the page waits for the relay's verified
 * result; the redirect itself never shows a paid state. Payer only: an unknown id and another payer's id are the
 * same 404 (R-13). In an iyzico region it keeps the pay page's handoff and iyzico's required logos.
 */
export default async function Page({ params }: Props) {
  const { locale, attemptId } = await params;
  setRequestLocale(locale);
  // Spec 0011-10 AC-9, R-7: both payers; my_checkout keeps each to its own attempts.
  await guardPage(['customer', 'provider']);
  const page = await loadCheckoutPage(attemptId);
  if (!page) notFound();
  // Spec 0011-08b AC-14 (D234): the attempt's own region and currency, never the session's.
  const region = REGION_CONFIG[page.status.region];
  const iyzico = region.psp === 'iyzico';
  // The handoff speaks of a card page still to come, so it shows only while the attempt is open (review 2026-12-15).
  const open = page.status.status === 'queued' || page.status.status === 'ready';
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      {iyzico && open ? (
        <PaymentHandoff
          kind={page.status.fee_kind}
          amount={page.status.amount}
          currency={page.status.currency}
        />
      ) : null}
      <CheckoutWaiter
        mode="return"
        initial={page.status}
        receiptHref={page.receiptHref}
        canRetry={page.canRetry}
        agreementVersion={page.agreementVersion}
      />
      {iyzico ? <SecurePaymentPanel /> : null}
    </div>
  );
}
