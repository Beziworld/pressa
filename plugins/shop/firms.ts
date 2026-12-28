import { all, count, get, insert, now, run, transaction } from '@/core/db';
import { labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { findUser } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { priceOf, type Item, type Price } from './catalog';
import { money, percentOf } from './money';
import { dueOf, type Order } from './orders';

type Settings = Record<string, any>;
const settingsOf = (): Settings => option<Settings>('plugin_shop', {});
/** Customers who share prices. Kept in the settings and known by the key. */
export interface Group {
  key: string;
  name: string;
  percent: number;
  net: boolean;
}
export const groupsOf = (settings: Settings): Group[] =>
  (Array.isArray(settings.groups) ? settings.groups : []).flatMap((row: any): Group[] => {
    const key = String(row?.key ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 40);
    return key
      ? [
          {
            key,
            name: String(row.name || key),
            percent: Math.min(100, Math.max(0, Number(String(row.percent ?? 0).replace(',', '.')) || 0)),
            net: !!row.net,
          },
        ]
      : [];
  });
export interface Firm {
  id: number;
  name: string;
  nip: string;
  street: string;
  city: string;
  group_key: string;
  credit: number;
  days: number;
  note: string;
  created_at: string;
}
export interface Member {
  user_id: number;
  firm_id: number;
  approver: number;
  /** The highest order without the consent of somebody else; null when there is no limit. */ most: number | null;
}
const readFirm = (row: any): Firm => ({ ...row, id: Number(row.id), credit: Number(row.credit), days: Number(row.days) });
export const findFirm = async (id: number): Promise<Firm | null> => {
  const row = await get('SELECT * FROM {shop_firms} WHERE id = ?', id);
  return row ? readFirm(row) : null;
};
export const membersOf = async (firmId: number): Promise<(Member & { name: string; email: string })[]> =>
  (
    await all<any>(
      'SELECT m.*, u.name, u.email FROM {shop_members} m JOIN {users} u ON u.id = m.user_id WHERE m.firm_id = ? ORDER BY u.name',
      firmId,
    )
  ).map((row) => ({
    ...row,
    user_id: Number(row.user_id),
    firm_id: Number(row.firm_id),
    approver: Number(row.approver),
    most: row.most === null ? null : Number(row.most),
  }));
export interface Client {
  firm: Firm;
  member: Member;
  group: Group | null;
  prices: Map<number, number>;
}
export async function clientOf(userId: number | null | undefined): Promise<Client | null> {
  const row = userId ? await get<any>('SELECT * FROM {shop_members} WHERE user_id = ?', userId) : undefined;
  const firm = row && (await findFirm(Number(row.firm_id)));
  if (!firm) return null;
  const group = groupsOf(settingsOf()).find((one) => one.key === firm.group_key) ?? null;
  const prices = new Map(
    group
      ? (
          await all<{ item_id: number; price: number }>('SELECT item_id, price FROM {shop_group_prices} WHERE group_key = ?', group.key)
        ).map((one) => [Number(one.item_id), Number(one.price)])
      : [],
  );
  return {
    firm,
    member: {
      user_id: Number(row.user_id),
      firm_id: firm.id,
      approver: Number(row.approver),
      most: row.most === null ? null : Number(row.most),
    },
    group,
    prices,
  };
}
/** The client of a visit, read once at its beginning, because prices are asked for in many places. */
const clients = new WeakMap<object, Client | null>();
export async function meetClient(): Promise<void> {
  const visit = currentVisit();
  if (visit?.user && !clients.has(visit)) clients.set(visit, await clientOf(visit.user.id));
}
export const currentClient = (): Client | null => {
  const visit = currentVisit();
  return visit ? (clients.get(visit) ?? null) : null;
};
/** The price for whoever is looking. An own price of the group counts first, then its percent, and never more than anybody pays. */
export function priceNow(item: Item, client = currentClient()): Price {
  const open = priceOf(item);
  if (!client?.group) return open;
  const own = client.prices.get(item.id) ?? item.price - percentOf(item.price, client.group.percent);
  return own < open.now ? { now: own, regular: open.regular, onSale: false } : open;
}
export const showsNet = (): boolean => !!currentClient()?.group?.net;

/** Money a firm still owes for goods it has already got. */
export async function debtOf(firmId: number): Promise<number> {
  return Number(
    (await get<{ s: number }>(
      "SELECT COALESCE(SUM(total - voucher_total), 0) AS s FROM {shop_orders} WHERE firm_id = ? AND payment = 'credit' AND paid_at IS NULL AND status NOT IN ('cancelled', 'refunded')",
      firmId,
    ))!.s,
  );
}
export async function creditLeft(firm: Firm): Promise<number> {
  return Math.max(0, firm.credit - (await debtOf(firm.id)));
}
export const payBy = (order: Order, days: number): string =>
  new Date(Date.parse(order.created_at) + days * 864e5).toISOString().slice(0, 10);
/** Orders on credit whose time has passed, the oldest first. */
export async function overdue(): Promise<(Order & { firm_name: string; due_on: string })[]> {
  return (
    await all<any>(
      "SELECT o.*, f.name AS firm_name, f.days FROM {shop_orders} o JOIN {shop_firms} f ON f.id = o.firm_id WHERE o.payment = 'credit' AND o.paid_at IS NULL AND o.status NOT IN ('cancelled', 'refunded', 'held') ORDER BY o.id LIMIT 500",
    )
  )
    .map((row) => ({ ...row, due_on: payBy(row, Number(row.days)) }))
    .filter((row) => row.due_on < new Date().toISOString().slice(0, 10));
}
/** Reminds firms of what they owe: on the first day after the time and then once a week. */
export async function remindDebts(): Promise<number> {
  let sent = 0;
  for (const order of await overdue()) {
    const late = Math.round((Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(order.due_on)) / 864e5);
    if (late % 7 !== 1) continue;
    const data = JSON.parse(String(order.data));
    const code = data.language || mainLanguage();
    await withLanguage(code, true, () =>
      sendMail({
        to: order.email,
        subject: t('Minął termin płatności: zamówienie {number}', { number: order.number }),
        html: `<p>${escapeHtml(t('Do zapłaty zostało {amount}. Termin minął {date}.', { amount: money(dueOf(order), order.currency, code), date: order.due_on }))}</p>${data.paymentText ? `<p>${escapeHtml(data.paymentText).replace(/\n/g, '<br>')}</p>` : ''}<p>${escapeHtml(t('Jeśli przelew jest już w drodze, nic nie rób.'))}</p>`,
      }),
    ).catch((error) => console.error('[shop]', error.message));
    sent++;
  }
  return sent;
}

/** Whether somebody else in the firm has to agree to an order of this value. */
export async function needsConsent(client: Client | null, total: number): Promise<boolean> {
  if (!client || client.member.approver || client.member.most === null || total <= client.member.most) return false;
  return (await count('SELECT COUNT(*) FROM {shop_members} WHERE firm_id = ? AND approver = 1', client.firm.id)) > 0;
}
export async function askConsent(order: Order): Promise<void> {
  if (!order.firm_id) return;
  const people = (await membersOf(order.firm_id)).filter((one) => one.approver);
  const who = await findUser(order.user_id);
  for (const one of people)
    await withLanguage(order.data.language || mainLanguage(), true, () =>
      sendMail({
        to: one.email,
        subject: t('Zamówienie {number} czeka na Twoją zgodę', { number: order.number }),
        html: `<p>${escapeHtml(t('{name} zamawia za {amount}.', { name: who?.name ?? order.email, amount: money(order.total, order.currency) }))}</p><p><a href="${siteUrl('/pressa/shop/firm')}">${escapeHtml(t('Zobacz i zdecyduj'))}</a></p>`,
      }),
    ).catch((error) => console.error('[shop]', error.message));
}

export interface FirmInput {
  name: string;
  nip: string;
  street: string;
  city: string;
  group_key: string;
  credit: number;
  days: number;
  note: string;
}
export async function saveFirm(input: FirmInput, id?: number): Promise<number> {
  const clean = {
    name: input.name.trim().slice(0, 300),
    nip: input.nip.replace(/[\s-]/g, '').toUpperCase().slice(0, 30),
    street: input.street.trim().slice(0, 300),
    city: input.city.trim().slice(0, 190),
    group_key: input.group_key,
    credit: Math.max(0, Math.round(input.credit) || 0),
    days: Math.min(365, Math.max(0, Math.trunc(input.days) || 0)),
    note: input.note.trim().slice(0, 500),
  };
  if (!clean.name) throw new Error('Podaj nazwę firmy.');
  if (!id) return insert('shop_firms', { ...clean, created_at: now() });
  const names = Object.keys(clean) as (keyof typeof clean)[];
  await run(
    `UPDATE {shop_firms} SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`,
    ...names.map((name) => clean[name]),
    id,
  );
  return id;
}
/** Puts a person into a firm; everybody belongs to one at most. */
export async function saveMember(firmId: number, userId: number, approver: boolean, most: number | null): Promise<void> {
  await transaction(async () => {
    await run('DELETE FROM {shop_members} WHERE user_id = ?', userId);
    await insert('shop_members', { user_id: userId, firm_id: firmId, approver: Number(approver), most });
  });
}

export type OfferStatus = 'asked' | 'sent' | 'used' | 'closed';
export const OFFER_STATUS: Record<OfferStatus, string> = labels({
  asked: 'Czeka na wycenę',
  sent: 'Wysłana',
  used: 'Zamówiona',
  closed: 'Zamknięta',
});
/** `price` is what the shop offers for a piece; until then it is the usual one. */
export interface OfferLine {
  item: number;
  name: string;
  quantity: number;
  usual: number;
  price: number;
}
export interface OfferData {
  name: string;
  company: string;
  phone: string;
  message: string;
  language: string;
  lines: OfferLine[];
  answer?: string;
}
export interface Quotation {
  id: number;
  email: string;
  user_id: number | null;
  status: OfferStatus;
  data: OfferData;
  valid_to: string;
  created_at: string;
}
export const findQuotation = async (id: number): Promise<Quotation | null> => {
  const row = await get<any>('SELECT * FROM {shop_offers} WHERE id = ?', id);
  return row ? { ...row, id: Number(row.id), data: JSON.parse(row.data) } : null;
};
