import { getTranslations, setRequestLocale } from 'next-intl/server';

import { SecondStepForm } from '@/components/features/admin/SecondStepForm';
import { PageHeader } from '@/components/shared/PageHeader';
import { myAppFactor } from '@/lib/auth/mfa';
import { guardAdminSecurity } from '@/lib/auth/session';

/** Per admin, per session; never cached. */
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ locale: string }> };

/**
 * The admin's second step (spec 0011-21 AC-1, D240). Every admin page sends an admin here until this session has
 * passed it: with no app yet, they enrol one (a QR code and the first code); with one, they type its code. Once
 * passed, the page shows that two step sign in is on. Losing the phone is a runbook step
 * (`docs/runbooks/admin-authenticator.md`), never a button here.
 */
export default async function Page({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await guardAdminSecurity();
  const t = await getTranslations('AdminSecurity');

  if (user.secondStep === 'done') {
    const factor = await myAppFactor();
    return (
      <div className="flex max-w-xl flex-col gap-5">
        <PageHeader title={t('title')} intro={t('done.intro')} />
        <p className="rounded-panel bg-success-light px-5 py-4 text-body-s text-text-primary">
          {factor
            ? t('done.since', {
                date: new Date(factor.createdAt).toLocaleDateString(locale, { dateStyle: 'medium' }),
              })
            : t('done.on')}
        </p>
        <p className="text-body-s text-text-lede">{t('done.lost')}</p>
      </div>
    );
  }

  const mode = user.secondStep === 'enrol' ? 'enrol' : 'verify';
  return (
    <div className="flex max-w-xl flex-col gap-5">
      <PageHeader title={t('title')} intro={t(`${mode}.intro`)} />
      <SecondStepForm mode={mode} />
    </div>
  );
}
