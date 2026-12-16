/**
 * Whether a lawyer has reviewed the legal texts (B10, D235). Until then the legal pages stay visible, so iyzico can
 * check the site, but out of search (`legalPageIsFinal`), and `npm run launch:gate` fails. Set it to `true` only when
 * the owner confirms the lawyer's sign-off, in the same change as the lawyer's corrections.
 */
export const LEGAL_REVIEWED = false;
