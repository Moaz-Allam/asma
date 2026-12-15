/**
 * The operating company's details, shown on the contact page and in the privacy notice, the terms and the distance
 * sales contract (D235). iyzico asks every merchant site for a contact section reachable from the home page with the
 * trade name, MERSİS number, head office address, KEP address, email and phone (help centre, read 2026-12-15).
 *
 * The values come from the owner (client): fill them in here, never invent one. A `null` is left off the page, and
 * `npm run launch:gate` fails while a required one is still missing.
 */
export type CompanyField =
  'tradeName' | 'brand' | 'mersis' | 'taxOffice' | 'taxNumber' | 'address' | 'kep' | 'email' | 'phone';

export const COMPANY: Readonly<Record<CompanyField, string | null>> = {
  tradeName: null,
  brand: 'Aldebyani',
  mersis: null,
  taxOffice: null,
  taxNumber: null,
  address: null,
  kep: null,
  email: 'info@aldebyanigroup.com',
  phone: '+90 505 061 15 68',
};

/** The order the details are shown in. */
export const COMPANY_FIELDS: readonly CompanyField[] = [
  'tradeName',
  'brand',
  'mersis',
  'taxOffice',
  'taxNumber',
  'address',
  'kep',
  'email',
  'phone',
];

/** What iyzico's contact section needs before the merchant application. */
export const REQUIRED_COMPANY_FIELDS: readonly CompanyField[] = [
  'tradeName',
  'mersis',
  'address',
  'kep',
  'email',
  'phone',
];

export function missingCompanyFields(
  company: Readonly<Record<CompanyField, string | null>> = COMPANY,
): CompanyField[] {
  return REQUIRED_COMPANY_FIELDS.filter((field) => !company[field]?.trim());
}

export const SOCIAL_NETWORKS = ['instagram', 'facebook', 'x', 'tiktok', 'youtube', 'linkedin'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/**
 * The company's social media pages, shown in the footer of every public page. From the owner (client) only: paste
 * the full `https://` address of each page; a `null` is left off the footer.
 */
export const SOCIAL: Readonly<Record<SocialNetwork, string | null>> = {
  instagram: 'https://www.instagram.com/aldebyani_home_care/',
  facebook: 'https://www.facebook.com/p/Aldebyani-Group-61563248109061/',
  x: null,
  tiktok: 'https://www.tiktok.com/@aldebyani_home_care',
  youtube: null,
  linkedin: null,
};

/** The social pages to show, in order: only full `https://` addresses. */
export function socialLinks(
  social: Readonly<Record<SocialNetwork, string | null>> = SOCIAL,
): Array<{ network: SocialNetwork; href: string }> {
  return SOCIAL_NETWORKS.flatMap((network) => {
    const href = social[network]?.trim();
    return href && href.startsWith('https://') ? [{ network, href }] : [];
  });
}
