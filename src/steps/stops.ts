import { leaveNotice } from '@/admin/page';
import { demoReason, demoRefuses, keepDemo } from '@/core/demo';
import { errorResponse } from '@/core/error-page';
import { frozenText, isFrozen, isRefused, tryAgainIn } from '@/core/freeze';
import { isOpenToGuest } from '@/core/guest';
import { t } from '@/core/i18n';
import { isSteadyRoute } from '@/core/plugins';
import { comeBack, sendWay, type Stop, stopPage } from '@/core/shield';
import type { APIContext } from 'astro';

/** Sends the owner a link, or takes one back. */
export async function unblock(context: APIContext, stop: Stop | null): Promise<Response> {
  const { request, url, locals } = context;
  if (request.method === 'POST') {
    if (stop) await sendWay(locals.address).catch((error) => console.error('[shield]', error.message));
    return stop ? stopPage(request, stop, locals.address, true) : context.redirect('/', 303);
  }
  if (await comeBack(url.searchParams.get('at') ?? '', url.searchParams.get('key') ?? ''))
    return errorResponse(200, {
      request,
      title: 'Adres jest odblokowany',
      text: 'Możesz wrócić do panelu. Ten adres nie zostanie już zablokowany.',
      home: '/admin',
    });
  return errorResponse(403, { request, title: 'Ten link już nie działa', text: 'Wejdź na stronę jeszcze raz i poproś o nowy.' });
}

/** A short answer for programs, because a designed page would cost more than the one they asked for. */
export const turnedAway = (why: 'rules' | 'limit'): Response =>
  why === 'rules'
    ? new Response('The owner of this site does not allow this program. See /robots.txt.\n', {
        status: 403,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    : new Response('Too many requests. Please come back later.\n', {
        status: 429,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' },
      });

/** A guest who tries to change something, or to open a closed screen, hears why and stays where they were. */
export function guestStop(context: APIContext, path: string): Response {
  const changes = !['GET', 'HEAD'].includes(context.request.method);
  const text = changes ? t('W trybie gościa nic nie zapisujemy.') : t('Tego ekranu nie pokazujemy gościom.');
  if (path.startsWith('/admin/api/') || context.request.headers.has('x-requested-with'))
    return Response.json({ ok: false, text, error: text }, { status: 403 });
  if (!changes)
    return errorResponse(403, {
      title: text,
      text: t('Są na nim dane ludzi albo ustawienia, które powinny zostać między właścicielami witryny.'),
      home: '/admin',
    });
  leaveNotice(context, { ok: false, text });
  return context.redirect(isOpenToGuest(path, 'GET') ? path + context.url.search : '/admin', 303);
}

/**
 * Says that nothing was saved, as 503, so that a payment operator or another program sends the
 * same again later and nobody takes a lost message for an accepted one.
 */
export function frozenAnswer(context: APIContext, path: string): Response {
  const { request } = context;
  const text = frozenText();
  const headers = { 'Retry-After': String(tryAgainIn()), 'Cache-Control': 'no-store' };
  if (path.startsWith('/api/scim/'))
    return new Response(JSON.stringify({ schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '503', detail: text }), {
      status: 503,
      headers: { ...headers, 'Content-Type': 'application/scim+json' },
    });
  if (
    path.startsWith('/admin/api/') ||
    path.startsWith('/api/') ||
    request.headers.has('x-requested-with') ||
    /\bjson\b/.test(request.headers.get('accept') ?? '')
  )
    return Response.json({ ok: false, state: 'error', text, error: text }, { status: 503, headers });
  const response = errorResponse(503, {
    request,
    title: t('Zmiany są wstrzymane'),
    text,
    home: path.startsWith('/admin') ? '/admin' : undefined,
  });
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}
/** Refuses a request that would write while changes are frozen. Returns null when it may go on. */
export const frozenStop = (context: APIContext, path: string): Response | null =>
  isFrozen() && isRefused(context.request.method, path, context.url.searchParams, isSteadyRoute) ? frozenAnswer(context, path) : null;

/** The demonstration refuses what would spoil it for the next person. Returns null when the request may go on. */
export async function demoStop(context: APIContext, path: string): Promise<Response | null> {
  const { request, url } = context;
  await keepDemo();
  if (demoRefuses(path, request.method)) {
    if (
      path.startsWith('/admin/api/') ||
      request.headers.has('x-requested-with') ||
      request.headers.get('accept')?.includes('application/json')
    )
      return Response.json({ ok: false, text: demoReason(), error: demoReason() }, { status: 403 });
    if (['GET', 'HEAD'].includes(request.method) || !path.startsWith('/admin'))
      return errorResponse(403, {
        request,
        title: t('Tego nie ma w wersji demonstracyjnej'),
        text: t('Zainstaluj Pressę u siebie, żeby zobaczyć ten ekran.'),
        home: '/admin',
      });
    leaveNotice(context, { ok: false, text: demoReason() });
    return context.redirect(path + url.search, 303);
  }
  return null;
}
