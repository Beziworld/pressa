import { all, get, insert, now, run } from '@/core/db';
import { doAction } from '@/core/hooks';
import { sendMail } from '@/core/mail';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { decrypt, encrypt, option, setOption } from '@/core/options';
import { mainLanguage, t, withLanguage } from '@/core/i18n';
import { findPost, meta } from '@/core/posts';
import { findItem, offerOf, priceOf, settingsOf } from '../shop/catalog';
import type { FullLine } from '../shop/cart';
import { itemsByCode, queue, type Link } from '../shop/links';
import { addNote, findOrder, moveOrder, placeOrder, type Address, type Order, type OrderData } from '../shop/orders';
import { linesUnder, rateUnder, taxingOf } from '../shop/taxes';
import { shippingRate } from '../shop/orders';

export type MarketName = 'allegro' | 'amazon';
export const MARKET: Record<MarketName, string> = { allegro: 'Allegro', amazon: 'Amazon' };
/** An order as a marketplace gives it. Amounts are gross, in the smallest unit. */
export interface Sold {
  id: string;
  login?: string;
  email: string;
  phone: string;
  address: Address;
  delivery?: Address;
  company: string;
  nip: string;
  note: string;
  point?: OrderData['point'];
  currency: string;
  shipping: number;
  shippingName: string;
  paymentName: string;
  cod: boolean;
  lines: { offer: string; sku: string; name: string; quantity: number; total: number; rate?: string }[];
}
/** Keys that change while the plugin works stay out of its settings and are stored encrypted. */
export const readKeys = <T>(name: MarketName): Partial<T> => {
  try {
    return JSON.parse(decrypt(option<string>(`shop_markets_${name}`, '')) || '{}');
  } catch {
    return {};
  }
};
export const saveKeys = (name: MarketName, keys: object): Promise<void> => setOption(`shop_markets_${name}`, encrypt(JSON.stringify(keys)));

