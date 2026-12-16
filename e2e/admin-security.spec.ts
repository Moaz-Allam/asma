import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from './fixtures';
import { codeLogin, onboard, passAdminSecondStep, requestCode, signIn, typeCode } from './auth';
import { TEST_CODE, testE164, testPhone } from './numbers';

/**
 * Spec 0011-21 AC-1 (D240): an admin's second step. A new admin is sent to `/admin/security` and enrols an
 * authenticator app; a wrong code is refused; the next sign in asks for a code, every admin page sends there until it
 * is passed, and afterwards the page says two step sign in is on. Every other admin journey passes the same step
 * through `e2e/auth.ts`.
 */

function sql(query: string): string {
  const file = join(tmpdir(), `asma-e2e-${process.pid}-${Date.now()}.sql`);
  writeFileSync(file, query);
  let last = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const run = spawnSync('npx', ['supabase', 'db', 'query', '--local', '-o', 'json', '-f', file], {
      encoding: 'utf8',
      shell: true,
    });
    if (run.status === 0) return run.stdout;
    last = `${run.stdout}\n${run.stderr}`;
  }
  throw new Error(`db query failed: ${last}`);
}

/** Signs in by code and stops wherever `/continue` sends, without passing the second step. */
async function firstStepOnly(page: import('@playwright/test').Page, locale: string, phone: string) {
  await page.goto(codeLogin(`/${locale}/login`));
  await requestCode(page, phone);
  await typeCode(page, TEST_CODE);
  await page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 20_000 });
}

test('an admin enrols an app, and every admin page waits for its code', async ({ page }, testInfo) => {
  // Two codes from one app may fall in one 30 second step; the helper then waits for the next.
  test.setTimeout(150_000);
  const locale = testInfo.project.name;
  const phone = testPhone(locale, 'securityAdmin');
  await signIn(page, locale, phone);
  await expect(page).toHaveURL(new RegExp(`/${locale}/onboarding$`), { timeout: 20_000 });
  await onboard(page, `Güvenlik Admin ${locale}`);
  sql(`select public.promote_to_admin('${testE164(locale, 'securityAdmin')}')`);
  await page.context().clearCookies();

  // First sign in as an admin: the console is closed until an app is enrolled.
  await firstStepOnly(page, locale, phone);
  await expect(page).toHaveURL(new RegExp(`/${locale}/admin/security$`));
  await page.goto(`/${locale}/admin/requests`);
  await expect(page).toHaveURL(new RegExp(`/${locale}/admin/security$`));
  await expect(page.locator('#second-step-start')).toBeVisible();

  // A wrong code is refused with a message, and the session stays at the first step.
  await page.locator('#second-step-start').click();
  await expect(page.locator('#second-step-secret')).toBeVisible({ timeout: 20_000 });
  await page.locator('#second-step-code').fill('000000');
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator('#second-step-error')).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/${locale}/admin/security$`));

  // The reload left an unverified factor; enrolling again replaces it, and the right code opens the console.
  await passAdminSecondStep(page, phone);
  await expect(page).toHaveURL(new RegExp(`/${locale}/admin$`));

  // The next sign in asks for a code from the enrolled app, never a new enrolment.
  await page.context().clearCookies();
  await firstStepOnly(page, locale, phone);
  await expect(page).toHaveURL(new RegExp(`/${locale}/admin/security$`));
  await expect(page.locator('#second-step-start')).toHaveCount(0);
  await expect(page.locator('#second-step-code')).toBeVisible();
  await page.goto(`/${locale}/admin/revenue`);
  await expect(page).toHaveURL(new RegExp(`/${locale}/admin/security$`));
  await passAdminSecondStep(page, phone);

  // After the step the security page says it is on, and the console opens.
  await page.goto(`/${locale}/admin/security`);
  await expect(page.locator('#second-step-code')).toHaveCount(0);
  await page.goto(`/${locale}/admin/requests`);
  await expect(page).toHaveURL(new RegExp(`/${locale}/admin/requests`));
});
