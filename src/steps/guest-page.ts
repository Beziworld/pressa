import { isAhead, refusesAhead } from '@/core/ahead';
import { type Guard, isWelcome } from '@/core/bots';
import { CACHE_TAG, hasCloudflare } from '@/core/cloudflare';
import { EDGE_HEADER, hasEdge } from '@/core/edge';
import { errorResponse } from '@/core/error-page';
import { SOURCE, t } from '@/core/i18n';
import { option } from '@/core/options';
import { countHit, keepPage, keptPage, madeAgain, mayMake, pagePlace, startPage } from '@/core/page-cache';
import { notingReads } from '@/core/reads';
import { SELF_AGENT } from '@/core/self';
import { measure } from '@/core/vitals';
import { isWeighing, noting, WEIGH } from '@/core/weight-notes';
import type { APIContext } from 'astro';
import { ruled, secure } from '@/steps/finish';
import { turnedAway } from '@/steps/stops';

/** Shows the kept copy of a page to an administrator, with a line that says when it was made. */
export async function keptCopy(request: Request, url: URL): Promise<Response> {
  const kept = keptPage(`${request.headers.get('host')}${url.pathname}`);
  if (!kept)
    return errorResponse(404, {
      request,
      title: t('Ta strona nie ma teraz kopii'),
      text: t('Powstanie, gdy otworzy ją ktoś niezalogowany.'),
    });
  const html = await kept.response.text();
  const words = t('Kopia dla gości z {time}', {
    time: new Date(kept.response.headers.get('X-Pressa-Made')!).toLocaleTimeString(SOURCE, { timeZone: option('timezone') }),
  });
  const bar = `<nav style="position:fixed;bottom:14px;left:50%;translate:-50%;z-index:9999;padding:12px 16px;border-radius:10px;background:#14171f;color:#fff;font:500 13px/1.3 system-ui,sans-serif">${words}. <a href="${url.pathname}" style="color:#fff">${t('Pokaż bez pamięci')}</a></nav>`;
  const end = html.lastIndexOf('</body>');
  return secure(
    new Response(end < 0 ? html : html.slice(0, end) + bar + html.slice(end), {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        // The copy runs the scripts it was kept with and no others.
        ...Object.fromEntries([...kept.response.headers].filter(([name]) => name.startsWith('content-security-policy'))),
      },
    }),
    true,
    true,
  );
}

export interface GuestPage {
  context: APIContext;
  url: URL;
  /** Draws the page and falls back to the plain theme when the chosen one fails. */
  draw: () => Promise<Response>;
  /** Draws the page without that fallback. */
  plain: () => Promise<Response>;
  visitor: Guard | null;
}
/** Answers somebody who is not signed in, from a kept copy when there is one. */
export async function guestPage({ context, url, draw, plain, visitor }: GuestPage): Promise<Response> {
  const started = performance.now();
  const { key, reason, keep } = await pagePlace(context.request, url);
  const refused = refusesAhead(context.request, key);
  if (refused) return refused;
  const own_ = context.request.headers.get('user-agent') === SELF_AGENT;
  // The site weighs its own page and wants to know what each plugin has added to it.
  if (isWeighing(context.request, url.pathname))
    return noting(async (added) => {
      const page = await plain();
      const whole = new Response(await page.text(), page);
      whole.headers.set(WEIGH, encodeURIComponent(JSON.stringify(added())));
      return secure(whole, true, true);
    });
  const make = async (): Promise<Response> => {
    const start = startPage();
    // A stream of events never ends, so it is passed on as it comes.
    const page = await notingReads(start.marks, async () => {
      const made = ruled(await draw(), false);
      return made.body && /^(text(?!\/event-stream)|application\/([\w.+-]*xml|json))/.test(made.headers.get('content-type') ?? '')
        ? new Response(await made.text(), made)
        : made;
    });
    return keepPage(
      keep && !page.headers.has('X-Pressa-Plain') ? key : '',
      page,
      [...context.cookies.headers()].length > 0,
      start,
      url.pathname,
    );
  };
  const kept = keptPage(key);
  if (!kept && visitor?.onlyKept) return turnedAway('limit');
  // The visitor gets the copy at once, and the next one gets the page made behind it.
  if (kept?.old && mayMake(key))
    void make()
      .catch((error) => console.error('[cache]', error))
      .finally(() => madeAgain(key));
  const response = kept?.response ?? (key ? await make() : await draw());
  if (!kept && response.headers.get('content-type')?.startsWith('text/html'))
    response.headers.set('X-Pressa-Cache', key ? 'miss' : `pass, ${reason}`);
  const seen = response.status === 200 && response.headers.get('content-type')?.startsWith('text/html');
  if (key && seen && !own_ && !isAhead(context.request)) {
    measure(url.pathname, 'server', performance.now() - started);
    countHit(context.request.headers.get('host') ?? '', context.url.pathname);
  }
  if (hasEdge() && !response.headers.has('Cache-Control') && seen)
    response.headers.set(
      'Cache-Control',
      key && response.headers.has(hasCloudflare() ? CACHE_TAG : 'X-Pressa-Made') ? EDGE_HEADER : 'private, no-store',
    );
  // Machine-readable reservation of the rights to text and data mining.
  if (!isWelcome('training') && seen) response.headers.set('TDM-Reservation', '1');
  return secure(response, false);
}
