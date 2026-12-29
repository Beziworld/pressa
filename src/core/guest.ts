import { randomBytes } from 'node:crypto';
import { all, get, insert, json, now, run } from './db.ts';
import { t } from './i18n.ts';
import { digest, type User } from './users.ts';

/**
 * Showing the panel to somebody without an account. A link opens it for a chosen time, everything
 * can be looked at and nothing changed, and screens with data of people stay closed. The guest is
 * nobody in the database: a role of its own holds the few permissions that lead to safe screens.
 */
export const GUEST = 'pressa__guest';
export const GUEST_COOKIE = 'pressa_guest';
export interface Pass {
  id: number;
  name: string;
  until: string;
  seen: string;
}
export const guestUser = (): User => ({
  id: 0,
  login: 'guest',
  email: '',
  name: t('Gość'),
  slug: 'guest',
  role: GUEST,
  bio: '',
  job: '',
  links: '',
  disabled: 0,
  external: 0,
  avatar_id: null,
  language: '',
  created_at: now(),
  two_factor: 0,
  seen_at: null,
  invited_at: null,
  no_account: 0,
});
/** Screens a guest may open. Anything new stays closed until it is added here. */
const OPEN =
  /^\/admin(?:\/(?:content(?:\/[\w-]+(?:\/(?:\d+|new))?)?|calendar|manual(?:\/[\w-]+)?|media(?:\/\d+)?|menus|widgets|themes|customize|parts|terms\/[\w-]+|seo\/[\w-]+|api\/(?:media|posts|find|library|chosen|terms|patterns|block)))?$/;
export const isOpenToGuest = (path: string, method: string): boolean =>
  OPEN.test(path) && (['GET', 'HEAD'].includes(method) || path === '/admin/api/block');

export async function inviteGuest(name: string, hours: number): Promise<string> {
  const title = name.trim().slice(0, 80);
  if (!title) throw new Error('Napisz, dla kogo jest ten link.');
  const token = randomBytes(24).toString('base64url');
  const until = new Date(Date.now() + Math.min(720, Math.max(1, Math.round(hours) || 24)) * 36e5).toISOString();
  await insert('plugin_records', {
    plugin: 'core',
    kind: 'guest',
    ref: digest(token),
    data: JSON.stringify({ name: title, until, seen: '' }),
    created_at: now(),
  });
  return token;
}
export async function isGuestPass(token: string | undefined): Promise<boolean> {
  if (!token || !/^[\w-]{32}$/.test(token)) return false;
  const row = await get("SELECT id, data FROM {plugin_records} WHERE plugin = 'core' AND kind = 'guest' AND ref = ?", digest(token));
  const pass = row && json<Omit<Pass, 'id'> | null>(row.data, null);
  if (!pass || pass.until < now()) return false;
  if (!pass.seen || pass.seen < new Date(Date.now() - 6e5).toISOString())
    await run('UPDATE {plugin_records} SET data = ? WHERE id = ?', JSON.stringify({ ...pass, seen: now() }), row.id);
  return true;
}
export const listPasses = async (): Promise<Pass[]> =>
  (await all("SELECT id, data FROM {plugin_records} WHERE plugin = 'core' AND kind = 'guest' ORDER BY id DESC")).map((row) => ({
    id: row.id,
    ...json<Omit<Pass, 'id'>>(row.data, { name: '', until: '', seen: '' }),
  }));
export const endPass = async (id: number): Promise<void> => {
  await run("DELETE FROM {plugin_records} WHERE id = ? AND plugin = 'core' AND kind = 'guest'", id);
};
export const prunePasses = async (): Promise<number> => {
  let gone = 0;
  for (const pass of await listPasses())
    if (pass.until < now()) {
      await endPass(pass.id);
      gone++;
    }
  return gone;
};
