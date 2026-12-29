import { isWriter } from '@/core/access';
import type { Guard } from '@/core/bots';
import { isOutage } from '@/core/db';
import { errorResponse } from '@/core/error-page';
import { applyFilters } from '@/core/hooks';
import { own, t } from '@/core/i18n';
import { PHONE_COOKIE, readPhoneLook } from '@/core/look-phone';
import { option } from '@/core/options';
import { parts } from '@/core/parts';
import { countRedirect, findRedirect, isEnd } from '@/core/redirects';
import { publicFile } from '@/core/public-files';
import { siteUrl } from '@/core/render';
import { indexKey } from '@/core/seo';
import { isPlainTheme, PLAIN } from '@/core/themes';
import { isRequired } from '@/core/two-factor';
import { can } from '@/core/users';
import type { APIContext, MiddlewareNext } from 'astro';
import { secure } from '@/steps/finish';
import { guestPage, keptCopy } from '@/steps/guest-page';
import { OPEN, SIGNED } from '@/steps/rules';

/** Finds what answers an address: a stop on the way, a redirect, a plugin or a page. */
export async function serve(
  context: APIContext,
  next: MiddlewareNext,
  url: URL,
  path: string,
  admin: boolean,
  inner: string,
  visitor: Guard | null,
): Promise<Response> {
  const { locals } = context;
  if (admin && !OPEN.includes(path) && !locals.user)
    return context.redirect(`/admin/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
  // Until a required second step is set up, the account can only open the screen that sets it up.
  if (locals.user && isRequired(locals.user) && path !== '/admin/security' && path !== '/admin/login') {
    if (admin) return context.redirect('/admin/security', 302);
    locals.user = null;
  }
  // Programs ask for these files at any time, and a closed site still sells advertisements and has holes.
  const file = admin ? null : publicFile(path, context.request.method);
  if (file) return file;
  if (!admin && option('maintenance') && !isWriter(locals.user) && !SIGNED.includes(path)) {
    if ((await parts('works')).length) {
      const page = await next('/pressa/works');
      return secure(new Response(await page.text(), page), true, true);
    }
    const response = errorResponse(503, {
      title: t('Trwają prace'),
      text: option('maintenance_text') ? own(option('maintenance_text')) : t('Zmieniamy coś na lepsze. Zajrzyj tu za chwilę.'),
    });
    response.headers.set('Retry-After', '600');
    return secure(response, true);
  }
  if (!admin) {
    if (indexKey() && path === `/${indexKey()}.txt`) return new Response(indexKey(), { headers: { 'Content-Type': 'text/plain' } });
    const moved =
      SIGNED.includes(path) ||
      path.startsWith('/uploads/') ||
      path.startsWith('/api/') ||
      path.startsWith('/pressa/share/') ||
      url.searchParams.has('shared')
        ? null
        : await findRedirect(url.pathname, url.search);
    if (moved) {
      void countRedirect(moved.rule.id).catch((error) => console.error('[redirect]', error));
      if (isEnd(moved.rule.code)) return errorResponse(moved.rule.code, { request: context.request });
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
    if (phone)
      context.cookies.set(PHONE_COOKIE, wantedLook, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: siteUrl().startsWith('https:'),
        maxAge: 3600,
      });
    else context.cookies.delete(PHONE_COOKIE, { path: '/' });
    return context.redirect(url.pathname, 303);
  }
  if (phone && !admin && !locals.preview)
    locals.preview = { theme: phone.theme, values: option(`customize_${phone.user}`, {}), phone: true };
  // A theme with a fault gives way to the plain one, so people can still read what they came for.
  const draw = async (): Promise<Response> => {
    const go = async (): Promise<Response> => {
      const made = await (feed ? next('/feed') : next());
      return !admin && made.headers.get('content-type')?.startsWith('text/html') ? new Response(await made.text(), made) : made;
    };
    if (admin || !['GET', 'HEAD'].includes(context.request.method) || locals.preview || isPlainTheme()) return go();
    try {
      return await go();
    } catch (error) {
      if (isOutage(error)) throw error;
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
  return guestPage({ context, url, draw, plain: () => (feed ? next('/feed') : next()), visitor });
}
