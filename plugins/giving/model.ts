import { all, get, insert, json, now, run, transaction, isCrossed } from '@/core/db';
import { labels } from '@/core/i18n';
import { option } from '@/core/options';
import { sign, signedEquals } from '@/core/render';
import { today } from '../shop/catalog';
import type { Every } from '../shop/custom';

export const CAMPAIGN = 'zbiorka';
export type GiftStatus = 'waiting' | 'paid' | 'cancelled' | 'refunded';
export const GIFT_STATUS: Record<GiftStatus, string> = labels({
  waiting: 'Czeka na wpłatę',
  paid: 'Wpłacona',
  cancelled: 'Nieopłacona',
  refunded: 'Zwrócona',
});
/** For whom a gift is made, when not for oneself. */
export interface Honour {
  kind: 'name' | 'memory';
  who: string;
  /** Address of the person who gets a card; empty when nobody does. */ to: string;
  text: string;
  day: string;
}
export interface GiftData {
  language: string;
  street: string;
  postcode: string;
  city: string;
  nip: string;
  honour?: Honour;
  /** The donor agreed to hear about what the organisation does. */ contact: boolean;
  /** Page the form stood on. */ page: number;
  /** What a fee has paid for: a member, and the end of the paid period before it and after it. */ fee?: {
    member: number;
    from: string | null;
    to: string;
  };
}
export interface Gift {
  id: number;
  make_key: string;
  post_id: number | null;
  plan_id: number | null;
  member_id: number | null;
  order_id: number | null;
  kind: 'gift' | 'fee';
  status: GiftStatus;
  amount: number;
  name: string;
  email: string;
  /** Name for the public list; empty for a donor who wants none. */ shown: string;
  message: string;
  way: string;
  paid_on: string | null;
  receipt: string | null;
  told: number;
  data: GiftData;
  created_at: string;
}
export type PlanStatus = 'waiting' | 'active' | 'paused' | 'ended';
export const PLAN_STATUS: Record<PlanStatus, string> = labels({
  waiting: 'Czeka na pierwszą wpłatę',
  active: 'Działa',
  paused: 'Wstrzymana',
  ended: 'Zakończona',
});
export interface Plan {
  id: number;
  first_gift: number;
  last_gift: number;
  post_id: number | null;
  member_id: number | null;
  status: PlanStatus;
  every: Every;
  amount: number;
  email: string;
  way: string;
  next_on: string;
  told_on: string;
  tries: number;
  created_at: string;
  updated_at: string;
}

type Settings = Record<string, any>;
export const settingsOf = (): Settings => option<Settings>('plugin_giving', {});
export const giftOf = (row: any): Gift => ({ ...row, amount: Number(row.amount), data: json(row.data, {}) });
export const findGift = async (id: number): Promise<Gift | null> => {
  const row = await get('SELECT * FROM {gv_gifts} WHERE id = ?', id);
  return row ? giftOf(row) : null;
};
export const findPlan = async (id: number): Promise<Plan | null> => (await get<Plan>('SELECT * FROM {gv_plans} WHERE id = ?', id)) ?? null;
/** A signed number in an address: whoever has the link from a letter may see this one thing. */
export const markOf = (kind: string, id: number | string): string => `${id}.${sign(`giving-${kind}:${id}`)}`;
export const readMark = (kind: string, mark: string): string => {
  const at = mark.lastIndexOf('.');
  const id = mark.slice(0, at);
  return at > 0 && signedEquals(`giving-${kind}:${id}`, mark.slice(at + 1)) ? id : '';
};

/** Money gathered elsewhere, as the owner has written it down. */
const startOf = (value: unknown): number =>
  Math.max(
    0,
    Math.round(
      (Number(
        String(value ?? '')
          .replace(/\s/g, '')
          .replace(',', '.'),
      ) || 0) * 100,
    ),
  );
