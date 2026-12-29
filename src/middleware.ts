import { comeBack, noteCost as noteCost_, noteKnown, noteRequest, sendWay, stopFor, stopPage, wakeShield, type Stop } from '@/core/shield';
import { COPY_PATH, copyState, isLetIn, visitCopy } from '@/core/test-copy';
import { waitPage } from '@/admin/patient';
import { leaveNotice } from '@/admin/page';
import { GUEST_COOKIE, guestUser, isGuestPass, isOpenToGuest } from '@/core/guest';
import { developerBar } from '@/core/developer-bar';
import { DEV_COOKIE, newProfile, profiled, type Profile } from '@/core/profile';
import { isForeignRoute } from '@/core/plugins';
import { duringVisit } from '@/core/visit';
import { withoutPlugins } from '@/core/permissions';
import type { APIContext, MiddlewareHandler, MiddlewareNext } from 'astro';
import { defineMiddleware } from 'astro:middleware';
import { isWriter } from '@/core/access';
import { isInstalled, prepare } from '@/core/boot';
import { mayEnter } from '@/core/door';
import { errorResponse } from '@/core/error-page';
import { freshAddresses } from '@/core/media';
import { applyFilters, doAction } from '@/core/hooks';
import { isLanguage, languageOfBrowser, mainLanguage, own, PANEL, SOURCE, splitPath, t, withLanguage } from '@/core/i18n';
import { option } from '@/core/options';
import { scriptPolicy } from '@/core/scripts';
import { countRedirect, findRedirect } from '@/core/redirects';
import { indexKey } from '@/core/seo';
import { siteUrl } from '@/core/render';
import { noteVisit } from '@/core/rest';
import { movedTo } from '@/core/address';
import { watchFaults } from '@/core/faults';
import { health, watchLeaving } from '@/core/health';
import { guard, isWelcome, noteCost, type Guard } from '@/core/bots';
import { rebaseHtml, requestBase } from '@/core/base';
import { demoReason, demoRefuses, isDemo, keepDemo } from '@/core/demo';
import { numberOfFault } from '@/core/faults';
import { isPlainTheme, PLAIN } from '@/core/themes';
import { isWatcher, metrics, noteAnswer } from '@/core/pulse';
import { countHit, keepPage, keptPage, madeAgain, mayMake, pagePlace, startPage } from '@/core/page-cache';
import { domainOf, hasDomains, inward, languageOfHost, outward, outwardHtml, ownMap, wholeAddresses } from '@/core/domains';
import { EDGE_HEADER, hasEdge } from '@/core/edge';
import { notingReads } from '@/core/reads';
import { pack } from '@/core/pack';
import { SELF_AGENT } from '@/core/self';
import { isWeighing, noting, WEIGH } from '@/core/weight-notes';
import { measure } from '@/core/vitals';
import { parts } from '@/core/parts';
import { PHONE_COOKIE, readPhoneLook } from '@/core/look-phone';
import { isRequired } from '@/core/two-factor';
import { can, sessionUser } from '@/core/users';

const SIGNED = ['/pressa/schedule', '/pressa/config', '/pressa/hub', '/pressa/move', '/pressa/hello', '/pressa/copy', '/pressa/deploy'];
const OPEN = ['/admin/guest', '/admin/sw.js', '/admin/login', '/admin/passkey', '/admin/reset', '/admin/register', '/admin/install'];

/** Accepts state-changing requests only from pages of this site. */
function sameOrigin(request: Request, url: URL): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
  // The API ignores cookies, and the addresses of the command line check their own signature.
  if (url.pathname.startsWith('/api/') || SIGNED.includes(url.pathname)) return true;
  const origin = request.headers.get('origin');
  if (!origin || origin === 'null') return request.headers.get('sec-fetch-site') === 'same-origin';
  return [new URL(siteUrl()).host, request.headers.get('host') ?? url.host].includes(URL.canParse(origin) ? new URL(origin).host : '');
}

