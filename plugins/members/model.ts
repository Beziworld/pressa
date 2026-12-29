import { randomBytes } from 'node:crypto';
import { all, get, insert, now, run, transaction } from '@/core/db';
import { rulesOf } from '@/core/closed';
import { labels, t } from '@/core/i18n';
import { findPost, meta, type Post } from '@/core/posts';
import { digest, type User } from '@/core/users';
import { originOf } from '../shop/catalog';
import { EVERY, type Every } from '../shop/custom';
import { toCents } from '../shop/money';

export const PLAN = 'plan';
export const COURSE = 'course';
export const LESSON = 'lesson';
export type Kind = 'plan' | 'course';
export type AccessStatus = 'waiting' | 'trial' | 'active' | 'ended';
export const ACCESS_STATUS: Record<AccessStatus, string> = labels({
  waiting: 'Czeka na płatność',
  trial: 'Okres próbny',
  active: 'Aktywny',
  ended: 'Zakończony',
});
export interface Access {
  id: number;
  make_key: string;
  user_id: number;
  kind: Kind;
  ref: number;
  status: AccessStatus;
  until: string | null;
  renew: number;
  every: string;
  price: number;
  seats: number;
  next_ref: number | null;
  order_id: number | null;
  last_order_id: number | null;
  told_on: string;
  source: string;
  payment: string;
  created_at: string;
  updated_at: string;
}
export const DAY = 864e5;
/** Days after the end in which a late payment still finds everything open. */
export const GRACE = 3;
export const findAccess = (id: number): Promise<Access | undefined> => get<Access>('SELECT * FROM {mb_access} WHERE id = ?', id);
export async function about(post: Post): Promise<{ post: Post; fields: Record<string, any> }> {
  const origin = await originOf(post);
  return { post: origin, fields: await meta(origin.id) };
}

export interface Plan {
  price: number;
  every: Every | '';
  trial: number;
  seats: number;
  hidden: boolean;
}
const whole = (value: unknown, least: number, most: number, fallback = least): number => {
  const number = Number(value);
  return value === '' || value === undefined || value === null || !Number.isFinite(number)
    ? fallback
    : Math.min(most, Math.max(least, Math.trunc(number)));
};
export const planOf = (fields: Record<string, any>): Plan => ({
  price: toCents(fields.mb_price) ?? 0,
  every: fields.mb_every in EVERY ? (fields.mb_every as Every) : '',
  trial: whole(fields.mb_trial, 0, 365),
  seats: whole(fields.mb_seats, 1, 10_000, 1),
  hidden: !!fields.mb_hidden,
});
export interface Course {
  price: number;
  days: number;
  plans: number[];
  inOrder: boolean;
  paper: boolean;
  teacher: number;
  closed: boolean;
}
export const courseOf = (fields: Record<string, any>): Course => ({
  price: toCents(fields.cs_price) ?? 0,
  days: whole(fields.cs_days, 0, 3650),
  plans: (Array.isArray(fields.cs_plans) ? fields.cs_plans : []).map(Number).filter(Boolean),
  inOrder: !!fields.cs_order,
  paper: !!fields.cs_paper,
  teacher: Number(fields.cs_teacher) || 0,
  closed: !!fields.cs_closed,
});

const LIVE = `status IN ('trial', 'active') AND (until IS NULL OR until > ?)`;
const alive = (): string => new Date(Date.now() - GRACE * DAY).toISOString();
/** Everything open for a person now, also through a place in a company. */
export const openFor = (user: number): Promise<Access[]> =>
  all<Access>(
    `SELECT * FROM {mb_access} WHERE ${LIVE} AND (user_id = ? OR id IN (SELECT access_id FROM {mb_seats} WHERE user_id = ?)) ORDER BY id`,
    alive(),
    user,
    user,
  );
/** The access by which a person may read something behind a rule. A plan opens its courses as well. */
export async function accessBy(user: number, rules: string[]): Promise<Access | null> {
  const mine = await openFor(user);
  for (const rule of rules) {
    const [kind, id] = rule.split(':');
    if (kind !== PLAN && kind !== COURSE) continue;
    const direct = mine.find((one) => one.kind === kind && one.ref === Number(id));
    if (direct) return direct;
    if (kind === COURSE && mine.some((one) => one.kind === PLAN)) {
      const course = await findPost(Number(id));
      const plans = course ? courseOf(await meta(course.id)).plans : [];
      const through = mine.find((one) => one.kind === PLAN && plans.includes(one.ref));
      if (through) return through;
    }
  }
  return null;
}
export const accessTo = (user: number, post: Post): Promise<Access | null> => accessBy(user, rulesOf(post.closed));
/** Opens something for a person, once for each key. */
export async function grant(
  key: string,
  user: number,
  kind: Kind,
  ref: number,
  more: Partial<Access> = {},
): Promise<{ access: Access; fresh: boolean }> {
  const known = await get<Access>('SELECT * FROM {mb_access} WHERE make_key = ?', key);
  if (known) return { access: known, fresh: false };
  try {
    const id = await insert('mb_access', {
      user_id: user,
      kind,
      ref,
      status: 'active',
      until: null,
      renew: 0,
      every: '',
      price: 0,
      seats: 1,
      next_ref: null,
      order_id: null,
      last_order_id: null,
      told_on: '',
      source: '',
      payment: '',
      created_at: now(),
      updated_at: now(),
      ...more,
      make_key: key,
    });
    return { access: (await findAccess(id))!, fresh: true };
  } catch (error) {
    const other = await get<Access>('SELECT * FROM {mb_access} WHERE make_key = ?', key);
    if (other) return { access: other, fresh: false };
    throw error;
  }
}

