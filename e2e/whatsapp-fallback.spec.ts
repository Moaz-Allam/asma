import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { typeCode } from './auth';
import { expect, test } from './fixtures';
import { TEST_CODE, testPhone } from './numbers';

/**
 * R28 (D236, S48 step 5): sign in codes with `OTP_WHATSAPP=on`, on the second server Playwright starts for the
 * `whatsapp` project. The local stack has no WhatsApp sender, so the browser's WhatsApp send to Auth is answered
 * here with Auth's send failure; the SMS that follows goes to the real local Auth with a test number. Runs at 390px
 * in ar, tr and en. Selectors are by id or role, not text (`tr` holds marked English).
 */

const SUPABASE_ORIGIN = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54421';
const LOCALES = ['ar', 'tr', 'en'] as const;

const submit = (page: Page) => page.locator('form button[type="submit"]');

async function axe(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
  );
  const scan = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(scan.violations).toEqual([]);
}

for (const locale of LOCALES) {
  test(`[${locale}] a failed WhatsApp send offers the same number by SMS, and that code signs in`, async ({
    page,
    telemetry,
  }) => {
    const sends: { phone: string; channel: string }[] = [];
    await page.route(`${SUPABASE_ORIGIN}/auth/v1/otp**`, async (route) => {
      // A CORS preflight is not a send.
      if (route.request().method() !== 'POST') {
        await route.fallback();
        return;
      }
      const body = (route.request().postDataJSON() ?? {}) as { phone?: string; channel?: string };
      sends.push({ phone: body.phone ?? '', channel: body.channel ?? 'sms' });
      if (body.channel === 'whatsapp') {
        // What Auth answers when its provider cannot deliver: mapped to send_failed (lib/auth/auth-errors.ts).
        // Auth is another origin: without these the browser hides the answer and the form reads a network error.
        await route.fulfill({
          status: 500,
          headers: {
            'access-control-allow-origin': route.request().headers()['origin'] ?? '*',
            'access-control-allow-credentials': 'true',
          },
          contentType: 'application/json',
          body: JSON.stringify({
            code: 500,
            error_code: 'sms_send_failed',
            msg: 'Error sending WhatsApp OTP',
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto(`/${locale}/login?mode=code`);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
    await page.locator('#login-phone').fill(testPhone(locale, 'whatsappFallback'));
    await expect(submit(page)).toBeEnabled();
    await submit(page).click();

    // The phone step stays, says why, and offers SMS for the same number, described by the error.
    await expect(page.locator('#login-error')).toBeVisible();
    const sms = page.locator('button[aria-describedby="login-error"]');
    await expect(sms).toBeVisible();
    await expect(sms).toBeEnabled();
    await expect(page.locator('#login-code')).toHaveCount(0);
    await axe(page);

    await sms.click();
    await expect(page.locator('#login-code')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#login-code-sent')).toBeVisible();
    expect(sends.map((send) => send.channel)).toEqual(['whatsapp', 'sms']);
    expect(new Set(sends.map((send) => send.phone)).size).toBe(1);
    // The step remembers SMS, so a resend after a reload goes by SMS too (lastCodeChannel).
    const saved = await page.evaluate(() =>
      Object.values({ ...sessionStorage }).find((value) => value.includes('"sentAt"')),
    );
    expect(saved).toBeTruthy();
    expect(saved).not.toContain('whatsapp');
    await axe(page);

    await typeCode(page, TEST_CODE);
    await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 20_000 });
    await expect(page).toHaveURL(new RegExp(`/${locale}/onboarding$`));
    expect(telemetry.offOrigin).toEqual([]);
  });
}
