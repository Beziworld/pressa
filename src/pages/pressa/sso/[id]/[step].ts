import type { APIContext, APIRoute } from 'astro';
import { cookieOptions, leaveNotice, signIn } from '@/admin/page';
import { record } from '@/core/activity';
import { findProvider, type Provider } from '@/core/company';
import { bare } from '@/core/door';
import { errorResponse } from '@/core/error-page';
import { doAction } from '@/core/hooks';
import { t } from '@/core/i18n';
import { backLogout, beginOidc, finishOidc } from '@/core/oidc';
import { beginSaml, finishSaml, receiveSaml, samlMetadata } from '@/core/saml';
import type { User } from '@/core/users';

/** Ties a sign-in under way to the browser that has started it. */
const COOKIE = 'pressa_sso';
const inner = (value: string | null): string => (value && /^\/(?![/\\])[^\s\\]*$/.test(value) ? value : '/admin');
function failed(context: APIContext, provider: Provider, error: unknown): Response {
  const plain = error instanceof Error && error.constructor === Error && !('code' in error);
  if (!plain) console.error('[sso]', provider.id, error);
  const text = t(plain ? (error as Error).message : 'Coś poszło nie tak.');
  void record({ id: null, name: provider.label }, `${t('Nieudane logowanie firmowe.')} ${text}`, '/admin/login', context.locals.address);
  leaveNotice(context, { ok: false, text });
  context.cookies.delete(COOKIE, { path: '/pressa/sso' });
  return context.redirect('/admin/login', 303);
}
async function enter(context: APIContext, provider: Provider, { user, next }: { user: User; next: string }): Promise<Response> {
  context.cookies.delete(COOKIE, { path: '/pressa/sso' });
  await signIn(context, user.id, false, provider.id);
  await record(user, `${t('Zalogowano przez: {name}', { name: provider.label })}`, '/admin/login', context.locals.address);
  await doAction('user.login', user, bare(context.locals.address));
  return context.redirect(inner(next), 303);
}
const steps: Record<string, (context: APIContext, provider: Provider) => Promise<Response>> = {
  'GET start': async (context, provider) => {
    const next = inner(context.url.searchParams.get('next'));
    const fresh = context.url.searchParams.has('fresh');
    const { url, state } = provider.kind === 'saml' ? await beginSaml(provider, next, fresh) : await beginOidc(provider, next, fresh);
    context.cookies.set(COOKIE, state, { ...cookieOptions(context), path: '/pressa/sso', maxAge: 600 });
    return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store' } });
  },
  'GET callback': async (context, provider) =>
    enter(context, provider, await finishOidc(provider, context.url.searchParams, context.cookies.get(COOKIE)?.value)),
  'POST acs': async (context, provider) => {
    const form = await context.request.formData();
    const ticket = await receiveSaml(provider, {
      SAMLResponse: String(form.get('SAMLResponse') ?? ''),
      RelayState: String(form.get('RelayState') ?? ''),
    });
    return context.redirect(`/pressa/sso/${provider.id}/finish?ticket=${ticket}`, 303);
  },
  'GET finish': async (context, provider) =>
    enter(context, provider, await finishSaml(provider, context.url.searchParams.get('ticket') ?? '', context.cookies.get(COOKIE)?.value)),
  'GET metadata': async (_, provider) =>
    new Response(await samlMetadata(provider), { headers: { 'Content-Type': 'application/samlmetadata+xml; charset=utf-8' } }),
  'POST logout': async (context, provider) => {
    const done =
      provider.kind !== 'saml' &&
      (await backLogout(provider, String((await context.request.formData()).get('logout_token') ?? '')).catch(() => false));
    return new Response(null, { status: done ? 200 : 400, headers: { 'Cache-Control': 'no-store' } });
  },
};
export const ALL: APIRoute = async (context) => {
  const provider = findProvider(context.params.id ?? '');
  const step = steps[`${context.request.method} ${context.params.step}`];
  const fits =
    provider &&
    (['acs', 'finish', 'metadata'].includes(context.params.step!)
      ? provider.kind === 'saml'
      : !['callback', 'logout'].includes(context.params.step!) || provider.kind !== 'saml');
  if (!provider || !step || !fits) return errorResponse(404, { request: context.request });
  try {
    return await step(context, provider);
  } catch (error) {
    return failed(context, provider, error);
  }
};
