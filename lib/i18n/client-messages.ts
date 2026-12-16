import type { AbstractIntlMessages } from 'next-intl';

/**
 * What Client Components read from the catalogues. The rest stays on the server, so the long landing copy
 * is not repeated in the payload of every page (spec 0005 AC-31). A key missing here shows as a raw key in
 * a client component, and `tests/i18n.test.ts` guards the list.
 */
export const CLIENT_NAMESPACES = [
  'Nav',
  'Login',
  'Onboarding',
  'Account',
  'Error',
  // Spec 0006 AC-27: the forms and review of position 02, kept small; the long page copy stays on the server.
  'ProviderForm',
  'ProviderDocs',
  'ProviderErrors',
  'Rejection',
  'AdminReview',
  // Spec 0007 AC-23: the catalog and pricing editors of position 03.
  // Spec 0008 AC-24: the request form, its price card and the cancel dialog of position 04.
  'Requests',
  // Spec 0011-20b AC-4, AC-5: the address fields and the map panel, for the request form and the provider's address.
  'Address',
  // Spec 0009 AC-22: the setup form and the apply form of position 05.
  'ProviderFeed',
  // Spec 0011-09 AC-11, AC-12: the pay and return pages poll in the browser.
  'Payment',
  // Spec 0011-11 AC-7, AC-8: the work and close buttons and their dialogs.
  'Jobs',
  // Spec 0011-12 AC-14, AC-12: Withdraw, the provider's cancel, and admin's refund dialogs.
  'Cancel',
  // Spec 0011-16 R-12: the rail's open flag badge and the flag clear dialog.
  // Spec 0011-14 AC-4 to AC-7: the report form, the warning banner, admin's handle form and photo button.
  'Reports',
  // Spec 0011-15 X-12: the header reads the history's menu label from `History.nav`.
  'History',
  // Spec 0011-17 AC-5, AC-6, AC-8: the offer card's score, the rating form and admin's hide dialog.
  'Ratings',
  // Spec 0011-18 AC-8: the bell and its popover. The titles and lines (`NoticeKinds`) are rendered on the server.
  'Notices',
  // Spec 0011-19a AC-3, AC-4, AC-9: the offer card's line, the profile card and admin's quality dialogs.
  'Quality',
  // Spec 0011-20 AC-2 to AC-4, AC-9, AC-10: the agreement tick, the download card and admin's agreement buttons.
  'Agreement',
] as const;

/**
 * R25 (4), spec 0011-21: what only the admin console's Client Components read. They reach the browser only under the
 * admin layout (`adminClientMessages`), never on a customer's or a provider's page. `AdminReview` stays above: the
 * bottom bar every role shares reads its badge label.
 */
export const ADMIN_CLIENT_NAMESPACES = [
  // Spec 0007 AC-23: the catalog and pricing editors of position 03.
  'AdminCatalog',
  'AdminPricing',
  'CatalogErrors',
  // Spec 0011-12, 0011-16: admin's refund, cancel, extension and street line dialogs; the flag clear dialog.
  'AdminRequests',
  'AdminFlags',
  // Spec 0011-14: admin's handle form and photo button.
  'AdminReports',
  // Spec 0011-17 AC-8: admin's hide dialog.
  'AdminRatings',
  // Spec 0011-21 AC-1: the second step form.
  'AdminSecurity',
] as const;

/** `PublicMenu` reads these two from the landing copy. */
export const CLIENT_LANDING_KEYS = ['cta', 'ctaProvider'] as const;

export function clientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  const landing = messages.Landing;
  const picked: AbstractIntlMessages = {};
  for (const namespace of CLIENT_NAMESPACES) {
    const value = messages[namespace];
    if (value !== undefined) picked[namespace] = value;
  }
  // R25 (4): `Quality.admin` is admin's dialog copy; every other page gets `Quality` without it.
  const quality = picked.Quality;
  if (typeof quality === 'object' && quality !== null && 'admin' in quality) {
    picked.Quality = Object.fromEntries(Object.entries(quality).filter(([key]) => key !== 'admin'));
  }
  if (typeof landing === 'object') {
    picked.Landing = Object.fromEntries(CLIENT_LANDING_KEYS.map((key) => [key, landing[key] ?? '']));
  }
  return picked;
}

/** The admin layout's set: everything above, `Quality` whole, plus `ADMIN_CLIENT_NAMESPACES`. */
export function adminClientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  const picked = clientMessages(messages);
  if (messages.Quality !== undefined) picked.Quality = messages.Quality;
  for (const namespace of ADMIN_CLIENT_NAMESPACES) {
    const value = messages[namespace];
    if (value !== undefined) picked[namespace] = value;
  }
  return picked;
}
