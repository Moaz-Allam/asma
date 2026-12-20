import { llmsFullText } from '@/lib/seo/ai';
import { indexable } from '@/lib/seo/site';

/** For AI search tools (llmstxt.org). Not found until the site may be indexed, like the sitemap. */
export const dynamic = 'force-dynamic';

export async function GET() {
  if (!indexable()) return new Response('Not found\n', { status: 404 });
  return new Response(await llmsFullText(), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
