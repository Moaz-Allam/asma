/**
 * iyzico's logo files, copied unchanged from its official logo pack (docs.iyzico.com/en/add-ons/iyzico-logo-pack,
 * `iyzico-logo-pack.zip`, downloaded 2026-12-15) into `public/payments/`. iyzico asks every merchant site to show
 * "iyzico ile Öde" with the card brands. Never redraw, recolour or crop these files; replace them only with a newer
 * official pack. Width and height are each file's own `viewBox`.
 */
type LogoFile = { src: string; width: number; height: number };

/** The colour band ("iyzico ile Öde", Mastercard, Visa, American Express, troy), for light backgrounds. */
export const PAYMENT_LOGO_BAND: LogoFile = { src: '/payments/iyzico-logo-band.svg', width: 429, height: 32 };

/** The same band in white, for dark backgrounds. No surface uses it yet. */
export const PAYMENT_LOGO_BAND_WHITE: LogoFile = {
  src: '/payments/iyzico-logo-band-white.svg',
  width: 456,
  height: 32,
};

/**
 * The horizontal checkout mark. The pack has a Turkish ("iyzico ile Öde") and an English ("Pay with iyzico")
 * version and no Arabic one; Arabic shows the English mark, as iyzico's own card page has only `tr` and `en`.
 */
export const IYZICO_MARK: Record<'tr' | 'en', LogoFile> = {
  tr: { src: '/payments/iyzico-ile-ode.svg', width: 210, height: 31 },
  en: { src: '/payments/pay-with-iyzico.svg', width: 210, height: 29 },
};

export function iyzicoMark(locale: string): LogoFile {
  return locale === 'tr' ? IYZICO_MARK.tr : IYZICO_MARK.en;
}

/** Our own mark, the design's logo (`docs/design/logo.jpg`). */
export const BRAND_LOGO = '/brand/aldebyani-logo.jpg';
