import { CACHE_TAG } from '@/core/cloudflare';
import { inward, languageOfHost } from '@/core/domains';
import { errorResponse } from '@/core/error-page';
import { CONTROL } from '@/core/litespeed';
import { option, optionMap } from '@/core/options';
import { keptInTrouble, pagePlace } from '@/core/page-cache';
import { splitPath, withLanguage } from '@/core/i18n';
import { secure } from '@/steps/finish';
import type { APIContext } from 'astro';

/** An outage may last for hours and every request meets it, so the log hears about it once in a while. */
const EVERY = 60_000;
const told = { at: -EVERY, kept: 0 };
function tell(context: APIContext, error: Error): void {
  told.kept++;
  if (performance.now() - told.at < EVERY) return;
  console.error(
    `[503] ${context.request.method} ${context.url.pathname}: the database does not answer (${error.message})${told.kept > 1 ? `, ${told.kept} requests` : ''}`,
  );
  Object.assign(told, { at: performance.now(), kept: 0 });
}
/**
 * Answers while the database is away. Visitors get the copy of a page when there is one, made by
 * the settings this process has read last; everybody else hears that the site will be back.
 * Neither answer may stay in a cache on the way.
 */
export async function outagePage(context: APIContext, error: Error): Promise<Response> {
  const { request } = context;
  tell(context, error);
  if (
    request.method === 'GET' &&
    optionMap().size &&
    !option('maintenance') &&
    !/^\/(admin|pressa|api|_)(\/|$)/.test(context.url.pathname)
  ) {
    try {
      const url = new URL(context.url);
      const here = languageOfHost(request.headers.get('host'));
      if (here) url.pathname = inward(url.pathname, here);
      const response = keptInTrouble(
        await withLanguage(splitPath(url.pathname).language, true, async () => (await pagePlace(request, url)).key),
      );
      if (response) {
        for (const name of [CACHE_TAG, CONTROL, 'X-LiteSpeed-Tag']) response.headers.delete(name);
        response.headers.set('Cache-Control', 'no-store');
        return secure(response, false);
      }
    } catch (other) {
      console.error('[503]', (other as Error).message);
    }
  }
  return errorResponse(503, { request });
}
