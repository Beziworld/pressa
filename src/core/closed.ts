import { canEdit } from './access.ts';
import { all } from './db.ts';
import { applyFilters } from './hooks.ts';
import { t } from './i18n.ts';
import { mayOpen, timedUrl, type Media } from './media.ts';
import type { Post } from './posts.ts';
import type { User } from './users.ts';
import { roles } from './roles.ts';
import { escapeHtml } from './util.ts';
import { currentVisit } from './visit.ts';

/**
 * Entries meant for some people only. `closed` holds the rules divided by commas; whoever meets one
 * of them may read. The core knows `user` for anybody signed in and `role:name`; plugins add their
 * own. A rule nobody understands any more lets nobody in, so turning a plugin off opens nothing.
 */
export const isShut = (post: Pick<Post, 'password' | 'closed'>): boolean => !!post.password || !!post.closed;
export const rulesOf = (closed: string): string[] =>
  closed
    .split(',')
    .map((rule) => rule.trim())
    .filter(Boolean);
export const cleanRules = (value: unknown): string =>
  [
    ...new Set(
      (Array.isArray(value) ? value : String(value ?? '').split(','))
        .map((rule) => String(rule).trim())
        .filter((rule) => /^[a-z][\w-]*(:[\w-]+)?$/i.test(rule)),
    ),
  ]
    .join(',')
    .slice(0, 500);
/** Rules offered in the editor. */
export const accessRules = async (): Promise<{ value: string; label: string }[]> =>
  applyFilters('access.rules', [
    { value: 'user', label: t('Zalogowani') },
    ...Object.entries(roles())
      .filter(([name]) => name !== 'administrator')
      .map(([name, role]) => ({ value: `role:${name}`, label: t('Rola: {name}', { name: role.label }) })),
  ]);
export async function mayRead(post: Post, user: User | null | undefined): Promise<boolean> {
  if (!post.closed || canEdit(user ?? null, post) || currentVisit()?.shared === post.id) return true;
  const rules = rulesOf(post.closed);
  if (user && rules.some((rule) => rule === 'user' || rule === `role:${user.role}`)) return true;
  return applyFilters('access.open', false, post, user ?? null);
}
/** Marks the place in a text after which only people with access read on. */
export const LINE = 'closed-line';
const MARK = new RegExp(`<div[^>]*\\sdata-block="${LINE}"[^>]*></div>`);
/** The part of a text everybody may read: what stands before the line, or nothing. */
export const openPart = (content: string): string => {
  const at = content.search(MARK);
  return at < 0 ? '' : content.slice(0, at);
};
/** What people without access see under the open part. */
export const wallHtml = async (post: Post, user: User | null): Promise<string> =>
  applyFilters(
    'access.wall',
    `<aside class="closed-wall"><p><strong>${escapeHtml(t('Dalszą część przeczytają tylko osoby z dostępem.'))}</strong></p>${user ? '' : `<p><a class="button" href="/admin/login">${escapeHtml(t('Zaloguj się'))}</a></p>`}</aside>`,
    post,
    user,
  );
/**
 * Lets the reader open protected files placed in the text for a few hours. Without it a film in a
 * course would need the same access as every file for people with accounts.
 */
export async function openFiles(html: string, signedIn: boolean): Promise<string> {
  const names = [...new Set([...html.matchAll(/\/uploads\/([\w./%-]+)/g)].map((match) => decodeURI(match[1])))].slice(0, 300);
  if (!names.length) return html;
  const files = (
    await all<Media>(`SELECT * FROM {media} WHERE access <> '' AND file IN (${names.map(() => '?').join(', ')})`, ...names)
  ).filter((media) => media.access !== 'members' || !signedIn || !mayOpen(media, false, new URLSearchParams()));
  // Rounded to the hour, so the address stays the same while somebody watches and comes back.
  const until = new Date((Math.ceil(Date.now() / 36e5) + 6) * 36e5);
  let result = html;
  for (const media of files)
    result = result.replace(
      new RegExp(`((?:src|href|poster)=")([^"]*/uploads/${media.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(")`, 'g'),
      (_, start: string, __, end: string) => `${start}${escapeHtml(timedUrl(media, until))}${end}`,
    );
  return result;
}
