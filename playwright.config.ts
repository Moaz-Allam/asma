import { defineConfig, devices } from '@playwright/test';

/**
 * End to end journeys at phone width (390px) in every locale: `ar` (RTL), `tr`, `en` (D24).
 *
 * Run through `npm run test:e2e` (scripts/e2e.mjs), never bare: the wrapper builds the app with local
 * values so cloud values can never reach a test run. Navigate with explicit locale prefixes (`/ar/…`);
 * a locale cookie from one test must never decide another test's language.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;
// R28 (D236): the same build served a second time with `OTP_WHATSAPP=on`, read at request time by the login page.
const WHATSAPP_PORT = PORT + 1;
const whatsappURL = `http://127.0.0.1:${WHATSAPP_PORT}`;
const WHATSAPP_SPEC = /whatsapp-fallback\.spec\.ts$/;

const PHONE = {
  ...devices['Desktop Chrome'],
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};

const LOCALES = [
  { name: 'ar', tag: 'ar' },
  { name: 'tr', tag: 'tr-TR' },
  { name: 'en', tag: 'en-US' },
] as const;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // More than two local workers timed out on the reference build; keep it at two.
  workers: 2,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    ...LOCALES.map(({ name, tag }) => ({
      name,
      testIgnore: WHATSAPP_SPEC,
      use: { ...PHONE, locale: tag },
    })),
    // One project for the flag on server; the spec walks ar, tr and en itself.
    { name: 'whatsapp', testMatch: WHATSAPP_SPEC, use: { ...PHONE, baseURL: whatsappURL } },
  ],
  webServer: [
    {
      command: `npx next start --port ${PORT}`,
      url: `${baseURL}/en`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `npx next start --port ${WHATSAPP_PORT}`,
      url: `${whatsappURL}/en`,
      env: { OTP_WHATSAPP: 'on' },
      // Never a leftover server: one without the flag, or on other values, would let the SMS go out for real.
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
