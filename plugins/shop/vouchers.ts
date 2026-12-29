import { randomInt } from 'node:crypto';
import { all, get, insert, now, run } from '@/core/db';
import { language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { today } from './catalog';
import { answersOf } from './custom';
import { money } from './money';
import { addNote, findOrder, linesOf, type Order } from './orders';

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
export async function deliverVouchers(order: Order, until = today()): Promise<number> {
  let made = 0;
  for (const line of await linesOf(order.id)) {
    if (line.rate !== 'np') continue;
    const answers = answersOf(line.custom);
    const [to, wish, day] = ['to', 'wish', 'day'].map((key) => answers.find((one) => one.key === key)?.value ?? '');
    if (day > until) {
      if (await get('SELECT 1 AS found FROM {x_shop_gifts} WHERE order_id = ? AND line_id = ?', order.id, line.id)) continue;
      await insert('x_shop_gifts', { order_id: order.id, line_id: line.id, send_on: day });
      await addNote(order.id, t('Karta podarunkowa zostanie wysłana {date}', { date: day }, mainLanguage()), null);
      continue;
    }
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
          html: `${to ? `<p>${escapeHtml(t('{name} daje Ci kartę podarunkową.', { name: order.data.address.name }))}</p>` : ''}${wish ? `<blockquote>${escapeHtml(wish).replace(/\n/g, '<br>')}</blockquote>` : ''}<p style="font-size:22px"><strong>${escapeHtml(voucher.code)}</strong><br>${escapeHtml(money(voucher.amount, order.currency, code))}</p><p>${escapeHtml(t('Wpisz kod w koszyku. Kartą zapłacisz także za kilka zamówień, aż skończy się kwota.'))}${voucher.expires_on ? ` ${escapeHtml(t('Ważna do {date}.', { date: voucher.expires_on }))}` : ''}</p><p><a href="${siteUrl(`/pressa/shop/balance?language=${code}`)}">${escapeHtml(t('Sprawdź saldo'))}</a></p><p><a href="${siteUrl('/')}">${escapeHtml(option('site_title'))}</a></p>`,
        }),
      ).catch((error) => console.error('[shop]', error.message));
    }
  }
  if (made) await addNote(order.id, t('Karty podarunkowe wysłane: {count}', { count: made }, mainLanguage()), null);
  return made;
}
/** Sends cards whose day has come. The state of the order is checked again, as the money may have gone back meanwhile. */
export async function sendGifts(day = today()): Promise<number> {
  let made = 0;
  const rows = await all<{ order_id: number }>('SELECT DISTINCT order_id FROM {x_shop_gifts} WHERE send_on <= ?', day);
  for (const { order_id: id } of rows) {
    const order = await findOrder(Number(id));
    if (order?.paid_at && ['paid', 'packing', 'sent', 'done'].includes(order.status)) made += await deliverVouchers(order, day);
    await run('DELETE FROM {x_shop_gifts} WHERE order_id = ? AND send_on <= ?', id, day);
  }
  return made;
}
/** What the holder of a card may know about it: how much is left and what it was used for. */
export async function balanceHtml(code: string, blocked: boolean): Promise<string> {
  const say = (text: string, values?: Record<string, string>): string => escapeHtml(t(text, values));
  const cash = (cents: number): string => escapeHtml(money(cents, 'PLN', language()));
  const card = blocked || !code ? null : await findVoucher(code);
  const day = (value: string): string =>
    escapeHtml(new Date(value).toLocaleDateString(language(), { dateStyle: 'medium', timeZone: option('timezone') }));
  const moves = card
    ? await all<{ change_by: number; created_at: string }>(
        'SELECT change_by, created_at FROM {shop_voucher_moves} WHERE voucher_id = ? ORDER BY id DESC LIMIT 20',
        card.id,
      )
    : [];
  const said = card
    ? `<p class="shop-sum"><span>${say('Na karcie jest')}</span><span>${cash(card.balance)}</span></p>${card.expires_on ? `<p class="shop-note">${card.expires_on < today() ? say('Karta straciła ważność {date}.', { date: card.expires_on }) : say('Ważna do {date}.', { date: card.expires_on })}</p>` : ''}<table class="shop-facts"><tbody>${moves.map((move) => `<tr><th scope="row">${day(move.created_at)}</th><td>${Number(move.change_by) > 0 ? '+' : ''}${cash(Number(move.change_by))}</td></tr>`).join('')}</tbody></table>`
    : blocked
      ? `<p class="shop-message" role="alert">${say('Za dużo prób. Spróbuj ponownie za godzinę.')}</p>`
      : code
        ? `<p class="shop-message" role="alert">${say('Nie ma takiej karty. Sprawdź kod.')}</p>`
        : '';
  return `<form class="shop-checkout" method="post" action="/pressa/shop/balance" data-plugin="shop">${said}<label>${say('Kod karty podarunkowej')}<input name="code" required maxlength="40" autocomplete="off" autocapitalize="characters" placeholder="KP-XXXX-XXXX-XXXX"></label><input type="hidden" name="language" value="${language()}"><p><button>${say('Sprawdź saldo')}</button></p></form>`;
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
