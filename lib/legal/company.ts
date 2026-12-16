/**
 * The operating company's details, shown on the contact page and in the privacy notice, the terms and the distance
 * sales contract (D235). iyzico asks every merchant site for a contact section reachable from the home page with the
 * trade name, MERSİS number, head office address, KEP address, email and phone (help centre, read 2026-12-15).
 *
 * The values come from the owner (client): fill them in here, never invent one. A `null` is left off the page, and
 * `npm run launch:gate` fails while a required one is still missing.
 */
export type CompanyField =
  | 'tradeName'
  | 'brand'
  | 'mersis'
  | 'taxOffice'
  | 'taxNumber'
  | 'address'
  | 'kep'
  | 'email'
  | 'phone'
  | 'registeredPhone';

/**
 * The legal form, from the tax certificate (vergi levhası, received 2026-12-16): a sole proprietorship in the
 * owner's own name, whose trade name is that name. A sole proprietor has a MERSİS number only when registered with
 * a chamber of commerce, so for one the tax office and tax number stand in for it.
 */
export type LegalForm = 'sole_proprietor' | 'company';
export const LEGAL_FORM: LegalForm = 'sole_proprietor';

export const COMPANY: Readonly<Record<CompanyField, string | null>> = {
  tradeName: 'Asma Awad M Aldebyani',
  brand: 'Aldebyani',
  mersis: '0999541295920001',
  taxOffice: 'Başakşehir',
  taxNumber: '0501236126',
  address: 'Kayabaşı Mah. Akzambak Sk. Adım İstanbul B2 No: 2 P, Başakşehir / İstanbul',
  kep: null,
  email: 'info@aldebyanigroup.com',
  /** The contact line customers call. */
  phone: '+90 505 061 15 68',
  /** The phone registered for the business (client, 2026-12-16), shown beside the contact line. */
  registeredPhone: '+90 551 000 43 29',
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
  'registeredPhone',
];

/** What iyzico's contact section needs before the merchant application, by legal form. */
export const REQUIRED_COMPANY_FIELDS: Readonly<Record<LegalForm, readonly CompanyField[]>> = {
  company: ['tradeName', 'mersis', 'address', 'kep', 'email', 'phone'],
  sole_proprietor: ['tradeName', 'taxOffice', 'taxNumber', 'address', 'kep', 'email', 'phone'],
};

export function missingCompanyFields(
  company: Readonly<Record<CompanyField, string | null>> = COMPANY,
  form: LegalForm = LEGAL_FORM,
): CompanyField[] {
  return REQUIRED_COMPANY_FIELDS[form].filter((field) => !company[field]?.trim());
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
