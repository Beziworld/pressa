import { randomBytes } from 'node:crypto';
import { all, get, insert, now, run } from './db.ts';
import { cleanAreas, isLevel, type Area, type Level } from './key-scope.ts';
import { isRequired } from './two-factor.ts';
import { can, digest, findUser, type User } from './users.ts';

export interface Token {
  id: number;
  name: string;
  writes: number;
  /** Changes only what visitors do not see yet. */ drafts: number;
  /** Names of areas joined with commas; empty means all of them. */ areas: string;
  /** Identifier of the application a person has let in; empty for a key made by hand. */ client: string;
  used_at: string | null;
  expires_at: string | null;
  /** When an application that has not come back loses its place. */ refresh_until: string | null;
  created_at: string;
}
const COLUMNS = ['id', 'name', 'writes', 'drafts', 'areas', 'client', 'used_at', 'expires_at', 'refresh_until', 'created_at'];
const LIMIT = 20;
/** Accounts whose role allows any kind of connection may have keys. */
export const mayConnect = (user: User | null): boolean => can(user, 'use_api') || can(user, 'use_mcp');
export const areasOf = (token: { areas: string }): Area[] => cleanAreas(token.areas.split(','));

/** Creates a key for the API and returns it. Only its digest is stored, so it cannot be shown again. */
export async function createToken(user: User, name: string, level: Level | boolean, days: number, areas: unknown = []): Promise<string> {
  if (user.no_account) throw new Error('Ta osoba nie ma konta.');
  if (isRequired(user)) throw new Error('Twoja rola wymaga 2FA. Włącz je, aby przejść do panelu.');
  if (!mayConnect(user)) throw new Error('Nie masz uprawnień do tej operacji.');
  const label = name.trim().slice(0, 100);
  if (!label) throw new Error('Podaj nazwę.');
  if ((await listTokens(user.id)).filter((item) => !item.client).length >= LIMIT)
    throw new Error('Konto ma już 20 kluczy. Usuń nieużywane.');
  const depth: Level = level === true ? 'write' : isLevel(level) ? level : 'read';
  const token = newKey();
  const life = Math.min(3650, Math.max(0, Math.floor(days) || 0));
  await insert('api_tokens', {
    user_id: user.id,
    name: label,
    token: digest(token),
    writes: depth !== 'read',
    drafts: depth === 'draft' ? 1 : 0,
    areas: cleanAreas(areas).join(','),
    created_at: now(),
    expires_at: life ? new Date(Date.now() + life * 864e5).toISOString() : null,
  });
  return token;
}
export const newKey = (): string => `pressa_${randomBytes(32).toString('base64url')}`;
export const listTokens = (userId: number): Promise<Token[]> =>
  all<Token>(`SELECT ${COLUMNS.join(', ')} FROM {api_tokens} WHERE user_id = ? ORDER BY id DESC`, userId);
export const removeToken = async (userId: number, id: number): Promise<boolean> =>
  (await run('DELETE FROM {api_tokens} WHERE id = ? AND user_id = ?', id, userId)).changes > 0;
/** Keys of every account, for somebody who manages people. */
export const allTokens = (): Promise<(Token & { user_id: number; owner: string })[]> =>
  all(
    `SELECT ${COLUMNS.map((name) => `k.${name}`).join(', ')}, k.user_id, u.name AS owner FROM {api_tokens} k JOIN {users} u ON u.id = k.user_id ORDER BY k.id DESC`,
  );
/** An application may come back until its refresh key runs out; a key made by hand only until its own date. */
export const isExpired = (token: Pick<Token, 'client' | 'expires_at' | 'refresh_until'>, at = now()): boolean => {
  const end = token.client ? token.refresh_until : token.expires_at;
  return !!end && end <= at;
};

export interface Holder {
  user: User;
  writes: boolean;
  drafts: boolean;
  areas: Area[];
  client: string;
  name: string;
}
/** Account behind an `Authorization: Bearer` header. The key acts with the current permissions of that account. */
export async function tokenUser(header: string | null): Promise<Holder | null> {
  const token = header?.match(/^Bearer\s+(pressa_[\w-]{43})$/i)?.[1];
  if (!token) return null;
  const row = await get<Token & { user_id: number }>(
    `SELECT ${COLUMNS.join(', ')}, user_id FROM {api_tokens} WHERE token = ? AND (expires_at IS NULL OR expires_at > ?)`,
    digest(token),
    now(),
  );
  const user = row && (await findUser(row.user_id));
  if (!row || !user || user.disabled || isRequired(user)) return null;
  // Once a minute is precise enough and keeps reads from turning into writes.
  if (!row.used_at || Date.parse(row.used_at) < Date.now() - 6e4)
    await run('UPDATE {api_tokens} SET used_at = ? WHERE id = ?', now(), row.id);
  return { user, writes: !!row.writes, drafts: !!row.drafts, areas: areasOf(row), client: row.client, name: row.name };
}
