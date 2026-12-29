import { createHmac, timingSafeEqual } from 'node:crypto';
import { instanceKey } from './options.ts';
import { screens } from './plugins.ts';
import { digest } from './users.ts';

/**
 * Operations that ask for the password again, because an open session alone must not be enough
 * to take over the site or its data. A given password holds for a quarter of an hour, only in
 * the session in which it was given.
 */
export const SURE = 'pressa_sure';
export const SURE_LIFE = 15 * 6e4;

const RISKY: [path: RegExp, actions: string[]][] = [
  // An application let in goes on working for months.
  [/^\/admin\/connect$/, ['allow']],
  [/^\/admin\/server$/, ['move', 'offer']],
  [/^\/admin\/company$/, ['save', 'remove', 'only', 'scim', 'token']],
  [/^\/admin\/users\/\d+$/, ['delete']],
  [/^\/admin\/roles\/[^/]+$/, ['save', 'reset', 'delete']],
  [/^\/admin\/plugins$/, ['on', 'off', 'purge', 'remove', 'back']],
  [/^\/admin\/plugins\/install$/, ['install', 'source', 'closed', 'wait']],
  // Whoever holds the code can update this site and change its settings.
  [/^\/admin\/hub$/, ['make']],
  [/^\/admin\/scripts$/, ['allow', 'trial', 'off']],
  [/^\/admin\/shield$/, ['save']],
  [/^\/admin\/copy$/, ['bring', 'live', 'repository']],
  [/^\/admin\/changes$/, ['undo']],
  [/^\/admin\/pulse$/, ['key', 'repair']],
  // Where copies and messages go, and how many guesses of a password are allowed.
  [/^\/admin\/plugins\/(backup|limit-login|smtp)$/, ['save']],
  [/^\/admin\/themes$/, ['activate', 'back', 'older', 'remove']],
  [/^\/admin\/themes\/install$/, ['install']],
  [/^\/admin\/settings\/security$/, ['save']],
  [/^\/admin\/transfer$/, ['config-import', 'content-import', 'test']],
  [/^\/admin\/tools$/, ['export', 'erase', 'safe', 'freeze', 'thaw']],
  [/^\/admin\/updates$/, ['install']],
];
/** Names of the actions of a screen that need the password. */
export function riskyActions(address: string): string[] {
  const path = address.replace(/\/+$/, '');
  const [, plugin, slug] = path.match(/^\/admin\/x\/([^/]+)\/([^/]+)$/) ?? [];
  if (plugin) return screens().find((screen) => screen.plugin === plugin && screen.slug === slug)?.guarded ?? [];
  return RISKY.find(([pattern]) => pattern.test(path))?.[1] ?? [];
}

const sign = (session: string, until: number): string =>
  createHmac('sha256', instanceKey())
    .update(`sure:${digest(session)}:${until}`)
    .digest('base64url');
/** Value of the cookie that remembers a password given a moment ago. */
export function sureMark(session: string, now = Date.now()): string {
  const until = now + SURE_LIFE;
  return `${until}.${sign(session, until)}`;
}
/** How many milliseconds the given password still holds; 0 when it has to be given again. */
export function sureFor(session = '', mark = '', now = Date.now()): number {
  const [time, code = ''] = mark.split('.');
  const until = Number(time);
  if (!session || !Number.isSafeInteger(until) || until <= now) return 0;
  const [given, real] = [Buffer.from(code), Buffer.from(sign(session, until))];
  return given.length === real.length && timingSafeEqual(given, real) ? until - now : 0;
}
/** Where to go after the password: a screen of the panel or an address of a plugin, never another site. */
export const safeNext = (next: string | null): string =>
  next && /^\/(admin|pressa|pressa-test)(?:[/?]|$)/.test(next) && !next.includes('\\') ? next : '/admin';
export const sureAddress = (next: string): string => `/admin/sure?next=${encodeURIComponent(next)}`;
