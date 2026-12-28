import { randomInt } from 'node:crypto';
import { all, get, insert, now, run } from '@/core/db';
import { mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { today } from './catalog';
import { answersOf } from './custom';
import { money } from './money';
import { addNote, linesOf, type Order } from './orders';

export interface Voucher {
  id: number;
  code: string;
  amount: number;
  balance: number;
  order_id: number | null;
  email: string;
  expires_on: string;
  note: string;
  created_at: string;
}
const read = (row: any): Voucher => ({ ...row, id: Number(row.id), amount: Number(row.amount), balance: Number(row.balance) });
/** Without letters and digits that look alike. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = (): string =>
  `KP-${Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-')}`;
export const isVoucherCode = (code: string): boolean => /^KP-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code);
export const findVoucher = async (code: string): Promise<Voucher | null> => {
  const row = isVoucherCode(code) ? await get('SELECT * FROM {shop_vouchers} WHERE code = ?', code) : undefined;
  return row ? read(row) : null;
};
export const usable = (voucher: Voucher | null): voucher is Voucher =>
  !!voucher && voucher.balance > 0 && (!voucher.expires_on || voucher.expires_on >= today());
export async function makeVoucher(
  amount: number,
  more: { key: string; orderId?: number | null; email?: string; note?: string; days?: number },
): Promise<{ voucher: Voucher; fresh: boolean }> {
  if (!Number.isInteger(amount) || amount < 1) throw new Error('Podaj kwotę karty.');
  const known = async (): Promise<any> => get('SELECT * FROM {shop_vouchers} WHERE make_key = ?', more.key);
  const before = await known();
  if (before) return { voucher: read(before), fresh: false };
  const days = more.days ?? Math.max(0, Number(option<Record<string, any>>('plugin_shop', {}).voucher_days ?? 365) || 0);
  try {
    const id = await insert('shop_vouchers', {
      code: newCode(),
      make_key: more.key,
      amount,
      balance: amount,
      order_id: more.orderId ?? null,
      email: more.email ?? '',
      expires_on: days ? today(new Date(Date.now() + days * 864e5)) : '',
      note: (more.note ?? '').slice(0, 300),
      created_at: now(),
    });
    await insert('shop_voucher_moves', { voucher_id: id, order_id: more.orderId ?? null, change_by: amount, created_at: now() });
    return { voucher: read(await get('SELECT * FROM {shop_vouchers} WHERE id = ?', id)), fresh: true };
  } catch (error) {
    const row = await known();
    if (row) return { voucher: read(row), fresh: false };
    throw error;
  }
}
/** Takes money off a card inside of the transaction of an order. False when somebody has just used it. */
export async function spend(id: number, amount: number, orderId: number): Promise<boolean> {
  if (!(await run('UPDATE {shop_vouchers} SET balance = balance - ? WHERE id = ? AND balance >= ?', amount, id, amount)).changes)
    return false;
  await insert('shop_voucher_moves', { voucher_id: id, order_id: orderId, change_by: -amount, created_at: now() });
  return true;
}
/** Puts back what an order took off a card and has not been put back yet. */
export async function giveVoucherBack(order: Pick<Order, 'id'>): Promise<number> {
  const rows = await all<{ voucher_id: number; sum: number }>(
    'SELECT voucher_id, SUM(change_by) AS sum FROM {shop_voucher_moves} WHERE order_id = ? AND voucher_id NOT IN (SELECT id FROM {shop_vouchers} WHERE order_id = ?) GROUP BY voucher_id',
    order.id,
    order.id,
  );
  let back = 0;
  for (const row of rows) {
    const amount = -Number(row.sum);
    if (amount <= 0) continue;
    await run('UPDATE {shop_vouchers} SET balance = balance + ? WHERE id = ?', amount, row.voucher_id);
    await insert('shop_voucher_moves', { voucher_id: row.voucher_id, order_id: order.id, change_by: amount, created_at: now() });
    back += amount;
  }
  return back;
}
/** Makes the cards bought in an order and sends them. Safe to run again: each piece gives one card. */
export async function deliverVouchers(order: Order): Promise<number> {
  let made = 0;
  for (const line of await linesOf(order.id)) {
    if (line.rate !== 'np') continue;
    const answers = answersOf(line.custom);
    const [to, wish] = ['to', 'wish'].map((key) => answers.find((one) => one.key === key)?.value ?? '');
    for (let piece = 0; piece < Number(line.quantity); piece++) {
      const { voucher, fresh } = await makeVoucher(Number(line.price), {
        key: `order:${order.id}:${line.id}:${piece}`,
        orderId: order.id,
        email: to || order.email,
      });
      if (!fresh) continue;
      made++;
      const code = order.data.language || mainLanguage();
      await withLanguage(code, true, () =>
        sendMail({
          to: to || order.email,
          private: true,
          subject: t('Karta podarunkowa {amount}: {site}', {
            amount: money(voucher.amount, order.currency, code),
            site: option('site_title'),
          }),
          html: `${to ? `<p>${escapeHtml(t('{name} daje Ci kartę podarunkową.', { name: order.data.address.name }))}</p>` : ''}${wish ? `<blockquote>${escapeHtml(wish).replace(/\n/g, '<br>')}</blockquote>` : ''}<p style="font-size:22px"><strong>${escapeHtml(voucher.code)}</strong><br>${escapeHtml(money(voucher.amount, order.currency, code))}</p><p>${escapeHtml(t('Wpisz kod w koszyku. Kartą zapłacisz także za kilka zamówień, aż skończy się kwota.'))}${voucher.expires_on ? ` ${escapeHtml(t('Ważna do {date}.', { date: voucher.expires_on }))}` : ''}</p><p><a href="${siteUrl('/')}">${escapeHtml(option('site_title'))}</a></p>`,
        }),
      ).catch((error) => console.error('[shop]', error.message));
    }
  }
  if (made) await addNote(order.id, t('Karty podarunkowe wysłane: {count}', { count: made }, mainLanguage()), null);
  return made;
}
/** Cards bought in an order that is taken back stop working, if nobody has used them. */
export async function dropVouchers(orderId: number): Promise<number> {
  const rows = await all<{ id: number; balance: number }>(
    'SELECT id, balance FROM {shop_vouchers} WHERE order_id = ? AND balance > 0',
    orderId,
  );
  for (const row of rows)
    if ((await run('UPDATE {shop_vouchers} SET balance = 0 WHERE id = ? AND balance = ?', row.id, row.balance)).changes)
      await insert('shop_voucher_moves', { voucher_id: row.id, order_id: orderId, change_by: -Number(row.balance), created_at: now() });
  return rows.length;
}