/** Gives a place in a company to somebody. An account is not needed yet: whoever makes one with this email gets in. */
export async function addSeat(access: Access, email: string): Promise<void> {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(clean)) throw new Error('Podaj poprawny adres e-mail.');
  const user = await get<{ id: number }>('SELECT id FROM {users} WHERE LOWER(email) = ?', clean);
  await transaction(async () => {
    // Touching the row first makes two invitations at once wait for each other.
    await run('UPDATE {mb_access} SET updated_at = ? WHERE id = ?', now(), access.id);
    const taken = Number((await get('SELECT COUNT(*) AS n FROM {mb_seats} WHERE access_id = ?', access.id))!.n);
    if (await get('SELECT 1 AS found FROM {mb_seats} WHERE make_key = ?', `${access.id}:${clean}`)) return;
    // The one who pays takes a place as well.
    if (taken + 1 >= access.seats) throw new Error('Wszystkie miejsca są już zajęte.');
    await insert('mb_seats', {
      make_key: `${access.id}:${clean}`,
      access_id: access.id,
      email: clean,
      user_id: user?.id ?? null,
      created_at: now(),
    });
  });
}
/** Leaves as many places as the access has, from the oldest ones; the payer takes one too. Gives the addresses that lost theirs. */
export async function trimSeats(id: number): Promise<string[]> {
  return transaction(async () => {
    await run('UPDATE {mb_access} SET updated_at = ? WHERE id = ?', now(), id);
    const access = await findAccess(id);
    const extra = (await all<{ id: number; email: string }>('SELECT id, email FROM {mb_seats} WHERE access_id = ? ORDER BY id', id)).slice(
      Math.max(0, (access?.seats ?? 1) - 1),
    );
    for (const seat of extra) await run('DELETE FROM {mb_seats} WHERE id = ?', seat.id);
    return extra.map((seat) => seat.email);
  });
}
/** Ties places to an account made later with the same email. */
export const claimSeats = async (user: User): Promise<void> => {
  await run('UPDATE {mb_seats} SET user_id = ? WHERE user_id IS NULL AND LOWER(email) = ?', user.id, user.email.toLowerCase());
};

export interface Code {
  id: number;
  code: string;
  kind: Kind;
  ref: number;
  days: number;
  most: number;
  used: number;
  ends_on: string;
  label: string;
}
export const cleanCode = (text: unknown): string =>
  String(text ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 40);
export const makeCode = (): string => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const text = [...randomBytes(12)].map((byte) => letters[byte % letters.length]).join('');
  return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8)}`;
};
/** Uses a code for a person. The last use of a code goes to one person only. */
export async function useCode(text: string, user: number, day: string): Promise<Access> {
  const code = await get<Code>('SELECT * FROM {mb_codes} WHERE code = ?', cleanCode(text));
  if (!code || (code.ends_on && code.ends_on < day)) throw new Error('Ten kod nie działa. Sprawdź, czy jest cały.');
  const key = `code:${code.id}:${user}`;
  if (await get('SELECT 1 AS found FROM {mb_access} WHERE make_key = ?', key))
    throw new Error('Ten kod jest już wykorzystany na Twoim koncie.');
  return transaction(async () => {
    if (
      !(
        await run(
          `UPDATE {mb_codes} SET used = used + 1 WHERE id = ?${code.most ? ' AND used < ?' : ''}`,
          code.id,
          ...(code.most ? [code.most] : []),
        )
      ).changes
    )
      throw new Error('Ten kod został już wykorzystany.');
    const id = await insert('mb_access', {
      make_key: key,
      user_id: user,
      kind: code.kind,
      ref: code.ref,
      status: 'active',
      until: code.days ? new Date(Date.now() + code.days * DAY).toISOString() : null,
      renew: 0,
      every: '',
      price: 0,
      seats: 1,
      next_ref: null,
      order_id: null,
      last_order_id: null,
      told_on: '',
      source: `${t('Kod')} ${code.code}`,
      payment: '',
      created_at: now(),
      updated_at: now(),
    });
    return (await findAccess(id))!;
  });
}
/** Ends what has run out. The row stays, so the history of a member is never lost. */
export async function endAccess(): Promise<number> {
  return (
    await run(
      "UPDATE {mb_access} SET status = 'ended', updated_at = ? WHERE status IN ('trial', 'active') AND until IS NOT NULL AND until <= ?",
      now(),
      alive(),
    )
  ).changes;
}

/** Free entries of a month, kept in a signed cookie of the reader and nowhere else. */
export const FREE = 'pressa_free';
export const readFree = (value: string, month: string, check: (text: string, mark: string) => boolean): number[] => {
  const [text, mark = ''] = value.split('~');
  const [day, ids = ''] = text.split('.');
  return day === month && check(`free:${text}`, mark) ? ids.split('-').map(Number).filter(Boolean) : [];
};
export const writeFree = (ids: number[], month: string, sign: (text: string) => string): string => {
  const text = `${month}.${ids.join('-')}`;
  return `${text}~${sign(`free:${text}`)}`;
};
export const newKey = (): string => randomBytes(18).toString('base64url');
export const keyOf = (key: string): string => digest(key).slice(0, 60);
