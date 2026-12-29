import { createHash, randomBytes } from 'node:crypto';
import { isCrossed, all, count, get, insert, json, now, run, transaction } from '@/core/db';
import { applyFilters, doAction } from '@/core/hooks';
import { labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { touchContent } from '@/core/page-cache';
import { meta } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { digest } from '@/core/users';
import { escapeHtml } from '@/core/util';
import { needsShipping, today } from './catalog';
import type { FullLine } from './cart';
import { giveCodeBack, prepareCode, takeCode, usedUp } from './discounts';
import { answersHtml, answersOf } from './custom';
import { placesOf, returnPieces, takeLots } from './lots';
import { rateLabel, type Taxing } from './taxes';
import { movePoints } from './loyalty';
import { money, taxes, type Line } from './money';
import { giveVoucherBack, spend } from './vouchers';

export type OrderStatus = 'held' | 'new' | 'paid' | 'packing' | 'sent' | 'done' | 'cancelled' | 'refunded';
export const ORDER_STATUS: Record<OrderStatus, string> = labels({
  held: 'Czeka na zgodę w firmie',
  new: 'Czeka na płatność',
  paid: 'Do realizacji',
  packing: 'Pakowane',
  sent: 'Wysłane',
  done: 'Zakończone',
  cancelled: 'Anulowane',
  refunded: 'Zwrócone',
});
/** What may follow each state. Goods come back to stock only on the way to `cancelled`. */
export const NEXT: Record<OrderStatus, OrderStatus[]> = {
  held: ['new', 'paid', 'cancelled'],
  new: ['paid', 'cancelled'],
  paid: ['packing', 'sent', 'done', 'cancelled', 'refunded'],
  packing: ['paid', 'sent', 'done', 'cancelled', 'refunded'],
  sent: ['done', 'refunded'],
  done: ['refunded'],
  cancelled: [],
  refunded: [],
};
export interface Address {
  name: string;
  street: string;
  postcode: string;
  city: string;
  country: string;
}
export interface OrderData {
  address: Address;
  delivery?: Address;
  phone: string;
  company: string;
  nip: string;
  note: string;
  language: string;
  /** Names as the customer saw them, because settings may change later. */
  shippingName: string;
  paymentName: string;
  paymentText: string;
  /** Names of the promotions that lowered the price. */
  promos?: string[];
  /** Answers to the questions of the owner. */
  extra: { label: string; value: string }[];
  /** Documents the customer agreed to, with the exact version. */
  consents: { text: string; version: string; at: string }[];
  tracking?: string;
  /** Rate of tax on the delivery, and the rules the whole order was taxed by. */
  shippingRate?: string;
  taxing?: Taxing;
  /** Where the parcel waits, when the customer chose a point. */
  point?: { carrier: string; code: string; name: string; address: string };
  /** The booking this order pays for, whose page tells more. */
  booking?: { id: number; url: string };
  /** What the order opens for the customer: the number of an access of the members plugin. */
  access?: number;
  /** The plan of the members plugin this order pays for. */
  plan?: number;
  /** The gift this order was made for. It is no sale: there are no invoices, points or messages of the shop. */
  giving?: number;
  /** The order of meals this one pays for. */
  meal?: number;
  /** The company in a directory whose highlight this order pays for, and for how many days. */
  highlight?: { post: number; days: number };
  /** Later payments will come by themselves, so the operator is asked to keep the card. */
  keep?: boolean;
  /** The subscription this order was made for. */
  subscription?: number;
  /** The marketplace the order comes from. It talks to the customer itself, so the shop sends no messages. */
  market?: { name: string; id: string; login?: string };
  /** When the parcel was promised to come. */
  expected?: { from: string; to: string };
  /** What the customer has paid, kept once the order was corrected, so that the difference can be seen. */
  settled?: number;
  /** What was left of the payments online when the difference was last settled, so that later refunds can be told from it. */
  squared?: number;
}
export interface Order {
  id: number;
  /** Digest of the name the order was made under, so that it is made once. */
  place_key?: string;
  number: string;
  status: OrderStatus;
  email: string;
  user_id: number | null;
  currency: string;
  items_total: number;
  shipping_total: number;
  discount_total: number;
  code: string | null;
  total: number;
  /** Paid with a gift card, and points spent. */ voucher_id: number | null;
  voucher_total: number;
  points_used: number;
  firm_id: number | null;
  payment: string;
  shipping: string;
  data: OrderData;
  paid_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface OrderLine {
  id: number;
  order_id: number;
  item_id: number | null;
  post_id: number | null;
  name: string;
  sku: string;
  quantity: number;
  price: number;
  total: number;
  discount: number;
  rate: string;
  counted: number;
  parts: string | null;
  custom: string | null;
}
/** An order written by something else than the cart may lack a part of its data, and it still has to open. */
const emptyData = (): OrderData => ({
  address: { name: '', street: '', postcode: '', city: '', country: '' },
  phone: '',
  company: '',
  nip: '',
  note: '',
  language: '',
  shippingName: '',
  paymentName: '',
  paymentText: '',
  extra: [],
  consents: [],
});
const hydrate = (row: any): Order => ({ ...row, data: { ...emptyData(), ...json<Partial<OrderData>>(row.data, {}) } });
export const findOrder = async (id: number): Promise<Order | null> => {
  const row = await get('SELECT * FROM {shop_orders} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
/** An order opened by its customer; the link holds a secret, of which only the hash is kept. */
export const orderByToken = async (token: string): Promise<Order | null> => {
  const row = /^[\w-]{30,60}$/.test(token) ? await get('SELECT * FROM {shop_orders} WHERE token = ?', digest(token)) : undefined;
  return row ? hydrate(row) : null;
};
export const linesOf = (orderId: number): Promise<OrderLine[]> =>
  all<OrderLine>('SELECT * FROM {shop_lines} WHERE order_id = ? ORDER BY id', orderId);

export interface Shipping {
  id: string;
  name: string;
  price: number;
  /** Tax rate of the delivery. */ rate: string;
  about: string;
  cod: boolean;
  pickup: boolean;
  carrier: string;
  /** The customer chooses a point. */ point: boolean;
  /** How much more has to be bought for this delivery to be free. */ lacks?: number;
  places: string;
  days: { from: number; to: number };
}
const lineRows = (text: unknown): string[] =>
  String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
/** Price of a parcel by weight, from lines such as `2000 = 15,99`; null when it is too heavy. */
export function rateFor(table: { upTo: number; price: number }[], weight: number): number | null {
  return [...table].sort((a, b) => a.upTo - b.upTo).find((row) => weight <= row.upTo)?.price ?? null;
}
/** Three sides in centimetres from text such as "30 x 20 x 10", the longest first. */
export function sidesOf(text: unknown): number[] | null {
  const sides = (
    String(text ?? '')
      .replace(/,/g, '.')
      .match(/\d+(\.\d+)?/g) ?? []
  ).map(Number);
  return sides.length === 3 && sides.every((side) => side > 0) ? sides.sort((a, b) => b - a) : null;
}
/** A box that surely holds all pieces laid one on another. Empty when the size of some piece is not known. */
export function boxOf(lines: FullLine[]): number[] {
  const goods = lines.filter((line) => needsShipping(line.fields));
  const all_ = goods.map((line) => ({ sides: sidesOf(line.fields.shop_size), quantity: line.quantity }));
  if (!goods.length || all_.some(({ sides }) => !sides)) return [];
  return [
    Math.max(...all_.map(({ sides }) => sides![0])),
    Math.max(...all_.map(({ sides }) => sides![1])),
    all_.reduce((sum, { sides, quantity }) => sum + sides![2] * quantity, 0),
  ].sort((a, b) => b - a);
}
/** Ways of delivery for a basket, with what each costs in this case. */
export function shippingsFor(
  methods: Record<string, any>[],
  cart: {
    total: number;
    weight: number;
    /** Centimetres of a box that holds everything, the longest side first. */ sides?: number[];
    /** A promotion pays for the delivery. */ free?: boolean;
  },
  country: string,
  cents: (value: unknown) => number | null,
): Shipping[] {
  return methods.flatMap((method, index) => {
    const countries: string[] =
      String(method.countries ?? '')
        .toUpperCase()
        .match(/[A-Z]{2}/g) ?? [];
    if (!String(method.name ?? '').trim() || (countries.length && !countries.includes(country))) return [];
    const table = lineRows(method.weights).flatMap((line) => {
      const [upTo, price] = line.split('=');
      const cost = cents(price);
      return Number(upTo) > 0 && cost !== null ? [{ upTo: Number(upTo), price: cost }] : [];
    });
    const boxes = lineRows(method.sizes).flatMap((line) => {
      const [size, price] = line.split('=');
      const most = sidesOf(size);
      const cost = cents(price ?? '');
      return most ? [{ most, price: cost }] : [];
    });
    const heavy = table.length ? rateFor(table, cart.weight) : (cents(method.price) ?? 0);
    const box =
      boxes.length && cart.sides?.length ? boxes.find(({ most }) => cart.sides!.every((side, index) => side <= most[index])) : undefined;
    // Both limits have to hold. The dearer of the two prices counts, as carriers do it.
    if (heavy === null || (boxes.length && cart.sides?.length && !box)) return [];
    const base = Math.max(heavy, box?.price ?? 0);
    const free = cents(method.free_from);
    // The place in the list and the name together, so an old form does not choose another method after a change of settings.
    return [
      {
        id: `${index}-${createHash('sha256').update(String(method.name)).digest('hex').slice(0, 8)}`,
        name: String(method.name),
        price: cart.free || (free !== null && cart.total >= free) ? 0 : base,
        ...(base && !cart.free && free !== null && cart.total < free ? { lacks: free - cart.total } : {}),
        rate: String(method.rate || '23'),
        about: String(method.about ?? ''),
        cod: !!method.cod,
        pickup: method.kind === 'pickup',
        carrier: method.kind === 'pickup' ? 'own' : String(method.carrier || ''),
        point: method.kind === 'point' || (method.kind === 'pickup' && lineRows(method.places).length > 0),
        places: String(method.places ?? ''),
        days: { from: Number(method.days_from) || 0, to: Number(method.days_to) || 0 },
      },
    ];
  });
}
/** A way of paying. `start` leads to a page of the operator; without it the order only waits. */
export interface Payment {
  id: string;
  name: string;
  about: string;
  /** Shown after the order, such as the number of the account. */ text: string;
  fee: number;
  /** The goods leave before the money comes. */ later: boolean;
  /** Minutes the pieces are kept for. */ hold: number;
  /** Smallest and largest amount the operator takes. */ range?: [number, number];
  start?: (order: Order, token: string) => Promise<string>;
}
/** Whether an operator takes this amount. */
export const fits = (payment: Payment, amount: number): boolean =>
  !payment.range || (amount >= payment.range[0] && amount <= payment.range[1]);
export async function paymentsFor(
  settings: Record<string, any>,
  shipping: Shipping | null,
  cents: (value: unknown) => number | null,
): Promise<Payment[]> {
  const list: Payment[] = [];
  if (settings.transfer !== false && settings.account)
    list.push({
      id: 'transfer',
      name: t('Przelew tradycyjny'),
      about: t('Wyślemy zamówienie, gdy wpłata dotrze na konto.'),
      text: String(settings.account),
      fee: 0,
      later: false,
      hold: Math.max(1, Number(settings.transfer_days) || 7) * 1440,
    });
  if (settings.cod && shipping?.cod)
    list.push({
      id: 'cod',
      name: shipping.pickup ? t('Płatność przy odbiorze w punkcie') : t('Płatność przy odbiorze'),
      about: '',
      text: '',
      fee: cents(settings.cod_fee) ?? 0,
      later: true,
      hold: 0,
    });
  return applyFilters('shop:payments', list, settings) as Promise<Payment[]>;
}

export interface Loose {
  name: string;
  sku: string;
  quantity: number;
  total: number;
  rate: string;
}
export interface Placing {
  key: string;
  email: string;
  userId: number | null;
  visitor: string;
  lines: FullLine[];
  shipping: Shipping | null;
  payment: Payment;
  data: OrderData;
  currency: string;
  /** Code of a promotion to be used up. */ code?: string;
  limit?: number;
  /** How many times one customer may use the code. */
  each?: number;
  voucher?: { id: number; balance: number } | null;
  points?: number;
  firmId?: number | null;
  /** Somebody else in the firm has to agree first. */ held?: boolean;
  /** An offer of the shop that this order takes up. */ offerId?: number;
  /** Things sold without a page of a product, such as a visit. */ loose?: Loose[];
  /** Sold already somewhere else, so it is taken in even when pieces are missing. */ sold?: {
    paid: boolean;
    /** Things the shop does not know. */ loose: Loose[];
  };
}
/** Tries again when the database could not put two sales at once in order. */
export async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let turn = 0; ; turn++) {
    try {
      return await work();
    } catch (error) {
      if (turn >= 8 || !isCrossed(error)) throw error;
      await new Promise((resolve) => {
        setTimeout(resolve, 15 * 2 ** Math.min(turn, 5) * Math.random() + 5);
      });
    }
  }
}
export class CodeGone extends Error {}
export class SoldOut extends Error {
  readonly items: number[];
  constructor(names: string[], items: number[]) {
    super(t('Ktoś był szybszy i zabrakło: {names}. Zmień liczbę sztuk w koszyku.', { names: names.join(', ') }));
    this.items = items;
  }
}

/**
 * Makes an order and takes its pieces out of stock in one step: either both happen or neither.
 * The number of pieces is checked by the same command that lowers it, so two people never buy the
 * last one. The same form sent twice gives the same order.
 */
export async function placeOrder(input: Placing): Promise<{ order: Order; token: string; fresh: boolean }> {
  // The secret comes from the form, so a repeated sending can lead to the same page.
  const token = createHash('sha256').update(`order:${input.key}`).digest('base64url');
  const key = digest(input.key);
  const done = await get('SELECT * FROM {shop_orders} WHERE place_key = ?', key);
  if (done) return { order: hydrate(done), token, fresh: false };
  const wanted = new Map<number, { quantity: number; name: string }>();
  const want = (item: number, quantity: number, name: string): void =>
    void wanted.set(item, { quantity: (wanted.get(item)?.quantity ?? 0) + quantity, name });
  const counts = new Set(
    (
      await all<{ id: number }>(
        `SELECT id FROM {shop_items} WHERE stock IS NOT NULL AND id IN (${input.lines.flatMap((line) => line.parts?.map((part) => part.item) ?? [line.item.id]).join(', ') || '0'})`,
      )
    ).map((row) => Number(row.id)),
  );
  for (const line of input.lines)
    for (const part of line.parts ?? [{ item: line.item.id, quantity: 1, name: nameOf(line) }])
      if (counts.has(Number(part.item)))
        want(Number(part.item), part.quantity * line.quantity, line.parts ? `${nameOf(line)}: ${part.name}` : part.name);
  const depots = placesOf(option('plugin_shop', {}));
  const discount = input.lines.reduce((sum, line) => sum + (line.discount ?? 0), 0);
  const loose = [...(input.loose ?? []), ...(input.sold?.loose ?? [])];
  const items = [...input.lines, ...loose].reduce((sum, line) => sum + line.total, 0) - discount;
  if (input.code) await prepareCode(input.code);
  const shipping = (input.shipping?.price ?? 0) + input.payment.fee;
  const card = input.voucher ? Math.min(input.voucher.balance, items + shipping) : 0;
  const due = items + shipping - card;
  const at = now();
  try {
    const id = await patiently(() =>
      transaction(async () => {
        const short: number[] = [];
        // Always in the same order, so two orders never wait for each other.
        const counted = [...wanted].sort(([a], [b]) => a - b);
        const missing: string[] = [];
        for (const entry of counted) {
          const [item, { quantity, name }] = entry;
          if (
            (
              await run(
                `UPDATE {shop_items} SET stock = stock - ? WHERE id = ?${input.sold ? '' : ' AND active = 1'} AND stock >= ?`,
                quantity,
                item,
                quantity,
              )
            ).changes
          )
            continue;
          if (!input.sold) {
            short.push(item);
            continue;
          }
          const left = Math.min(
            quantity,
            Math.max(0, Number((await get('SELECT stock FROM {shop_items} WHERE id = ?', item))?.stock ?? 0)),
          );
          if (!(await run('UPDATE {shop_items} SET stock = stock - ? WHERE id = ? AND stock >= ?', left, item, left)).changes)
            throw new Error('Stan zmienił się w międzyczasie. Otwórz ekran ponownie.');
          missing.push(`${name}: ${quantity - left}`);
          entry[1] = { quantity: left, name };
        }
        if (short.length)
          throw new SoldOut(
            short.map((item) => wanted.get(item)!.name),
            short,
          );
        if (input.code && !(await takeCode(input.code, input.limit ?? 0))) throw new CodeGone(t('Ten kod został już wykorzystany.'));
        // Taking the code holds its row, so two orders of one customer are counted one after the other.
        if (input.code && (await usedUp(input.code, input.each ?? 0, input.email, input.userId)))
          throw new CodeGone(t('Ten kod został już przez Ciebie wykorzystany. Usuń go z koszyka, żeby złożyć zamówienie.'));
        const made = await insert('shop_orders', {
          number: '',
          token: digest(token),
          place_key: key,
          status: input.held ? 'held' : input.payment.later || !due ? 'paid' : 'new',
          firm_id: input.firmId ?? null,
          email: input.email,
          user_id: input.userId,
          currency: input.currency,
          items_total: items,
          shipping_total: shipping,
          discount_total: discount,
          code: input.code || null,
          total: items + shipping,
          voucher_id: card ? input.voucher!.id : null,
          voucher_total: card,
          points_used: input.points ?? 0,
          payment: input.payment.id,
          shipping: input.shipping?.id ?? '',
          data: JSON.stringify(input.data),
          visitor: input.visitor,
          paid_at: due && !input.sold?.paid ? null : at,
          expires_at: input.held
            ? new Date(Date.now() + 7 * 864e5).toISOString()
            : input.payment.hold && due
              ? new Date(Date.now() + input.payment.hold * 6e4).toISOString()
              : null,
          created_at: at,
          updated_at: at,
        });
        await run('UPDATE {shop_orders} SET number = ? WHERE id = ?', `${today().slice(0, 4)}/${String(made).padStart(5, '0')}`, made);
        for (const line of input.lines)
          await insert('shop_lines', {
            order_id: made,
            item_id: line.item.id,
            post_id: line.post.id,
            name: nameOf(line).slice(0, 480),
            sku: line.item.sku,
            quantity: line.quantity,
            price: line.price.now,
            discount: line.discount ?? 0,
            total: line.total - (line.discount ?? 0),
            rate: line.item.rate,
            cost: line.item.cost ?? null,
            counted: Number(!line.parts && line.item.stock !== null),
            parts: line.parts ? JSON.stringify(line.parts) : null,
            custom: line.custom?.length ? JSON.stringify(line.custom) : null,
          });
        for (const line of loose)
          await insert('shop_lines', {
            order_id: made,
            item_id: null,
            post_id: null,
            name: line.name.slice(0, 480),
            sku: line.sku.slice(0, 100),
            quantity: line.quantity,
            price: Math.round(line.total / line.quantity),
            discount: 0,
            total: line.total,
            rate: line.rate,
            counted: 0,
          });
        if (missing.length)
          await insert('shop_events', {
            order_id: made,
            kind: 'note',
            text: t('W magazynie zabrakło: {names}.', { names: missing.join(', ') }, mainLanguage()),
            user_id: null,
            created_at: at,
          });
        if (card && !(await spend(input.voucher!.id, card, made)))
          throw new CodeGone(t('Na karcie jest już mniej pieniędzy. Sprawdź koszyk jeszcze raz.'));
        if (
          input.offerId &&
          !(await run("UPDATE {shop_offers} SET status = 'used' WHERE id = ? AND status = 'sent'", input.offerId)).changes
        )
          throw new CodeGone(t('Ta oferta jest już wykorzystana.'));
        if (input.points && (!input.userId || !(await movePoints(input.userId, -input.points, `spent:${made}`, made))))
          throw new CodeGone(t('Masz już mniej punktów. Sprawdź koszyk jeszcze raz.'));
        for (const [item, { quantity }] of counted) {
          // One row for each lot, with the number of pieces going down step by step.
          if (!quantity) continue;
          let after = Number((await get('SELECT stock FROM {shop_items} WHERE id = ?', item))!.stock) + quantity;
          for (const part of await takeLots(item, quantity, depots)) {
            after -= part.quantity;
            await insert('shop_moves', {
              item_id: item,
              lot_id: part.lot || null,
              change_by: -part.quantity,
              after_stock: after,
              reason: 'sale',
              order_id: made,
              user_id: null,
              created_at: at,
            });
          }
        }
        await insert('shop_events', { order_id: made, kind: 'status', text: 'Zamówienie złożone.', user_id: null, created_at: at });
        return made;
      }),
    );
    const order = (await findOrder(id))!;
    if (await runsLow(id)) await touchContent();
    await doAction('shop:order', order);
    return { order, token, fresh: true };
  } catch (error) {
    // The same form was sent twice at one moment and the other one was first.
    const other = await get('SELECT * FROM {shop_orders} WHERE place_key = ?', key);
    if (other) return { order: hydrate(other), token, fresh: false };
    throw error;
  }
}
/**
 * Takes more pieces for an order that is there already, inside of a transaction. Each item goes the
 * same way as in a new order: the number is lowered only when there is enough, then the lots follow.
 */
export async function takeMore(
  orderId: number,
  wanted: Map<number, { quantity: number; name: string }>,
  userId: number | null,
  at: string,
) {
  const depots = placesOf(option('plugin_shop', {}));
  const short: number[] = [];
  const taken = [...wanted].filter(([, { quantity }]) => quantity > 0).sort(([a], [b]) => a - b);
  for (const [item, { quantity }] of taken)
    if (!(await run('UPDATE {shop_items} SET stock = stock - ? WHERE id = ? AND stock >= ?', quantity, item, quantity)).changes)
      short.push(item);
  if (short.length) throw new Error(t('Nie ma tylu sztuk: {names}.', { names: short.map((item) => wanted.get(item)!.name).join(', ') }));
  for (const [item, { quantity }] of taken) {
    let after = Number((await get('SELECT stock FROM {shop_items} WHERE id = ?', item))!.stock) + quantity;
    for (const part of await takeLots(item, quantity, depots)) {
      after -= part.quantity;
      await insert('shop_moves', {
        item_id: item,
        lot_id: part.lot || null,
        change_by: -part.quantity,
        after_stock: after,
        reason: 'sale',
        order_id: orderId,
        user_id: userId,
        created_at: at,
      });
    }
  }
}
export const nameOf = (line: Pick<FullLine, 'post' | 'item'>): string =>
  line.item.name ? `${line.post.title}, ${line.item.name}` : line.post.title;

export interface Event {
  id: number;
  kind: string;
  text: string;
  user_id: number | null;
  created_at: string;
  author: string | null;
}
export const eventsOf = (orderId: number): Promise<Event[]> =>
  all<Event>(
    'SELECT e.*, u.name AS author FROM {shop_events} e LEFT JOIN {users} u ON u.id = e.user_id WHERE e.order_id = ? ORDER BY e.id DESC',
    orderId,
  );
export const addNote = (orderId: number, text: string, userId: number | null): Promise<number> =>
  insert('shop_events', { order_id: orderId, kind: 'note', text: text.slice(0, 5000), user_id: userId, created_at: now() });

/** Moves an order to another state. False when somebody has just moved it elsewhere, so nothing happens twice. */
export async function moveOrder(order: Order, status: OrderStatus, userId: number | null, reason = ''): Promise<boolean> {
  if (!NEXT[order.status].includes(status)) throw new Error('Tego stanu nie można teraz ustawić.');
  const at = now();
  const moved = await patiently(() =>
    transaction(async () => {
      const { changes } = await run(
        'UPDATE {shop_orders} SET status = ?, updated_at = ?, expires_at = NULL, paid_at = COALESCE(paid_at, ?) WHERE id = ? AND status = ?',
        status,
        at,
        (status === 'paid' && (order.status === 'new' || (order.status === 'held' && !dueOf(order)))) ||
          (status === 'done' && order.payment === 'cod')
          ? at
          : null,
        order.id,
        order.status,
      );
      if (!changes) return false;
      if (status === 'cancelled') {
        await returnPieces(order.id, 'back', userId, at);
        if (order.code) await giveCodeBack(order.code);
      }
      if (status === 'cancelled' || status === 'refunded') {
        if (order.voucher_total) await giveVoucherBack(order);
        if (order.points_used && order.user_id) await movePoints(order.user_id, order.points_used, `back:${order.id}`, order.id);
      }
      await insert('shop_events', {
        order_id: order.id,
        kind: 'status',
        text: reason ? `${status}: ${reason}` : status,
        user_id: userId,
        created_at: at,
      });
      return true;
    }),
  );
  if (moved && status === 'cancelled') await touchContent();
  if (moved) await doAction('shop:status', (await findOrder(order.id))!, order.status);
  return moved;
}
/** Lets go of pieces kept for orders nobody paid for in time. */
export async function expireOrders(): Promise<number> {
  let done = 0;
  for (const row of await all(
    "SELECT * FROM {shop_orders} o WHERE status IN ('new', 'held') AND expires_at IS NOT NULL AND expires_at <= ? AND NOT EXISTS (SELECT 1 FROM {shop_payments} p WHERE p.order_id = o.id AND p.status = 'paid') ORDER BY id LIMIT 200",
    now(),
  ))
    if (await moveOrder(hydrate(row), 'cancelled', null, 'late')) done++;
  return done;
}
export const recentOrders = (visitor: string, minutes: number): Promise<number> =>
  count(
    'SELECT COUNT(*) FROM {shop_orders} WHERE visitor = ? AND created_at >= ?',
    visitor,
    new Date(Date.now() - minutes * 6e4).toISOString(),
  );

/** Tax rate of the delivery; a shop that is exempt from VAT adds none. */
export const shippingRate = (): string => (option<Record<string, any>>('plugin_shop', {}).seller_exempt ? 'zw' : '23');
export const taxLines = (order: Order, lines: OrderLine[]): Line[] => [
  ...lines.map(({ total, rate }) => ({ total, rate })),
  ...(order.shipping_total ? [{ total: order.shipping_total, rate: order.data.shippingRate ?? shippingRate() }] : []),
];
/** What is left to pay with money. */
export const dueOf = (order: Pick<Order, 'total' | 'voucher_total'>): number => Number(order.total) - Number(order.voucher_total ?? 0);
const partsText = (parts: string | null): string =>
  json<{ name: string; quantity: number }[]>(parts, [])
    .map((part) => `<br><small>${part.quantity} × ${escapeHtml(part.name)}</small>`)
    .join('');
/** The order as a table, for messages, the page of the customer and the panel. */
export function orderTable(order: Order, lines: OrderLine[], language: string, admin = false): string {
  const say = (text: string, values?: Record<string, string>): string => escapeHtml(t(text, values, language));
  const sum = (cents: number): string => escapeHtml(money(cents, order.currency, language));
  const cell = 'style="padding:8px 0;border-bottom:1px solid #d9dde5;text-align:left;vertical-align:top"';
  const right = 'style="padding:8px 0 8px 12px;border-bottom:1px solid #d9dde5;text-align:right;white-space:nowrap"';
  const row = (label: string, value: string, bold = false): string =>
    `<tr><th scope="row" colspan="2" ${cell}>${label}</th><td ${right}>${bold ? `<strong>${value}</strong>` : value}</td></tr>`;
  return `<table class="shop-table" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><thead><tr><th scope="col" ${cell}>${say('Produkt')}</th><th scope="col" ${right}>${say('Liczba')}</th><th scope="col" ${right}>${say('Razem')}</th></tr></thead><tbody>${lines.map((line) => `<tr><td ${cell}>${escapeHtml(line.name)}${line.sku ? `<br><small>${escapeHtml(line.sku)}</small>` : ''}${answersHtml(answersOf(line.custom), admin)}${partsText(line.parts)}</td><td ${right}>${line.quantity} × ${sum(line.price)}</td><td ${right}>${sum(line.total + line.discount)}</td></tr>`).join('')}${order.discount_total ? row(`${say('Rabat')}<br><small>${escapeHtml([...(order.data.promos ?? []), order.code].filter((name, index, all) => name && all.indexOf(name) === index).join(', '))}</small>`, `-${sum(order.discount_total)}`) : ''}${row(`${say('Dostawa i płatność')}<br><small>${escapeHtml([order.data.shippingName, order.data.paymentName].filter(Boolean).join(', '))}</small>`, sum(order.shipping_total))}${order.voucher_total ? row(say('Karta podarunkowa'), `-${sum(order.voucher_total)}`) : ''}${row(say('Do zapłaty'), sum(dueOf(order)), true)}${taxes(
    taxLines(order, lines),
  )
    .filter((part) => part.tax)
    .map((part) => row(`<small>${say('w tym VAT {rate}', { rate: rateLabel(part.rate) })}</small>`, `<small>${sum(part.tax)}</small>`))
    .join('')}</tbody></table>`;
}
export const orderUrl = (path: string, token: string): string => siteUrl(`${path}${path.includes('?') ? '&' : '?'}order=${token}`);
/** Tells the customer and the shop. The customer gets the terms agreed to as well, as the law wants. */
export async function announceOrder(order: Order, link: string, documents: string): Promise<void> {
  const lines = await linesOf(order.id);
  const code = order.data.language || mainLanguage();
  const say = (text: string, values?: Record<string, string>, language = code): string => t(text, values, language);
  const site = option('site_title');
  await sendMail({
    to: order.email,
    subject: say('Zamówienie {number}: {site}', { number: order.number, site }),
    html: `<p>${escapeHtml(say('Dziękujemy za zamówienie {number}.', { number: order.number }))}</p>${orderTable(order, lines, code)}${order.data.paymentText ? `<p><strong>${escapeHtml(say('Dane do płatności'))}</strong><br>${escapeHtml(order.data.paymentText).replace(/\n/g, '<br>')}<br>${escapeHtml(say('Tytuł: {number}', { number: order.number }))}</p>` : ''}<p><a href="${escapeHtml(link)}">${escapeHtml(say('Zobacz zamówienie'))}</a></p>${documents}`,
  }).catch((error) => console.error('[shop]', error.message));
  const to = option<Record<string, any>>('plugin_shop', {}).notify || option('admin_email');
  if (to)
    await sendMail({
      to,
      replyTo: order.email,
      subject: say(
        'Nowe zamówienie {number}, {total}',
        { number: order.number, total: money(order.total, order.currency, mainLanguage()) },
        mainLanguage(),
      ),
      html: `${orderTable(order, lines, mainLanguage())}<p><a href="${siteUrl(`/admin/x/shop/orders?id=${order.id}`)}">${escapeHtml(say('Otwórz w panelu', {}, mainLanguage()))}</a></p>`,
    }).catch((error) => console.error('[shop]', error.message));
}
const NEWS: Partial<Record<OrderStatus | 'later', string>> = labels({
  later: 'Przyjęliśmy zamówienie i już je przygotowujemy.',
  paid: 'Mamy Twoją płatność. Przygotowujemy zamówienie.',
  sent: 'Zamówienie jest w drodze.',
  cancelled: 'Zamówienie zostało anulowane.',
  refunded: 'Zwróciliśmy pieniądze za zamówienie.',
});
/** Numbers or addresses of parcels, divided by spaces. */
export const trackingHtml = (tracking: string): string =>
  /https?:\/\//.test(tracking)
    ? tracking
        .split(/\s+/)
        .map((part) =>
          /^https?:\/\//.test(part) ? `<a href="${escapeHtml(part)}" rel="noopener">${escapeHtml(part)}</a>` : escapeHtml(part),
        )
        .join('<br>')
    : escapeHtml(tracking);
export async function announceStatus(order: Order): Promise<void> {
  if (order.data.market || order.data.giving) return;
  const code = order.data.language || mainLanguage();
  // An order paid after the delivery goes on as well, but nobody may read that its money has come.
  const later = order.status === 'paid' && !order.paid_at && dueOf(order) > 0;
  const own = later ? '' : String(option<Record<string, any>>('plugin_shop', {})[`text_${order.status}`] ?? '').trim();
  // About packing and finishing people hear only when the shop has something to say.
  if (!own && !(order.status in NEWS)) return;
  // Names of states come in the language of the place, which here is the one of the customer and not of the panel.
  await withLanguage(code, true, async () =>
    sendMail({
      to: order.email,
      subject: t('Zamówienie {number}: {status}', { number: order.number, status: ORDER_STATUS[order.status] }, code),
      html: `<p>${escapeHtml(own ? t(own, {}, code) : NEWS[later ? 'later' : order.status]!).replace(/\n/g, '<br>')}</p>${order.status === 'sent' && order.data.tracking ? `<p>${escapeHtml(t('Śledzenie przesyłki:', {}, code))} ${trackingHtml(order.data.tracking)}</p>` : ''}`,
    }),
  ).catch((error) => console.error('[shop]', error.message));
}
export const setTracking = async (order: Order, tracking: string): Promise<void> => {
  await run(
    'UPDATE {shop_orders} SET data = ?, updated_at = ? WHERE id = ?',
    JSON.stringify({ ...order.data, tracking: tracking.trim().slice(0, 1500) }),
    now(),
    order.id,
  );
};
/** Marks of orders made by other plugins for something that is never sent. */
export const ELSEWHERE = ['booking', 'access', 'giving', 'meal', 'highlight'] as const;
/**
 * What an order asks of the shop after the money has come: a parcel or an own collection, something a
 * person has to do, or nothing at all. An order from a marketplace always leaves as a parcel.
 */
export async function workOf(order: Pick<Order, 'id' | 'shipping' | 'data'>): Promise<'parcel' | 'person' | 'nothing'> {
  if (order.shipping || order.data.market) return 'parcel';
  if (ELSEWHERE.some((name) => order.data[name])) return 'nothing';
  let work: 'person' | 'nothing' = 'nothing';
  for (const line of await linesOf(order.id)) {
    if (!line.post_id) continue;
    const fields = await meta(line.post_id);
    if (needsShipping(fields)) return 'parcel';
    if (fields.shop_kind === 'service') work = 'person';
  }
  return work;
}
/** Closes a paid order that leaves nothing to do, so that what waits for the end of an order, such as its invoice, comes as well. */
export async function finishEmpty(order: Order): Promise<void> {
  if (order.status !== 'paid' || !order.paid_at || (await workOf(order)) !== 'nothing') return;
  const fresh = await findOrder(order.id);
  if (fresh?.status === 'paid') await moveOrder(fresh, 'done', null);
}
/** Whether a sale has left so few pieces that finished pages would say something untrue. */
export const runsLow = async (orderId: number): Promise<boolean> =>
  (await count(
    'SELECT COUNT(*) FROM {shop_items} WHERE stock IS NOT NULL AND (stock <= 3 OR stock <= low_stock) AND id IN (SELECT item_id FROM {shop_moves} WHERE order_id = ?)',
    orderId,
  )) > 0;
export const newKey = (): string => randomBytes(24).toString('base64url');
export const shipped = (lines: FullLine[]): boolean => lines.some((line) => needsShipping(line.fields));
