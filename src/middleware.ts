import { leaveNotice } from '@/admin/page';
import { waitPage } from '@/admin/patient';
import { isWriter } from '@/core/access';
import { movedTo } from '@/core/address';
import { isInstalled, prepare } from '@/core/boot';
import { botOf, guard, noteCost } from '@/core/bots';
import { isOutage, withPatience } from '@/core/db';
import { isDemo } from '@/core/demo';
import { domainOf, inward, languageOfHost } from '@/core/domains';
import { mayEnter } from '@/core/door';
import { errorResponse } from '@/core/error-page';
import { Frozen, strictly, watchWrites } from '@/core/freeze';
import { numberOfFault, watchFaults } from '@/core/faults';
import { GUEST_COOKIE, guestUser, isGuestPass, isOpenToGuest } from '@/core/guest';
import { health, watchLeaving } from '@/core/health';
import { doAction } from '@/core/hooks';
import { CACHE_TAG } from '@/core/cloudflare';
import { closed, isShared } from '@/core/litespeed';
import { isLanguage, languageOfBrowser, mainLanguage, PANEL, SOURCE, splitPath, withLanguage } from '@/core/i18n';
import { pack } from '@/core/pack';
import { withoutPlugins } from '@/core/permissions';
import { isForeignRoute, pluginRoute } from '@/core/plugins';
import { DEV_COOKIE, newProfile, profiled } from '@/core/profile';
import { isWatcher, metrics, noteAnswer } from '@/core/pulse';
import { siteUrl } from '@/core/render';
import { isPrivate, timingOf } from '@/core/server-timing';
import { noteVisit } from '@/core/rest';
import { noteCost as noteCost_, noteKnown, noteRequest, stopFor, stopPage, wakeShield } from '@/core/shield';
import { COPY_PATH, copyState, isLetIn, visitCopy } from '@/core/test-copy';
import { can, sessionUser } from '@/core/users';
import { duringRelease, LOOK_COOKIE, releaseSeen } from '@/core/releases';
import { duringVisit } from '@/core/visit';
import type { APIContext, MiddlewareHandler, MiddlewareNext } from 'astro';
import { defineMiddleware } from 'astro:middleware';
import { addBar, complete, rebase, secure, settle } from '@/steps/finish';
import { addressOf, isAmbiguous, isStaff, OPEN, sameOrigin, SIGNED, UNREADABLE } from '@/steps/rules';
import { outagePage } from '@/steps/outage';
import { serve } from '@/steps/serve';
import { demoStop, frozenAnswer, frozenStop, guestStop, turnedAway, unblock } from '@/steps/stops';

watchWrites();
export const onRequest = defineMiddleware(async (context, next) => {
  const begun = performance.now();
  const response = closed(await pack(context.request, await rebase(context.request, await answer(context, next))));
  if (!context.url.pathname.startsWith('/_')) noteAnswer(response.status, performance.now() - begun);
  return response;
});

/** Milliseconds a visitor waits for one statement. In the panel large tables get their time. */
const PATIENCE = 30_000;
async function answer(context: APIContext, next: MiddlewareNext): Promise<Response> {
  try {
    return (await (context.url.pathname.startsWith('/admin')
      ? handle(context, next)
      : withPatience(PATIENCE, () => handle(context, next)))) as Response;
  } catch (error: any) {
    if (error instanceof TypeError && UNREADABLE.test(error.message)) return errorResponse(400, { request: context.request });
    if (isOutage(error)) return outagePage(context, error);
    if (import.meta.env.DEV) throw error;
    const report = [`[500] ${context.request.method} ${context.url.pathname}`, error];
    console.error(...report);
    return errorResponse(500, { request: context.request, number: numberOfFault(...report) });
  }
}