export interface Sums {
  raised: number;
  people: number;
  goal: number;
  share: number;
  left: number;
  ended: boolean;
  until: string;
}
/** How far a collection has come. Money gathered elsewhere, such as in a tin, counts when the owner has written it down. */
export async function sumsOf(id: number, fields: Record<string, any>): Promise<Sums> {
  const row = await get(
    "SELECT SUM(amount) AS total, COUNT(DISTINCT CASE WHEN email = '' THEN CAST(id AS CHAR(20)) ELSE email END) AS people FROM {gv_gifts} WHERE post_id = ? AND status = 'paid'",
    id,
  );
  const raised = Number(row?.total ?? 0) + startOf(fields.gv_start);
  const goal = Math.max(
    0,
    Math.round(
      (Number(
        String(fields.gv_goal ?? '')
          .replace(/\s/g, '')
          .replace(',', '.'),
      ) || 0) * 100,
    ),
  );
  const until = /^\d{4}-\d\d-\d\d$/.test(String(fields.gv_until ?? '')) ? String(fields.gv_until) : '';
  return {
    raised,
    people: Number(row?.people ?? 0),
    goal,
    share: goal ? Math.min(100, Math.floor((raised / goal) * 100)) : 0,
    left: Math.max(0, goal - raised),
    ended: (!!until && until < today()) || (!!fields.gv_stop && !!goal && raised >= goal),
    until,
  };
}
/** Gives a paid gift its number, one after another within a year, and never the same to two of them. */
export async function numberGift(gift: Gift, day: string): Promise<boolean> {
  for (let turn = 0; ; turn++) {
    const last = await get('SELECT MAX(number) AS number FROM {gv_gifts} WHERE year = ?', Number(day.slice(0, 4)));
    const number = Number(last?.number ?? 0) + 1 + (turn > 5 ? Math.floor(Math.random() * 3) : 0);
    try {
      const { changes } = await run(
        "UPDATE {gv_gifts} SET status = 'paid', paid_on = ?, year = ?, number = ?, receipt = ? WHERE id = ? AND status IN ('waiting', 'cancelled')",
        day,
        Number(day.slice(0, 4)),
        number,
        `${day.slice(0, 4)}/${String(number).padStart(4, '0')}`,
        gift.id,
      );
      return changes > 0;
    } catch (error) {
      if (turn > 40) throw error;
      await new Promise((done) => {
        setTimeout(done, Math.random() * 20 * Math.min(turn + 1, 8));
      });
    }
  }
}

export interface Cost {
  id: number;
  post_id: number | null;
  day: string;
  title: string;
  amount: number;
  document: string;
  created_at: string;
}
export interface Account {
  raised: number;
  /** The part of it that was gathered outside of the site. */ outside: number;
  gifts: number;
  people: number;
  spent: number;
  costs: Cost[];
  years: string[];
}
/** What came in and what it was spent on, for one collection or for everything, in one year or since the beginning. */
export async function accountOf(post: number | null, year = ''): Promise<Account> {
  const where = (column: string): [string, (string | number)[]] => [
    `${post ? 'post_id = ?' : '1 = 1'}${year ? ` AND ${column} LIKE ?` : ''}`,
    [...(post ? [post] : []), ...(year ? [`${year}-%`] : [])],
  ];
  const [gifts, giftsWith] = where('paid_on');
  const [costs, costsWith] = where('day');
  const sums = await get(
    `SELECT SUM(amount) AS total, COUNT(*) AS gifts, COUNT(DISTINCT CASE WHEN email = '' THEN CAST(id AS CHAR(20)) ELSE email END) AS people FROM {gv_gifts} WHERE status = 'paid' AND kind = 'gift' AND ${gifts}`,
    ...giftsWith,
  );
  // Money gathered outside of the site has no day, so it counts since the beginning and in no single year.
  let outside = 0;
  if (!year)
    for (const row of await all(
      `SELECT m.value FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.name = 'gv_start' AND ${post ? 'p.id = ?' : "p.type = ? AND p.status <> 'trash'"}`,
      post ?? CAMPAIGN,
    ))
      outside += startOf(json(row.value, ''));
  const spent = await get(`SELECT SUM(amount) AS total FROM {gv_costs} WHERE ${costs}`, ...costsWith);
  const list = await all<Cost>(`SELECT * FROM {gv_costs} WHERE ${costs} ORDER BY day DESC, id DESC LIMIT 500`, ...costsWith);
  const years = (
    await all(
      "SELECT DISTINCT SUBSTR(paid_on, 1, 4) AS year FROM {gv_gifts} WHERE status = 'paid' AND paid_on IS NOT NULL UNION SELECT DISTINCT SUBSTR(day, 1, 4) AS year FROM {gv_costs} ORDER BY year DESC",
    )
  ).map((row) => String(row.year));
  return {
    raised: Number(sums?.total ?? 0) + outside,
    outside,
    gifts: Number(sums?.gifts ?? 0),
    people: Number(sums?.people ?? 0),
    spent: Number(spent?.total ?? 0),
    costs: list.map((row) => ({ ...row, amount: Number(row.amount) })),
    years,
  };
}

/* Volunteers */
export type HelperStatus = 'new' | 'active' | 'gone';
export const HELPER_STATUS: Record<HelperStatus, string> = labels({ new: 'Zgłoszenie', active: 'Działa', gone: 'Zakończył(a)' });
export interface Helper {
  id: number;
  name: string;
  email: string;
  phone: string;
  status: HelperStatus;
  note: string;
  agreed_on: string | null;
  created_at: string;
}
export interface Shift {
  id: number;
  post_id: number | null;
  title: string;
  place: string;
  about: string;
  start_at: string;
  end_at: string;
  need: number;
  created_at: string;
  /** People who are coming. */ taken?: number;
}
export type SignStatus = 'waiting' | 'yes' | 'no' | 'done';
export const SIGN_STATUS: Record<SignStatus, string> = labels({
  waiting: 'Czeka na potwierdzenie',
  yes: 'Przyjdzie',
  no: 'Zrezygnował(a)',
  done: 'Odbyty',
});
export interface Signup {
  id: number;
  shift_id: number;
  helper_id: number;
  status: SignStatus;
  minutes: number;
  reminded: number;
  created_at: string;
}
export const shiftsFrom = async (from = now(), post?: number | null): Promise<Shift[]> =>
  (
    await all<Shift>(
      `SELECT s.*, (SELECT COUNT(*) FROM {gv_signups} g WHERE g.shift_id = s.id AND g.status IN ('yes', 'done')) AS taken FROM {gv_shifts} s WHERE s.end_at > ? ${post ? 'AND s.post_id = ?' : ''} ORDER BY s.start_at, s.id LIMIT 300`,
      from,
      ...(post ? [post] : []),
    )
  ).map((row) => ({ ...row, need: Number(row.need), taken: Number(row.taken) }));