const areaOf = (address: string): string => /^\/(admin|api|pressa)(?=\/|$)/.exec(address)?.[1] ?? '';
/**
 * Whether an address was read in two ways: a backslash hidden in it leads the router to one part
 * of the application and the rules of access to another. No honest address does that.
 */
const isAmbiguous = (path: string, pattern = ''): boolean => !!areaOf(pattern) && areaOf(pattern) !== areaOf(path);

const OUTAGE = /^(ECONN|ETIMEDOUT|ENOTFOUND|PROTOCOL_|ER_(ACCESS_DENIED|DBACCESS|BAD_DB|CON_COUNT|SERVER_SHUTDOWN)|ERR_SQLITE)/;
export const onRequest = defineMiddleware(async (context, next) => {
  const begun = performance.now();
  const response = await pack(context.request, await rebase(context.request, await answer(context, next)));
  if (!context.url.pathname.startsWith('/_')) noteAnswer(response.status, performance.now() - begun);
  return response;
});

async function answer(context: APIContext, next: MiddlewareNext): Promise<Response> {
  try {
    return (await handle(context, next)) as Response;
  } catch (error: any) {
    const status = OUTAGE.test(String(error?.code ?? '')) ? 503 : 500;
    if (status === 500 && import.meta.env.DEV) throw error;
    const report = [`[${status}] ${context.request.method} ${context.url.pathname}`, error];
    console.error(...report);
    return errorResponse(status, { request: context.request, number: status === 500 ? numberOfFault(...report) : '' });
  }
}

/** Pages of a site in a subfolder leave with the folder added to their links. */
async function rebase(request: Request, response: Response): Promise<Response> {
  const base = requestBase(request);
  if (!base || !response.headers.get('content-type')?.startsWith('text/html') || !response.body) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(rebaseHtml(await response.text(), base), { status: response.status, statusText: response.statusText, headers });
}

