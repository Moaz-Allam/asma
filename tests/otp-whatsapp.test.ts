import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { lastCodeChannel, offersSmsFallback, parseLoginStep } from '@/lib/auth/login-step';
import { parseEnv } from '@/lib/env';

/** D236: sign in codes by WhatsApp first, SMS as the fallback, behind OTP_WHATSAPP. */

const signInWithOtp = vi.fn();
const verifyOtp = vi.fn();
vi.mock('@/lib/db/client', () => ({ createSupabaseBrowser: () => ({ auth: { signInWithOtp, verifyOtp } }) }));

const { checkCode, sendCode } = await import('@/lib/auth/otp-channel');

const valid = {
  NODE_ENV: 'test',
  APP_DEFAULT_LOCALE: 'ar',
  APP_SUPPORTED_LOCALES: 'ar,tr,en',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  SUPABASE_SERVICE_ROLE_KEY: 'service',
} as NodeJS.ProcessEnv;

describe('sendCode picks the channel (D236)', () => {
  beforeEach(() => {
    signInWithOtp.mockReset().mockResolvedValue({ error: null });
    verifyOtp.mockReset().mockResolvedValue({ error: null });
  });

  it('sends by SMS when no channel is given', async () => {
    await expect(sendCode('+905551234567', 'token')).resolves.toEqual({ ok: true });
    expect(signInWithOtp).toHaveBeenCalledWith({
      phone: '+905551234567',
      options: { captchaToken: 'token', channel: 'sms' },
    });
  });

  it('sends by WhatsApp when asked, with the same bot check token', async () => {
    await sendCode('+905551234567', 'token', 'whatsapp');
    expect(signInWithOtp).toHaveBeenCalledWith({
      phone: '+905551234567',
      options: { captchaToken: 'token', channel: 'whatsapp' },
    });
  });

  it('checks a WhatsApp code with the phone type, as Auth expects for every phone code', async () => {
    await checkCode('+905551234567', '123456');
    expect(verifyOtp).toHaveBeenCalledWith({ phone: '+905551234567', token: '123456', type: 'sms' });
  });

  it('reports a failed WhatsApp send, so the form can offer SMS', async () => {
    signInWithOtp.mockResolvedValue({
      error: { name: 'AuthApiError', status: 500, message: 'Error sending' },
    });
    const result = await sendCode('+905551234567', 'token', 'whatsapp');
    expect(result).toMatchObject({ ok: false, error: 'send_failed' });
  });
});

describe('the saved step keeps the channel (D236)', () => {
  const now = 1_800_000_000_000;

  it('keeps whatsapp', () => {
    expect(
      parseLoginStep(JSON.stringify({ phone: '+905551234567', sentAt: now, channel: 'whatsapp' }), now),
    ).toEqual({ phone: '+905551234567', sentAt: now, channel: 'whatsapp' });
  });

  it('drops sms and anything else, which both mean SMS', () => {
    for (const channel of ['sms', 'telegram', 1]) {
      expect(parseLoginStep(JSON.stringify({ phone: '+905551234567', sentAt: now, channel }), now)).toEqual({
        phone: '+905551234567',
        sentAt: now,
      });
    }
  });

  it('keeps reset and channel together', () => {
    expect(
      parseLoginStep(
        JSON.stringify({ phone: '+905551234567', sentAt: now, reset: true, channel: 'whatsapp' }),
        now,
      ),
    ).toEqual({ phone: '+905551234567', sentAt: now, reset: true, channel: 'whatsapp' });
  });
});

describe('the form may only use WhatsApp while the flag is on (reviews 2026-12-16)', () => {
  const step = { phone: '+905551234567', sentAt: 1, channel: 'whatsapp' as const };

  it('resends the way the last code went while the flag is on', () => {
    expect(lastCodeChannel(true, step)).toBe('whatsapp');
    expect(lastCodeChannel(true, { phone: step.phone, sentAt: 1 })).toBe('sms');
    expect(lastCodeChannel(true, null)).toBe('sms');
  });

  it('sends every code by SMS with the flag off, even after a saved WhatsApp step', () => {
    expect(lastCodeChannel(false, step)).toBe('sms');
    expect(lastCodeChannel(false, null)).toBe('sms');
  });

  it('offers SMS only when WhatsApp itself failed to deliver', () => {
    expect(offersSmsFallback('whatsapp', 'send_failed')).toBe(true);
    for (const error of ['phone_not_supported', 'limit_phone', 'limit_sends', 'bot_check']) {
      expect(offersSmsFallback('whatsapp', error)).toBe(false);
    }
    expect(offersSmsFallback('sms', 'send_failed')).toBe(false);
  });
});

describe('OTP_WHATSAPP (D236)', () => {
  it('is off when unset or empty', () => {
    expect(parseEnv(valid).OTP_WHATSAPP).toBeUndefined();
    expect(parseEnv({ ...valid, OTP_WHATSAPP: '' }).OTP_WHATSAPP).toBeUndefined();
  });

  it('takes on and off', () => {
    expect(parseEnv({ ...valid, OTP_WHATSAPP: 'on' }).OTP_WHATSAPP).toBe('on');
    expect(parseEnv({ ...valid, OTP_WHATSAPP: 'off' }).OTP_WHATSAPP).toBe('off');
  });

  it('refuses a typo such as true, by name', () => {
    expect(() => parseEnv({ ...valid, OTP_WHATSAPP: 'true' })).toThrow(/OTP_WHATSAPP/);
  });
});

describe('the WhatsApp strings exist in ar, tr and en (D236)', () => {
  it('has each new Login key, non empty, with the phone tag where the number goes', () => {
    for (const locale of ['ar', 'tr', 'en']) {
      const login = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf8')).Login;
      for (const key of ['sendWhatsapp', 'codeSentWhatsapp', 'sendSms'])
        expect(login[key]?.trim()).toBeTruthy();
      expect(login.codeSentWhatsapp).toContain('<phone>{number}</phone>');
    }
  });
});
