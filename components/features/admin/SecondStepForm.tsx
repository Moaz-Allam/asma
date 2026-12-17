'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';

import {
  confirmEnrolmentAction,
  startEnrolmentAction,
  verifySecondStepAction,
} from '@/actions/admin-security';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useHydrated } from '@/lib/browser/use-hydrated';
import { getPathname } from '@/lib/i18n/navigation';

/**
 * The admin's second step (spec 0011-21 AC-1, D240). `enrol`: one button asks Auth for a new app factor, the QR code
 * and the secret show once, and the first code from the app verifies it. `verify`: a code from the app. Either way the
 * session becomes `aal2` and a full page load opens the console with the new token.
 */

type Enrolment = { factorId: string; qrCode: string; secret: string };

const KNOWN_ERRORS = [
  'invalid_code',
  'locked',
  'no_factor',
  'already_enrolled',
  'validation_failed',
  'unauthorized',
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function asKnown(code: string): KnownError | 'action_failed' {
  return (KNOWN_ERRORS as readonly string[]).includes(code) ? (code as KnownError) : 'action_failed';
}

export function SecondStepForm({ mode }: { mode: 'enrol' | 'verify' }) {
  const t = useTranslations('AdminSecurity');
  const locale = useLocale();
  const hydrated = useHydrated();
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<KnownError | 'action_failed' | null>(null);

  function openConsole() {
    window.location.assign(getPathname({ href: '/admin', locale }));
  }

  async function start() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await startEnrolmentAction({});
    setBusy(false);
    if (!result.success) {
      setError(asKnown(result.error));
      return;
    }
    setEnrolment(result.data);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const typed = new FormData(event.currentTarget).get('code');
    const code = typeof typed === 'string' ? typed.replace(/\s/g, '') : '';
    if (!/^\d{6}$/.test(code)) {
      setError('validation_failed');
      return;
    }
    setBusy(true);
    setError(null);
    const result =
      mode === 'enrol' && enrolment
        ? await confirmEnrolmentAction({ factorId: enrolment.factorId, code })
        : await verifySecondStepAction({ code });
    if (!result.success) {
      setBusy(false);
      setError(asKnown(result.error));
      return;
    }
    openConsole();
  }

  const message = error ? t(`errors.${error}`) : null;
  const showCodeForm = mode === 'verify' || enrolment !== null;

  return (
    <div className="flex flex-col gap-5">
      {mode === 'enrol' && enrolment === null ? (
        <Button
          id="second-step-start"
          type="button"
          size="block"
          onClick={() => void start()}
          disabled={busy || !hydrated}
        >
          {busy ? t('enrol.starting') : t('enrol.start')}
        </Button>
      ) : null}
      {mode === 'enrol' && enrolment ? (
        <div className="flex flex-col gap-4 rounded-panel bg-surface-secondary p-5">
          <p className="text-body-s text-text-primary">{t('enrol.scan')}</p>
          {/* An SVG data URL from Auth; `next/image` cannot optimise it and need not. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={enrolment.qrCode}
            alt={t('enrol.qrAlt')}
            width={192}
            height={192}
            className="size-48 self-center rounded-row bg-surface p-2"
          />
          <p className="text-body-s text-text-primary">{t('enrol.manual')}</p>
          <code
            id="second-step-secret"
            dir="ltr"
            className="self-start rounded-row bg-surface px-3 py-2 font-mono text-body-s break-all text-text-primary"
          >
            {enrolment.secret}
          </code>
        </div>
      ) : null}
      {showCodeForm ? (
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="second-step-code">{t('codeLabel')}</Label>
            <Input
              id="second-step-code"
              name="code"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              aria-invalid={error !== null}
              aria-describedby={error ? 'second-step-error' : undefined}
              onChange={() => setError(null)}
            />
          </div>
          <Button type="submit" size="block" disabled={busy || !hydrated}>
            {busy ? t('submitting') : t('submit')}
          </Button>
        </form>
      ) : null}
      {message ? (
        <p
          id="second-step-error"
          role="alert"
          className="rounded-row bg-error-light px-4 py-3 text-body-s text-error"
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
