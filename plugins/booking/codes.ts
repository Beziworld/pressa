import { randomInt } from 'node:crypto';
import { all, get, insert, json, now, run } from '@/core/db';
import { labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { meta } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { linesOf, type Order } from '../shop/orders';
import { local } from './time';

/** Passes and codes for bookings. A pass pays for visits, and a code takes a part off the price. */
export type CodeKind = 'pass' | 'percent' | 'amount';
export const CODE: Record<CodeKind, string> = labels({
  pass: 'Karnet na wejścia',
  percent: 'Zniżka w procentach',
  amount: 'Zniżka w złotych',
});
export interface Code {
  id: number;
  code: string;
  kind: CodeKind;
  name: string;
  /** Percent, or an amount in grosze; a pass has none. */ value: number;
  /** How many times it works; 0 means without a limit. */ total: number;
  used: number;
  /** Entries it works for; none means all of them. */ posts: number[];
  until: string;
  email: string;
  source: string;
  active: number;
  created_at: string;
}
/** What a booking took from a code, so it can be given back. */
export interface Used {
  id: number;
  code: string;
  kind: CodeKind;
  uses: number;
  off: number;
}
export class BadCode extends Error {
  constructor(text = 'Ten kod nie działa. Sprawdź, czy jest wpisany dobrze.') {
    super(text);
  }
}
const hydrate = (row: any): Code => ({
  ...row,
  id: Number(row.id),
  value: Number(row.value),
  total: Number(row.total),
  used: Number(row.used),
  active: Number(row.active),
  posts: json(row.posts, []),
});
const plain = (code: string): string => code.trim().toUpperCase().replace(/\s+/g, '').slice(0, 60);
/** Without letters and digits that look alike. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const piece = (): string => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
export const newCode = (): string => `KR-${piece()}-${piece()}-${piece()}`;
export const findCode = async (code: string): Promise<Code | null> => {
  const row = plain(code) ? await get('SELECT * FROM {x_booking_codes} WHERE code = ?', plain(code)) : null;
  return row ? hydrate(row) : null;
};
export const codes = async (): Promise<Code[]> =>
  (await all('SELECT * FROM {x_booking_codes} ORDER BY active DESC, id DESC LIMIT 500')).map(hydrate);
export const hasCodes = async (): Promise<boolean> => !!(await get('SELECT 1 AS found FROM {x_booking_codes} WHERE active = 1 LIMIT 1'));
export async function addCode(input: {
  code?: string;
  kind: CodeKind;
  name: string;
  value: number;
  total: number;
  posts?: number[];
  until?: string;
  email?: string;
  source?: string;
}): Promise<Code> {
  const code = plain(input.code ?? '') || newCode();
  if (!/^[\p{L}\d_-]{3,60}$/u.test(code)) throw new Error('Kod może mieć litery, cyfry i kreski, od 3 do 60 znaków.');
  if (await findCode(code)) throw new Error('Taki kod już jest.');
  if (input.kind === 'pass' ? input.total < 1 : input.value < 1 || (input.kind === 'percent' && input.value > 100))
    throw new Error(input.kind === 'pass' ? 'Podaj liczbę wejść.' : 'Podaj wysokość zniżki.');
  await insert('x_booking_codes', {
    code,
    kind: input.kind,
    name: input.name,
    value: input.value,
    total: input.total,
    used: 0,
    posts: JSON.stringify(input.posts ?? []),
    until: input.until ?? '',
    email: (input.email ?? '').toLowerCase(),
    source: input.source ?? '',
    active: 1,
    created_at: now(),
  });
  return (await findCode(code))!;
}
/** Finds a code that works for an entry on a day, or says why it does not. */
export async function codeFor(text: string, post: number): Promise<Code> {
  const code = await findCode(text);
  if (!code?.active) throw new BadCode();
  if (code.until && code.until < local(Date.now(), option('timezone')).slice(0, 10)) throw new BadCode('Ten kod stracił ważność.');
  if (code.posts.length && !code.posts.includes(post)) throw new BadCode('Ten kod dotyczy czegoś innego.');
  return code;
}
/** Prices of bookings made together after a code, and what each of them takes from it. */
export function withCode(code: Code, prices: number[], people: number): { price: number; used: Used }[] {
  const first = { id: code.id, code: code.code, kind: code.kind };
  if (code.kind === 'pass') return prices.map((price) => ({ price: 0, used: { ...first, uses: people, off: price } }));
  let left = code.value;
  return prices.map((price, index) => {
    const off = code.kind === 'percent' ? Math.round((price * code.value) / 100) : Math.min(price, left);
    if (code.kind === 'amount') left -= off;
    // One form uses a discount once, however many weeks it is for.
    return { price: price - off, used: { ...first, uses: index ? 0 : 1, off } };
  });
}
/** Takes uses inside of the transaction of a booking, so the last one never goes to two people. */
export async function useCode(used: Used): Promise<void> {
  if (
    used.uses &&
    !(
      await run(
        'UPDATE {x_booking_codes} SET used = used + ? WHERE id = ? AND active = 1 AND (total = 0 OR used + ? <= total)',
        used.uses,
        used.id,
        used.uses,
      )
    ).changes
  )
    throw new BadCode(used.kind === 'pass' ? 'Na karnecie nie ma już tylu wejść.' : 'Ten kod wykorzystano już tyle razy, ile można.');
}
export const giveCodeBack = async (used: Used): Promise<void> => {
  if (used.uses)
    await run(
      'UPDATE {x_booking_codes} SET used = CASE WHEN used > ? THEN used - ? ELSE 0 END WHERE id = ?',
      used.uses,
      used.uses,
      used.id,
    );
};
/** Makes passes bought in the shop and sends them, once for each line of an order. */
export async function deliverPasses(order: Order): Promise<number> {
  let made = 0;
  for (const line of await linesOf(order.id)) {
    if (!line.post_id) continue;
    const fields = await meta(line.post_id);
    const entries = Math.trunc(Number(fields.bk_pass)) || 0;
    const source = `order:${order.id}:${line.id}`;
    if (entries < 1 || (await get('SELECT 1 AS found FROM {x_booking_codes} WHERE source = ?', source))) continue;
    const days = Math.trunc(Number(fields.bk_pass_days)) || 0;
    const until = days > 0 ? local(Date.now() + days * 864e5, option('timezone')).slice(0, 10) : '';
    const code = await addCode({
      kind: 'pass',
      name: line.name,
      value: 0,
      total: entries * Number(line.quantity),
      posts: [fields.bk_pass_for ?? []].flat().map(Number).filter(Boolean),
      until,
      email: order.email,
      source,
    });
    made++;
    await withLanguage(order.data.language || mainLanguage(), true, () =>
      sendMail({
        to: order.email,
        private: true,
        subject: t('Twój karnet: {title}', { title: line.name }),
        html: `<p style="font-size:22px"><strong>${escapeHtml(code.code)}</strong><br>${escapeHtml(t('Wejścia: {count}', { count: code.total }))}</p><p>${escapeHtml(t('Wpisz ten kod przy rezerwacji. Każda osoba na każdej wizycie to jedno wejście.'))}${until ? ` ${escapeHtml(t('Ważny do {date}.', { date: until }))}` : ''}</p>`,
      }),
    ).catch((error) => console.error('[booking]', error.message));
  }
  return made;
}
/** Passes from an order that was taken back stop working. */
export const dropPasses = async (order: number): Promise<number> =>
  (await run('UPDATE {x_booking_codes} SET active = 0 WHERE source LIKE ?', `order:${order}:%`)).changes;
