import { adviceFor, codeOf, faultOf, type Advice } from './advice';
import type { APIContext } from 'astro';
import { patiently } from './patient';
import { record } from '@/core/activity';
import { errorResponse } from '@/core/error-page';
import { t } from '@/core/i18n';
import { handedForm } from '@/core/upload-parts';
import { parseForm } from '@/core/util';
import { siteUrl } from '@/core/render';
import { riskyActions, SURE, SURE_LIFE, sureAddress, sureFor, sureMark } from '@/core/sure';
import { can, startSession, type Capability } from '@/core/users';

export interface Notice {
  ok: boolean;
  text: string;
  /** Number of the operation that can be taken back. */ undo?: number;
  /** For an error: why it has happened and the way out. */ advice?: Advice | null;
}
export type Values = Record<string, any>;
/** Returns where to go next and what to say; an address of null reloads the current screen. */
export type Outcome = { to?: string; text?: string; ok?: boolean; undo?: number } | void;
type Page = Pick<APIContext, 'request' | 'url' | 'cookies' | 'redirect' | 'locals'>;

const COOKIE = 'pressa_notice';
export function takeNotice(page: Page): Notice | null {
  const raw = page.cookies.get(COOKIE)?.value;
  if (!raw) return null;
  page.cookies.delete(COOKIE, { path: '/admin' });
  try {
    const value = JSON.parse(raw);
    return { ok: !!value.ok, text: String(value.text), ...(Number.isInteger(value.undo) ? { undo: value.undo } : {}) };
  } catch {
    return null;
  }
}
export const leaveNotice = (page: Page, notice: Notice): void =>
  page.cookies.set(COOKIE, JSON.stringify(notice), { path: '/admin', httpOnly: true, sameSite: 'lax', maxAge: 60 });

/**
 * Runs the action named by the pressed button. On success the browser is redirected, so a
 * reload does not repeat the action; on failure the screen is shown again with the input.
 */
export async function handle(
  page: Page,
  actions: Record<string, (values: Values, form: FormData) => Outcome | Promise<Outcome>>,
): Promise<{ response?: Response; notice?: Notice; values?: Values }> {
  if (page.request.method !== 'POST') return {};
  const sent = await page.request.formData();
  let handed: Awaited<ReturnType<typeof handedForm>>;
  try {
    handed = page.locals.user ? await handedForm(sent, page.locals.user.id) : { form: sent, done: () => undefined };
  } catch (error) {
    return { notice: { ok: false, text: t((error as Error).message) }, values: parseForm(sent) };
  }
  const { form } = handed;
  const action = String(form.get('_action') ?? 'save');
  const values = parseForm(form);
  if (!Object.hasOwn(actions, action)) return { notice: { ok: false, text: t('Nieznana operacja.') }, values };
  if (page.locals.user && riskyActions(page.url.pathname).includes(action) && !sureLeft(page)) {
    leaveNotice(page, { ok: false, text: t('Podaj hasło, a potem powtórz operację.') });
    return { response: page.redirect(sureAddress(page.url.pathname + page.url.search), 303) };
  }
  // The answer may leave before the work is over, so nothing here touches the request until the result is known.
  type Done = { ok: true; outcome: Exclude<Outcome, void> } | { ok: false; notice: Notice };
  const work = async (): Promise<Done> => {
    try {
      const outcome = (await actions[action](values, form)) || {};
      if (page.locals.user && outcome.text && outcome.ok !== false)
        await record(page.locals.user, outcome.text, page.url.pathname, page.locals.address);
      return { ok: true, outcome };
    } catch (error) {
      if (!(error instanceof Error) || 'code' in error) console.error('[admin]', error);
      const message = (error as Error).message || 'Coś poszło nie tak.';
      const fault = faultOf(codeOf(error));
      // The words of a database or a disk help nobody in the panel; they stay in the log of the server.
      if (fault || (error && typeof error === 'object' && 'code' in error))
        return {
          ok: false,
          notice: { ok: false, text: fault?.text ?? t('Coś poszło nie tak.'), advice: fault ?? adviceFor('Coś poszło nie tak.') },
        };
      return { ok: false, notice: { ok: false, text: t(message), advice: adviceFor(message) } };
    } finally {
      handed.done();
    }
  };
  const here = page.url.pathname + page.url.search;
  const said = ({ text, ok = true, undo }: Exclude<Outcome, void>): Notice | undefined => (text ? { ok, text: t(text), undo } : undefined);
  const first = await patiently(work, (done) =>
    done.ok ? { to: done.outcome.to ?? here, notice: said(done.outcome) } : { to: here, notice: { ok: false, text: done.notice.text } },
  );
  if ('address' in first) return { response: page.redirect(first.address, 303) };
  const { result } = first;
  if (!result.ok) return { notice: result.notice, values };
  const notice = said(result.outcome);
  if (notice) leaveNotice(page, notice);
  return { response: page.redirect(result.outcome.to ?? here, 303) };
}

export function requireCap(user: App.Locals['user'], ...capabilities: Capability[]): void {
  if (!capabilities.some((capability) => can(user, capability))) throw new Error('Nie masz uprawnień do tej operacji.');
}
export const cookieOptions = (page: Page) =>
  ({ path: '/', httpOnly: true, sameSite: 'lax', secure: siteUrl().startsWith('https:') }) as const;
/** Remembers for a while that the person has just given the password. */
export const beSure = (page: Page, session = page.cookies.get('pressa_session')?.value ?? ''): void =>
  page.cookies.set(SURE, sureMark(session), { ...cookieOptions(page), maxAge: SURE_LIFE / 1000 });
export const sureLeft = (page: Pick<Page, 'cookies'>): number =>
  sureFor(page.cookies.get('pressa_session')?.value, page.cookies.get(SURE)?.value);
export async function signIn(page: Page, userId: number, remember: boolean, provider: string | null = null): Promise<void> {
  const days = remember ? 30 : 1;
  const session = await startSession(
    userId,
    days,
    { agent: page.request.headers.get('user-agent') ?? '', address: page.locals.address },
    provider,
  );
  beSure(page, session);
  page.cookies.set('pressa_session', session, { ...cookieOptions(page), ...(remember ? { maxAge: days * 86400 } : {}) });
}
export const denied = (): Response => errorResponse(403, { home: '/admin' });
export const localDate = (value: string | null, timeZone: string): string =>
  value ? new Date(value).toLocaleString('sv-SE', { timeZone }).slice(0, 16).replace(' ', 'T') : '';
/** Interprets a `datetime-local` value in the time zone of the site. */
export function fromLocalDate(value: string, timeZone: string): string | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return null;
  const guess = new Date(`${value.slice(0, 16)}:00Z`);
  const shift = (date: Date) => Date.parse(`${date.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}Z`) - date.getTime();
  const first = new Date(guess.getTime() - shift(guess));
  return new Date(guess.getTime() - shift(first)).toISOString();
}