/** A visitor who has already left has no address any more. That is their right and not a fault of the site. */
const addressOf = (context: APIContext): string => { try { return context.clientAddress ?? ''; } catch { return ''; } };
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
  if (path === '/pressa/metrics') { if (!(await isInstalled())) return new Response(null, { status: 404 }); await prepare(); return isWatcher(request) ? new Response(await metrics(), { headers: { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' } }) : new Response(null, { status: 404 }); }
  if (path === '/admin/wait') return waitPage(context, (notice) => leaveNotice(context, notice));
  watchLeaving();
  watchFaults();
  locals.user = null;
  const forwarded = process.env.TRUST_PROXY === '1' ? request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() : undefined;
  locals.address = forwarded || addressOf(context);
  const refused = (): Response => errorResponse(403, { request, title: 'Nie przyjęliśmy tego formularza', text: 'Został wysłany z innej witryny. Otwórz stronę ponownie i spróbuj jeszcze raz.' });
  // Which addresses of plugins take data from other servers is known only after the plugins have started.
  const foreign = !sameOrigin(request, url);
  if (foreign && !path.startsWith('/pressa/')) return refused();

  if (!(await isInstalled())) return path === '/admin/install' ? withLanguage(languageOfBrowser(request.headers.get('accept-language')) ?? 'en', false, async () => secure(await next(), true)) : context.redirect('/admin/install', 302);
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
  if (isDemo()) {
    await keepDemo();
    if (demoRefuses(path, request.method)) {
      if (path.startsWith('/admin/api/') || request.headers.has('x-requested-with') || request.headers.get('accept')?.includes('application/json')) return Response.json({ ok: false, text: demoReason(), error: demoReason() }, { status: 403 });
      if (['GET', 'HEAD'].includes(request.method) || !path.startsWith('/admin')) return errorResponse(403, { request, title: t('Tego nie ma w wersji demonstracyjnej'), text: t('Zainstaluj Pressę u siebie, żeby zobaczyć ten ekran.'), home: '/admin' });
      leaveNotice(context, { ok: false, text: demoReason() });
      return context.redirect(path + url.search, 303);
    }
  }
  const moved = movedTo(request, url);
  if (moved) return new Response(null, { status: 301, headers: { Location: moved } });
  if (!SIGNED.includes(path)) noteVisit();
  if (foreign && !isForeignRoute(path) && !(path === '/pressa/comment' && url.searchParams.has('stop')) && !/^\/pressa\/sso\/[\w-]+\/(acs|logout)$/.test(path)) return refused();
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
  if (admin && !mayEnter(locals.address)) return errorResponse(403, { title: 'Panel jest zamknięty dla tego adresu', text: 'Właściciel witryny ograniczył dostęp do panelu do wybranych adresów IP.' });
  if (path === '/admin/install') return context.redirect('/admin', 302);
  locals.user = await sessionUser(cookies.get('pressa_session')?.value);
  if (admin && !locals.user && !OPEN.includes(path) && path !== '/admin/guest' && (await isGuestPass(cookies.get(GUEST_COOKIE)?.value))) {
    if (!isOpenToGuest(path, request.method)) return guestStop(context, path);
    locals.user = guestUser();
  }

  const place = splitPath(url.pathname);
  // The old address of a page leads to the domain of its language; people who work on the site stay where they are signed in.
  const domain = !here && !admin && !locals.user && request.method === 'GET' && !['preview', 'shared', 'customize', 'look'].some((name) => url.searchParams.has(name)) ? domainOf(place.language) : '';
  if (domain) return new Response(null, { status: 301, headers: { Location: `${domain}${place.path}${url.search}` } });
  // Somebody who has not signed in is spoken to in the language of the browser, and so is everybody on a site for trying out.
  const chosen = isLanguage(locals.user?.language) ? locals.user.language : '';
  const code = !admin ? place.language : chosen || (!locals.user || isDemo() ? languageOfBrowser(request.headers.get('accept-language')) : undefined) || (PANEL.includes(mainLanguage()) ? mainLanguage() : SOURCE);
  // Only somebody who manages plugins can switch them off for themselves; the cookie alone means nothing.
  const off = can(locals.user, 'manage_plugins') ? (cookies.get('pressa_without')?.value ?? '').split('.').filter((slug) => /^[\w-]{1,60}$/.test(slug)).slice(0, 50) : [];
  const profile = cookies.get(DEV_COOKIE)?.value === '1' && can(locals.user, 'manage_plugins') ? newProfile() : null;
  return profiled(profile, () => withoutPlugins(off, () => duringVisit({ request, url, user: locals.user, address: locals.address }, () => withLanguage(code, !admin, async () => {
    const started = performance.now();
    const visitor = admin || locals.user || SIGNED.includes(path) ? null : await guard(request, path, locals.address);
    noteCost_(shieldTime + performance.now() - started);
    if (locals.user && isWriter(locals.user)) void noteKnown(locals.address).catch((error) => console.error('[shield]', error.message));
    const page = await settle(await complete(visitor?.refuse ? turnedAway(visitor.refuse) : await serve(context, go, url, path, admin, place.path, visitor), admin), admin, here, path);
    if (visitor) noteCost(visitor, performance.now() - started, page.status === 429 || !!visitor.refuse);
    const response = profile && page.headers.get('content-type')?.startsWith('text/html') ? await addBar(page, profile) : page;
    if (!locals.user && !SIGNED.includes(path)) void noteRequest(request, path, locals.address, response.status).catch((error) => console.error('[shield]', error.message));
    if (!admin && !SIGNED.includes(path)) void doAction('page.served', { request, url, user: locals.user, address: locals.address, status: response.status, type: response.headers.get('content-type') ?? '' }).catch((error) => console.error('[served]', error));
    return response;
  }))));
};
/** People who work on the site come in also from a blocked address, for example a shared one of an office. */
const isStaff = async (session: string | undefined): Promise<boolean> => { const user = session ? await sessionUser(session) : null; return !!user && isWriter(user); };
/** Sends the owner a link, or takes one back. */
async function unblock(context: APIContext, stop: Stop | null): Promise<Response> {
  const { request, url, locals } = context;
  if (request.method === 'POST') { if (stop) await sendWay(locals.address).catch((error) => console.error('[shield]', error.message)); return stop ? stopPage(request, stop, locals.address, true) : context.redirect('/', 303); }
  if (await comeBack(url.searchParams.get('at') ?? '', url.searchParams.get('key') ?? '')) return errorResponse(200, { request, title: 'Adres jest odblokowany', text: 'Możesz wrócić do panelu. Ten adres nie zostanie już zablokowany.', home: '/admin' });
  return errorResponse(403, { request, title: 'Ten link już nie działa', text: 'Wejdź na stronę jeszcze raz i poproś o nowy.' });
}
/** A short answer for programs, because a designed page would cost more than the one they asked for. */
const turnedAway = (why: 'rules' | 'limit'): Response => (why === 'rules'
  ? new Response('The owner of this site does not allow this program. See /robots.txt.\n', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  : new Response('Too many requests. Please come back later.\n', { status: 429, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '60' } }));
/** Shows the kept copy of a page to an administrator, with a line that says when it was made. */
async function keptCopy(request: Request, url: URL): Promise<Response> {
  const kept = keptPage(`${request.headers.get('host')}${url.pathname}`);
  if (!kept) return errorResponse(404, { request, title: t('Ta strona nie ma teraz kopii'), text: t('Powstanie, gdy otworzy ją ktoś niezalogowany.') });
  const html = await kept.response.text();
  const words = t('Kopia dla gości z {time}', { time: new Date(kept.response.headers.get('X-Pressa-Made')!).toLocaleTimeString(SOURCE, { timeZone: option('timezone') }) });
  const bar = `<nav style="position:fixed;bottom:14px;left:50%;translate:-50%;z-index:9999;padding:12px 16px;border-radius:10px;background:#14171f;color:#fff;font:500 13px/1.3 system-ui,sans-serif">${words}. <a href="${url.pathname}" style="color:#fff">${t('Pokaż bez pamięci')}</a></nav>`;
  const end = html.lastIndexOf('</body>');
  return secure(new Response(end < 0 ? html : html.slice(0, end) + bar + html.slice(end), { headers: { 'Content-Type': 'text/html; charset=utf-8' } }), true, true);
}
/** A guest who tries to change something, or to open a closed screen, hears why and stays where they were. */
function guestStop(context: APIContext, path: string): Response {
  const changes = !['GET', 'HEAD'].includes(context.request.method);
  const text = changes ? t('W trybie gościa nic nie zapisujemy.') : t('Tego ekranu nie pokazujemy gościom.');
  if (path.startsWith('/admin/api/') || context.request.headers.has('x-requested-with')) return Response.json({ ok: false, text, error: text }, { status: 403 });
  if (!changes) return errorResponse(403, { title: text, text: t('Są na nim dane ludzi albo ustawienia, które powinny zostać między właścicielami witryny.'), home: '/admin' });
  leaveNotice(context, { ok: false, text });
  return context.redirect(isOpenToGuest(path, 'GET') ? path + context.url.search : '/admin', 303);
}
/** Adds the developer bar to a finished page; the page has headers for one person already. */
async function addBar(response: Response, profile: Profile): Promise<Response> {
  const html = await response.text();
  const end = html.lastIndexOf('</body>');
  return new Response(end < 0 ? html : `${html.slice(0, end)}${developerBar(profile)}${html.slice(end)}`, response);
}

/** Reads the whole page while its language is still set and before the headers are sent, so a failing template becomes an error page. */
async function complete(response: Response, admin: boolean): Promise<Response> {
  if (!response.headers.get('content-type')?.startsWith('text/html') || !response.body) return response;
  return new Response(admin ? await response.text() : freshAddresses(await response.text()), response);
}

/** Addresses of languages with domains of their own, in the form for the domain this page is read from. */
async function settle(response: Response, admin: boolean, here: string, path: string): Promise<Response> {
  if (admin || !hasDomains()) return response;
  const location = response.headers.get('location');
  if (location) response.headers.set('Location', location.startsWith('/') ? outward(location, here) : wholeAddresses(location));
  const type = response.headers.get('content-type') ?? '';
  if (!response.body || !/^(text\/(html|plain|markdown)|application\/([\w.+-]*xml))/.test(type) || path.startsWith('/uploads/')) return response;
  const body = await response.text();
  const own = here ? domainOf(here) : '';
  return new Response(/^\/sitemap(-(\d+|news))?\.xml$/.test(path) ? ownMap(body, here) : type.startsWith('text/html') ? outwardHtml(body, here) : path === '/robots.txt' && own ? body.replaceAll(siteUrl(), own) : wholeAddresses(body), response);
}
async function serve(context: APIContext, next: MiddlewareNext, url: URL, path: string, admin: boolean, inner: string, visitor: Guard | null): Promise<Response> {
  const { locals } = context;
  if (admin && !OPEN.includes(path) && !locals.user) return context.redirect(`/admin/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
  // Until a required second step is set up, the account can only open the screen that sets it up.
  if (locals.user && isRequired(locals.user) && path !== '/admin/security' && path !== '/admin/login') {
    if (admin) return context.redirect('/admin/security', 302);
    locals.user = null;
  }
  if (!admin && option('maintenance') && !isWriter(locals.user) && !SIGNED.includes(path)) {
    if ((await parts('works')).length) return secure(await next('/pressa/works'), true);
    const response = errorResponse(503, { title: t('Trwają prace'), text: option('maintenance_text') ? own(option('maintenance_text')) : t('Zmieniamy coś na lepsze. Zajrzyj tu za chwilę.') });
    response.headers.set('Retry-After', '600');
    return secure(response, true);
  }
  if (!admin) {
    if (indexKey() && path === `/${indexKey()}.txt`) return new Response(indexKey(), { headers: { 'Content-Type': 'text/plain' } });
    const moved = SIGNED.includes(path) || path.startsWith('/uploads/') || path.startsWith('/api/') || path.startsWith('/pressa/share/') || url.searchParams.has('shared') ? null : await findRedirect(url.pathname, url.search);
    if (moved) {
      void countRedirect(moved.rule.id).catch((error) => console.error('[redirect]', error));
      if (moved.rule.code === 410) return errorResponse(410, { request: context.request });
      return new Response(null, { status: moved.rule.code, headers: { Location: moved.location } });
    }
    const response = await applyFilters('request', null, url);
    if (response) return response;
  }
  if (url.searchParams.has('customize') && can(locals.user, 'manage_themes')) {
    locals.preview = { theme: url.searchParams.get('customize'), values: option(`customize_${locals.user!.id}`, {}) };
  }
  // A signed link shows an appearance that is not saved yet on a phone where nobody is signed in.
  const wantedLook = url.searchParams.get('look');
  const phone = readPhoneLook(wantedLook ?? context.cookies.get(PHONE_COOKIE)?.value);
  if (wantedLook !== null && !admin) {
    if (phone) context.cookies.set(PHONE_COOKIE, wantedLook, { path: '/', httpOnly: true, sameSite: 'lax', secure: siteUrl().startsWith('https:'), maxAge: 3600 }); else context.cookies.delete(PHONE_COOKIE, { path: '/' });
    return context.redirect(url.pathname, 303);
  }
  if (phone && !admin && !locals.preview) locals.preview = { theme: phone.theme, values: option(`customize_${phone.user}`, {}), phone: true };
  // A theme with a fault gives way to the plain one, so people can still read what they came for.
  const draw = async (): Promise<Response> => {
    const go = async (): Promise<Response> => { const made = await (feed ? next('/feed') : next()); return !admin && made.headers.get('content-type')?.startsWith('text/html') ? new Response(await made.text(), made) : made; };
    if (admin || !['GET', 'HEAD'].includes(context.request.method) || locals.preview || isPlainTheme()) return go();
    try { return await go(); } catch (error) {
      if (OUTAGE.test(String((error as { code?: string }).code ?? ''))) throw error;
      locals.preview = { theme: PLAIN, values: {} };
      const page = await go();
      console.error(`[theme] ${option('theme')} failed on ${url.pathname}`, error);
      page.headers.set('X-Pressa-Plain', '1');
      return page;
    }
  };
  // Languages other than the main one share the feed.
  const feed = inner !== url.pathname && inner.replace(/\/$/, '') === '/feed';
  // The copy visitors get, for somebody who wants to compare it with the page made for them.
  if (!admin && url.searchParams.has('kept') && can(locals.user, 'manage_options')) return keptCopy(context.request, url);
  if (admin || locals.user) return secure(await draw(), true, !admin);
  const started = performance.now();
  const { key, reason, keep } = await pagePlace(context.request, url);
  const own_ = context.request.headers.get('user-agent') === SELF_AGENT;
  // The site weighs its own page and wants to know what each plugin has added to it.
  if (isWeighing(context.request, url.pathname)) return noting(async (added) => { const page = await (feed ? next('/feed') : next()); const whole = new Response(await page.text(), page); whole.headers.set(WEIGH, encodeURIComponent(JSON.stringify(added()))); return secure(whole, true, true); });
  const make = async (): Promise<Response> => {
    const start = startPage();
    const page = await notingReads(start.marks, async () => { const made = await draw(); return made.body && /^(text(?!\/event-stream)|application\/([\w.+-]*xml|json))/.test(made.headers.get('content-type') ?? '') ? new Response(await made.text(), made) : made; });
    return keepPage(keep && !page.headers.has('X-Pressa-Plain') ? key : '', page, [...context.cookies.headers()].length > 0, start, url.pathname);
  };
  const kept = keptPage(key);
  if (!kept && visitor?.onlyKept) return turnedAway('limit');
  // The visitor gets the copy at once, and the next one gets the page made behind it.
  if (kept?.old && mayMake(key)) void make().catch((error) => console.error('[cache]', error)).finally(() => madeAgain(key));
  const response = kept?.response ?? (key ? await make() : await draw());
  if (!kept && response.headers.get('content-type')?.startsWith('text/html')) response.headers.set('X-Pressa-Cache', key ? 'miss' : `pass, ${reason}`);
  const seen = response.status === 200 && response.headers.get('content-type')?.startsWith('text/html');
  if (key && seen && !own_) { measure(url.pathname, 'server', performance.now() - started); countHit(context.request.headers.get('host') ?? '', context.url.pathname); }
  if (hasEdge() && !response.headers.has('Cache-Control') && seen) response.headers.set('Cache-Control', key && response.headers.has('X-Pressa-Made') ? EDGE_HEADER : 'private, no-store');
  // Machine-readable reservation of the rights to text and data mining.
  if (!isWelcome('training') && seen) response.headers.set('TDM-Reservation', '1');
  return secure(response, false);
}

/** Scripts stay open, because the owner may add analytics and chat; the rest closes the usual ways of abusing injected markup. */
const POLICY = "object-src 'none'; base-uri 'self'; frame-ancestors 'self'";
function secure(response: Response, personal: boolean, site = !personal): Response {
  const { headers } = response;
  headers.set('X-Content-Type-Options', 'nosniff');
  if (isDemo()) headers.set('X-Robots-Tag', 'noindex');
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Permissions-Policy', `camera=(${personal ? 'self' : ''}), microphone=(${personal ? 'self' : ''}), geolocation=()`);
  if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', `${POLICY}${personal ? "; form-action 'self'" : ''}${site ? scriptPolicy() : ''}`);
  if (siteUrl().startsWith('https:')) headers.set('Strict-Transport-Security', 'max-age=31536000');
  if (personal && !headers.has('Cache-Control')) headers.set('Cache-Control', 'private, no-store');
  return response;
}
