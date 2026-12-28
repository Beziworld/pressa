import { randomBytes } from 'node:crypto';
import { all, get, insert, now, run } from './db.ts';
import { isRequired } from './two-factor.ts';
import { can, digest, findUser, type User } from './users.ts';

export interface Token {
  id: number;
  name: string;
  writes: number;
  used_at: string | null;
  expires_at: string | null;
  created_at: string;
}
const LIMIT = 20;
/** Accounts whose role allows any kind of connection may have keys. */
export const mayConnect = (user: User | null): boolean => can(user, 'use_api') || can(user, 'use_mcp');

/** Creates a key for the API and returns it. Only its digest is stored, so it cannot be shown again. */
export async function createToken(user: User, name: string, writes: boolean, days: number): Promise<string> {
  if (isRequired(user)) throw new Error('Twoja rola wymaga 2FA. Włącz je, aby przejść do panelu.');
  if (!mayConnect(user)) throw new Error('Nie masz uprawnień do tej operacji.');
  const label = name.trim().slice(0, 100);
  if (!label) throw new Error('Podaj nazwę.');
  if ((await listTokens(user.id)).length >= LIMIT) throw new Error('Konto ma już 20 kluczy. Usuń nieużywane.');
  const token = `pressa_${randomBytes(32).toString('base64url')}`;
  const life = Math.min(3650, Math.max(0, Math.floor(days) || 0));
  await insert('api_tokens', {
    user_id: user.id,
    name: label,
    token: digest(token),
    writes,
    created_at: now(),
    expires_at: life ? new Date(Date.now() + life * 864e5).toISOString() : null,
  });
  return token;
}
export const listTokens = (userId: number): Promise<Token[]> =>
  all<Token>('SELECT id, name, writes, used_at, expires_at, created_at FROM {api_tokens} WHERE user_id = ? ORDER BY id DESC', userId);
export const removeToken = async (userId: number, id: number): Promise<boolean> =>
  (await run('DELETE FROM {api_tokens} WHERE id = ? AND user_id = ?', id, userId)).changes > 0;

/** Account behind an `Authorization: Bearer` header. The key acts with the current permissions of that account. */
export async function tokenUser(header: string | null): Promise<{ user: User; writes: boolean } | null> {
  const token = header?.match(/^Bearer\s+(pressa_[\w-]{43})$/i)?.[1];
  if (!token) return null;
  const row = await get<{ id: number; user_id: number; writes: number; used_at: string | null }>(
    'SELECT id, user_id, writes, used_at FROM {api_tokens} WHERE token = ? AND (expires_at IS NULL OR expires_at > ?)',
    digest(token),
    now(),
  );
  const user = row && (await findUser(row.user_id));
  if (!row || !user || user.disabled || isRequired(user)) return null;
  // Once a minute is precise enough and keeps reads from turning into writes.
  if (!row.used_at || Date.parse(row.used_at) < Date.now() - 6e4)
    await run('UPDATE {api_tokens} SET used_at = ? WHERE id = ?', now(), row.id);
  return { user, writes: !!row.writes };
}