/** Writes down who wants to come. The places are taken only when the person opens the link from the letter, so nobody can be signed up by somebody else. */
export async function askShifts(person: { name: string; email: string; phone: string }, shifts: number[]): Promise<Helper> {
  let helper = await get<Helper>('SELECT * FROM {gv_helpers} WHERE email = ?', person.email);
  if (!helper) {
    await insert('gv_helpers', { ...person, status: 'new', note: '', agreed_on: null, created_at: now() }).catch(() => undefined);
    helper = await get<Helper>('SELECT * FROM {gv_helpers} WHERE email = ?', person.email);
  }
  for (const shift of shifts) {
    const known = await get<Signup>('SELECT * FROM {gv_signups} WHERE shift_id = ? AND helper_id = ?', shift, helper!.id);
    if (!known)
      await insert('gv_signups', {
        shift_id: shift,
        helper_id: helper!.id,
        status: 'waiting',
        minutes: 0,
        reminded: 0,
        created_at: now(),
      }).catch(() => undefined);
    else if (known.status === 'no') await run("UPDATE {gv_signups} SET status = 'waiting' WHERE id = ? AND status = 'no'", known.id);
  }
  return helper!;
}
/** Takes the places that are still free. Returns shifts that had filled up in the meantime. */
export async function confirmShifts(helper: number): Promise<Shift[]> {
  const full: Shift[] = [];
  for (const row of await all<Signup>(
    "SELECT g.* FROM {gv_signups} g JOIN {gv_shifts} s ON s.id = g.shift_id WHERE g.helper_id = ? AND g.status = 'waiting' AND s.start_at > ? ORDER BY s.start_at",
    helper,
    now(),
  )) {
    for (let turn = 0; ; turn++)
      try {
        await transaction(async () => {
          // The shift itself is touched first, so two people who take the last place stand in a line.
          await run('UPDATE {gv_shifts} SET need = need WHERE id = ?', row.shift_id);
          const shift = (await get<Shift>(
            "SELECT s.*, (SELECT COUNT(*) FROM {gv_signups} g WHERE g.shift_id = s.id AND g.status IN ('yes', 'done')) AS taken FROM {gv_shifts} s WHERE s.id = ?",
            row.shift_id,
          ))!;
          if (Number(shift.need) && Number(shift.taken) >= Number(shift.need)) {
            full.push(shift);
            return;
          }
          await run("UPDATE {gv_signups} SET status = 'yes' WHERE id = ? AND status = 'waiting'", row.id);
        });
        break;
      } catch (error) {
        if (turn >= 8 || !isCrossed(error)) throw error;
        await new Promise((done) => {
          setTimeout(done, 15 * 2 ** Math.min(turn, 5) * Math.random() + 5);
        });
      }
  }
  return full;
}
export const minutesOf = async (helper: number, year = ''): Promise<number> =>
  Number(
    (
      await get(
        `SELECT SUM(g.minutes) AS total FROM {gv_signups} g JOIN {gv_shifts} s ON s.id = g.shift_id WHERE g.helper_id = ? AND g.status = 'done' ${year ? 'AND s.start_at LIKE ?' : ''}`,
        helper,
        ...(year ? [`${year}-%`] : []),
      )
    )?.total ?? 0,
  );
export const hoursText = (minutes: number): string =>
  `${Math.floor(minutes / 60)}${minutes % 60 ? `:${String(minutes % 60).padStart(2, '0')}` : ''}`;

/* Members */
export type MemberStatus = 'new' | 'active' | 'left';
export const MEMBER_STATUS: Record<MemberStatus, string> = labels({ new: 'Deklaracja', active: 'Członek', left: 'Były członek' });
export interface Member {
  id: number;
  number: string;
  name: string;
  email: string;
  status: MemberStatus;
  fee: number;
  every: Every;
  since: string;
  paid_until: string | null;
  told_on: string;
  note: string;
  created_at: string;
}
export const findMember = async (id: number): Promise<Member | null> =>
  (await get<Member>('SELECT * FROM {gv_members} WHERE id = ?', id)) ?? null;
export const owes = (member: Member, day = today()): boolean =>
  member.status === 'active' && member.fee > 0 && (member.paid_until ?? member.since) < day;