async function thing(id: number): Promise<Omit<FullLine, 'quantity' | 'total' | 'problem'> | null> {
  const offer = await offerOf(id);
  if (offer) return offer;
  // What is hidden in the shop may still be on sale elsewhere.
  const item = await findItem(id);
  const post = item && (await findPost(item.post_id));
  return item && post ? { item, post, fields: await meta(post.id), price: priceOf(item) } : null;
}
/** Takes an order over, with the pieces it needs, exactly once. */
export async function takeOrder(market: MarketName, sold: Sold): Promise<Order> {
  const codes = await itemsByCode(sold.lines.map((line) => line.sku));
  const lines: FullLine[] = [];
  const loose: NonNullable<Parameters<typeof placeOrder>[0]['sold']>['loose'] = [];
  const settings = settingsOf();
  const taxing = await taxingOf(settings, (sold.delivery ?? sold.address).country, '');
  const offers: string[] = [];
  for (const line of sold.lines) {
    const link = line.offer ? await get<Link>('SELECT * FROM {shop_links} WHERE make_key = ?', `${market}:offer:${line.offer}`) : undefined;
    const known = await thing(link?.ref ?? codes.get(line.sku.trim().toLowerCase())?.id ?? 0);
    if (link) offers.push(link.make_key);
    if (known) {
      const price = Math.round(line.total / line.quantity);
      lines.push({
        ...known,
        price: { now: price, regular: price, onSale: false },
        quantity: line.quantity,
        total: line.total,
        problem: '',
      });
    } else
      loose.push({
        name: line.name,
        sku: line.sku,
        quantity: line.quantity,
        total: line.total,
        rate: rateUnder(taxing, line.rate ?? shippingRate(), settings),
      });
  }
  const { order, fresh } = await placeOrder({
    key: `${market}:${sold.id}`,
    email: sold.email,
    userId: null,
    visitor: '',
    lines: linesUnder(taxing, lines, settings),
    currency: sold.currency,
    sold: { paid: !sold.cod, loose },
    shipping: {
      id: market,
      name: sold.shippingName,
      price: sold.shipping,
      rate: shippingRate(),
      about: '',
      cod: sold.cod,
      pickup: false,
      carrier: sold.point?.carrier ?? '',
      point: false,
      places: '',
      days: { from: 0, to: 0 },
    },
    payment: { id: sold.cod ? 'cod' : market, name: sold.paymentName, about: '', text: '', fee: 0, later: true, hold: 0 },
    data: {
      address: sold.address,
      ...(sold.delivery ? { delivery: sold.delivery } : {}),
      phone: sold.phone,
      company: sold.company,
      nip: sold.nip,
      note: sold.note.slice(0, 2000),
      language: mainLanguage(),
      shippingName: sold.shippingName,
      paymentName: sold.paymentName,
      paymentText: '',
      extra: [],
      consents: [],
      ...(sold.point ? { point: sold.point } : {}),
      ...(taxing.kind === 'home' ? {} : { taxing, shippingRate: rateUnder(taxing, shippingRate(), settings) }),
      market: { name: MARKET[market], id: sold.id, ...(sold.login ? { login: sold.login } : {}) },
    },
  });
  // The marketplace has lowered its own number, so it is told ours again.
  if (fresh) for (const key of offers) await run('UPDATE {shop_links} SET known = NULL WHERE make_key = ?', key);
  return order;
}
/** Withdraws an order the customer has cancelled there, unless it is on its way. */
export async function dropOrder(market: MarketName, id: string): Promise<void> {
  const link = await get<Link>('SELECT * FROM {shop_links} WHERE make_key = ?', `${market}:in:${id}`);
  const order = link?.ref ? await findOrder(link.ref) : null;
  if (!order || ['cancelled', 'refunded'].includes(order.status)) return;
  if (['held', 'new', 'paid', 'packing'].includes(order.status)) await moveOrder(order, 'cancelled', null, MARKET[market]);
  else await addNote(order.id, `${MARKET[market]}: kupujący anulował zamówienie już wysłane.`, null);
}
/** Orders that have left and which the marketplace does not know about yet. */
export async function queueSent(market: MarketName): Promise<void> {
  for (const { ref, outside_id: outside } of await all<Link>(
    "SELECT l.ref, l.outside_id FROM {shop_links} l JOIN {shop_orders} o ON o.id = l.ref WHERE l.target = ? AND l.kind = 'in' AND l.status = 'done' AND o.status IN ('sent', 'done') AND NOT EXISTS (SELECT 1 FROM {shop_links} s WHERE s.target = l.target AND s.kind = 'sent' AND s.ref = l.ref) LIMIT 200",
    market,
  ))
    await queue(market, 'sent', Number(ref), { outside_id: outside });
}
export interface Offer {
  id: string;
  code: string;
  name?: string;
  stock: number | null;
}
export interface OfferRow {
  id: number;
  market: MarketName;
  offer: string;
  name: string;
  code: string;
  /** The thing chosen by a person. It wins over the code. */ item_id: number | null;
}
const offerKey = (market: MarketName, id: string): string => `${market}:offer:${id}`;
/** Ties offers with things of the shop: those a person has chosen, the rest by their codes. */
export async function tieOffers(market: MarketName, offers: Offer[]): Promise<number> {
  const items = await itemsByCode(offers.map((one) => one.code));
  const kept = new Map(
    (await all<OfferRow>('SELECT * FROM {x_shop_markets_offers} WHERE market = ?', market)).map((row) => [row.offer, row]),
  );
  let fresh = 0;
  for (const { id, code, stock, name = '' } of offers) {
    const row = kept.get(id);
    kept.delete(id);
    const said = { name: name.slice(0, 480), code: code.slice(0, 480) };
    if (!row) await insert('x_shop_markets_offers', { market, offer: id, ...said, item_id: null });
    else if (row.name !== said.name || row.code !== said.code)
      await run('UPDATE {x_shop_markets_offers} SET name = ?, code = ? WHERE id = ?', said.name, said.code, row.id);
    const chosen = row?.item_id && (await findItem(Number(row.item_id))) ? Number(row.item_id) : 0;
    const item = chosen || items.get(code.trim().toLowerCase())?.id;
    const key = offerKey(market, id);
    const link = await get<Link>('SELECT * FROM {shop_links} WHERE make_key = ?', key);
    if (!link) {
      if (item) {
        await queue(market, 'offer', item, { outside_id: id, make_key: key, status: 'done', known: stock });
        fresh++;
      }
      continue;
    }
    // The number there is read again now and then, so a change made there by hand does not last.
    if (!item) await run('DELETE FROM {shop_links} WHERE id = ?', link.id);
    else await run('UPDATE {shop_links} SET ref = ?, known = ? WHERE id = ?', item, stock, link.id);
  }
  // Offers that are gone; what a person has chosen stays, because an offer may come back.
  for (const row of kept.values()) if (!row.item_id) await run('DELETE FROM {x_shop_markets_offers} WHERE id = ?', row.id);
  return fresh;
}
/** Ties one offer with a thing chosen by a person, or gives it back to its code when `item` is 0. */
export async function tieByHand(id: number, item: number): Promise<void> {
  const row = await get<OfferRow>('SELECT * FROM {x_shop_markets_offers} WHERE id = ?', id);
  if (!row) throw new Error('Nie ma takiej oferty.');
  if (item && !(await findItem(item))) throw new Error('Wybierz produkt z listy.');
  await run('UPDATE {x_shop_markets_offers} SET item_id = ? WHERE id = ?', item || null, id);
  const key = offerKey(row.market, row.offer);
  const ref = item || (await itemsByCode([row.code])).get(row.code.trim().toLowerCase())?.id;
  if (!ref) await run('DELETE FROM {shop_links} WHERE make_key = ?', key);
  else if (await get('SELECT 1 AS found FROM {shop_links} WHERE make_key = ?', key))
    await run("UPDATE {shop_links} SET ref = ?, known = NULL, note = '', tries = 0, next_at = ? WHERE make_key = ?", ref, now(), key);
  else await queue(row.market, 'offer', ref, { outside_id: row.offer, make_key: key, status: 'done' });
}
/** Tells the owner that a marketplace has ended the connection, because nothing is sold from one stock any more. */
export async function tellLost(market: MarketName): Promise<void> {
  const url = siteUrl('/admin/x/shop-markets/markets');
  const name = MARKET[market];
  const [title, text] = await withLanguage(mainLanguage(), true, () => [
    t('{name}: połączenie przerwane', { name }),
    t('{name} zakończyło połączenie ze sklepem. Zamówienia i stany nie są przekazywane, dopóki nie połączysz konta jeszcze raz.', { name }),
  ]);
  await doAction('site:alarm', { source: 'shop-markets', title, text, url });
  const to = settingsOf().notify || option('admin_email');
  if (to)
    await withLanguage(mainLanguage(), true, () =>
      sendMail({
        to,
        subject: title,
        html: `<p>${escapeHtml(text)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(t('Połącz konto'))}</a></p>`,
      }),
    ).catch((error) => console.error('[shop]', error.message));
}
export const numbersOf = async (order: Order): Promise<{ carrier: string; number: string }[]> => {
  const parcels = await all<{ carrier: string; tracking: string }>(
    "SELECT carrier, tracking FROM {shop_parcels} WHERE order_id = ? AND tracking <> '' AND status <> 'cancelled' ORDER BY id",
    order.id,
  );
  if (parcels.length) return parcels.map((one) => ({ carrier: one.carrier, number: one.tracking }));
  return (order.data.tracking ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((number) => ({ carrier: '', number: /^https?:/.test(number) ? (/([A-Z0-9]{8,40})\/?$/i.exec(number)?.[1] ?? '') : number }))
    .filter((one) => one.number);
};