const handle: MiddlewareHandler = async (context, next) => {
  const { request, locals, cookies } = context;
  let { url } = context;
  // Only the framework's own addresses skip the preparation below. The catch-all page cannot be drawn without it.
  if (url.pathname.startsWith('/_')) return context.routePattern === '/[...path]' ? errorResponse(404, { request }) : next();
  let path = url.pathname.replace(/\/+$/, '') || '/';
  if (isAmbiguous(path, context.routePattern)) return errorResponse(404, { request });
  // A copy for tests answers only the site it belongs to.
  if (!isLetIn(request)) return new Response(null, { status: 403 });
  if (path === '/pressa/health') return health(request);
  if (path === '/pressa/metrics') {
    if (!(await isInstalled())) return new Response(null, { status: 404 });
    await prepare();
    return isWatcher(request)
      ? new Response(await metrics(), {
          headers: { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' },
        })
      : new Response(null, { status: 404 });
  }
  if (path === '/admin/wait') return waitPage(context, (notice) => leaveNotice(context, notice));
  watchLeaving();
  watchFaults();
  locals.user = null;
  const forwarded = process.env.TRUST_PROXY === '1' ? request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() : undefined;
  locals.address = forwarded || addressOf(context);
  const refused = (): Response =>
    errorResponse(403, {
      request,
      title: 'Nie przyjęliśmy tego formularza',
      text: 'Został wysłany z innej witryny. Otwórz stronę ponownie i spróbuj jeszcze raz.',
    });
  // Which addresses of plugins take data from other servers is known only after the plugins have started.
  const foreign = !sameOrigin(request, url);
  if (foreign && !path.startsWith('/pressa/')) return refused();

  if (!(await isInstalled()))
    return path === '/admin/install'
      ? withLanguage(languageOfBrowser(request.headers.get('accept-language')) ?? 'en', false, async () => secure(await next(), true))
      : context.redirect('/admin/install', 302);
  await prepare();
  // Addresses that do harm are sent away before anything is read for them.
  const begun = performance.now();
  await wakeShield();
  const stop = stopFor(locals.address);
  if (path === COPY_PATH || path.startsWith(`${COPY_PATH}/`)) {
    const user = await sessionUser(cookies.get('pressa_session')?.value);
    if (!user) return context.redirect(`/admin/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
    return isWriter(user) && copyState() ? visitCopy(request, url) : errorResponse(404, { request });
  }
  if (path === '/pressa/unblock') return unblock(context, stop);
  if (stop && !(await isStaff(cookies.get('pressa_session')?.value))) return stopPage(request, stop, locals.address, false);
  const shieldTime = performance.now() - begun;
  const refusal = isDemo() ? await demoStop(context, path) : null;
  if (refusal) return refusal;
  const moved = movedTo(request, url);
  if (moved) return new Response(null, { status: 301, headers: { Location: moved } });
  if (!SIGNED.includes(path)) noteVisit();
  if (
    foreign &&
    !isForeignRoute(path) &&
    !(path === '/pressa/comment' && url.searchParams.has('stop')) &&
    !/^\/pressa\/sso\/[\w-]+\/(acs|logout)$/.test(path)
  )
    return refused();
  // On the domain of a language its prefix is understood by itself.
  const here = languageOfHost(request.headers.get('host'));
  if (here) {
    if (path === '/admin' || path.startsWith('/admin/')) return context.redirect(siteUrl(path), 302);
    url = new URL(url);
    url.pathname = inward(url.pathname, here);
    path = url.pathname.replace(/\/+$/, '') || '/';
  }
  const go: MiddlewareNext = (to) => next(to ?? (here ? `${url.pathname}${url.search}` : undefined));
  const admin = path === '/admin' || path.startsWith('/admin/');
  if (admin && !mayEnter(locals.address))
    return errorResponse(403, {
      title: 'Panel jest zamknięty dla tego adresu',
      text: 'Właściciel witryny ograniczył dostęp do panelu do wybranych adresów IP.',
    });
  if (path === '/admin/install') return context.redirect('/admin', 302);
  locals.user = await sessionUser(cookies.get('pressa_session')?.value);
  if (admin && !locals.user && !OPEN.includes(path) && path !== '/admin/guest' && (await isGuestPass(cookies.get(GUEST_COOKIE)?.value))) {
    if (!isOpenToGuest(path, request.method)) return guestStop(context, path);
    locals.user = guestUser();
  }

  const place = splitPath(url.pathname);
  // The old address of a page leads to the domain of its language; people who work on the site stay where they are signed in.
  const domain =
    !here &&
    !admin &&
    !locals.user &&
    request.method === 'GET' &&
    !['preview', 'shared', 'customize', 'look'].some((name) => url.searchParams.has(name))
      ? domainOf(place.language)
      : '';
  if (domain) return new Response(null, { status: 301, headers: { Location: `${domain}${place.path}${url.search}` } });
  // Somebody who has not signed in is spoken to in the language of the browser, and so is everybody on a site for trying out.
  const chosen = isLanguage(locals.user?.language) ? locals.user.language : '';
  const code = !admin
    ? place.language
    : chosen ||
      (!locals.user || isDemo() ? languageOfBrowser(request.headers.get('accept-language')) : undefined) ||
      (PANEL.includes(mainLanguage()) ? mainLanguage() : SOURCE);
  // Only somebody who manages plugins can switch them off for themselves; the cookie alone means nothing.
  const off = can(locals.user, 'manage_plugins')
    ? (cookies.get('pressa_without')?.value ?? '')
        .split('.')
        .filter((slug) => /^[\w-]{1,60}$/.test(slug))
        .slice(0, 50)
    : [];
  const bar = cookies.get(DEV_COOKIE)?.value === '1' && can(locals.user, 'manage_plugins');
  const timed = can(locals.user, '*');
  const profile = bar || timed ? newProfile() : null;
  return profiled(profile, () =>
    withoutPlugins(off, () =>
      duringVisit({ request, url, user: locals.user, address: locals.address }, () =>
        withLanguage(code, !admin, async () => {
          const started = performance.now();
          const visitor = admin || locals.user || SIGNED.includes(path) ? null : await guard(request, path, locals.address);
          noteCost_(shieldTime + performance.now() - started);
          if (locals.user && isWriter(locals.user))
            void noteKnown(locals.address).catch((error) => console.error('[shield]', error.message));
          // Only pages are shown as after a release; programs and the editor always get what is stored.
          const release =
            !admin && locals.user && ['GET', 'HEAD'].includes(request.method) && !/^\/(api|pressa|uploads)(\/|$)/.test(path)
              ? await releaseSeen(locals.user, cookies.get(LOOK_COOKIE)?.value)
              : null;
          if (release) locals.release = { id: release.id, name: release.name };
          // Programs that only read, and what plugins do on their own addresses, may write nothing but notes while changes are frozen.
          const reading =
            path.startsWith('/api/graphql') ||
            path.startsWith('/api/mcp') ||
            (request.method === 'GET' && path.startsWith('/pressa/') && !!pluginRoute(path.slice(8)));
          const answered = async (): Promise<Response> => {
            const stopped = frozenStop(context, path);
            if (stopped) return stopped;
            const work = (): Promise<Response> => serve(context, go, url, path, admin, place.path, visitor);
            try {
              return await (reading ? strictly(work) : work());
            } catch (error) {
              if (error instanceof Frozen) return frozenAnswer(context, path);
              throw error;
            }
          };
          const page = await settle(
            await complete(
              visitor?.refuse ? turnedAway(visitor.refuse) : await (release ? duringRelease(release, answered) : answered()),
              admin,
            ),
            admin,
            here,
            path,
          );
          if (visitor) noteCost(visitor, performance.now() - started, page.status === 429 || !!visitor.refuse);
          const response = profile && bar && page.headers.get('content-type')?.startsWith('text/html') ? await addBar(page, profile) : page;
          if (profile && timed && isPrivate(response) && !isShared(response) && !response.headers.has(CACHE_TAG))
            response.headers.set('Server-Timing', timingOf(profile));
          if (!locals.user && !SIGNED.includes(path))
            void noteRequest(request, path, locals.address, response.status).catch((error) => console.error('[shield]', error.message));
          // The browser itself reports a page that the web server may hand out again.
          if (
            !admin &&
            !SIGNED.includes(path) &&
            !(
              (isShared(response) || response.headers.has(CACHE_TAG)) &&
              response.headers.get('content-type')?.startsWith('text/html') &&
              !botOf(request.headers)
            )
          )
            void doAction('page.served', {
              request,
              url,
              user: locals.user,
              address: locals.address,
              status: response.status,
              type: response.headers.get('content-type') ?? '',
            }).catch((error) => console.error('[served]', error));
          return response;
        }),
      ),
    ),
  );
};
