import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';

import { AdminShell } from '@/components/features/admin/AdminShell';
import { adminClientMessages } from '@/lib/i18n/client-messages';
import { PRIVATE_PAGE_METADATA } from '@/lib/navigation/menus';

export const metadata = PRIVATE_PAGE_METADATA;

/**
 * The admin console. R25 (4), spec 0011-21: the admin only catalogues reach the browser here, in a provider of their
 * own, never on a customer's or a provider's page.
 */
export default async function Layout({ children }: { children: ReactNode }) {
  const messages = adminClientMessages(await getMessages());
  return (
    <NextIntlClientProvider messages={messages}>
      <AdminShell>{children}</AdminShell>
    </NextIntlClientProvider>
  );
}
