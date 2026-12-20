import { robotsText } from '@/lib/seo/ai';
import { indexable, siteUrl } from '@/lib/seo/site';

/** Spec 0005 AC-30: disallow all until the site may be indexed. Written by hand for the Content-Signal line. */
export const dynamic = 'force-dynamic';

export function GET() {
  return new Response(robotsText(indexable(), siteUrl()), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
