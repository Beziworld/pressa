import { randomBytes } from 'node:crypto';
import { all, count, get, insert, json, now, run } from '@/core/db';
import { doAction } from '@/core/hooks';
import { labels, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { carrierOf, splitStreet, type ParcelState, type Party, type Size } from './carriers';
import { Refused } from './gateways';
import { addNote, dueOf, findOrder, linesOf, moveOrder, NEXT, type Order } from './orders';
import { UNION } from './taxes';

type Settings = Record<string, any>;
const settingsOf = (): Settings => option<Settings>('plugin_shop', {});
export type ParcelStatus = 'new' | 'unsure' | ParcelState;
export const PARCEL_STATUS: Record<ParcelStatus, string> = labels({
  new: 'Nadawana',
  unsure: 'Sprawdź u przewoźnika',
  ready: 'Gotowa do nadania',
  moving: 'W drodze',
  waiting: 'Czeka na odbiór',
  delivered: 'Doręczona',
  returned: 'Wraca do sklepu',
  cancelled: 'Anulowana',
});
export interface ParcelData {
  weight: number;
  size: Size;
  sides: [number, number, number];
  point: string;
  cod: number;
  insurance: number;
  /** Pieces of each line inside. */ lines: { line: number; name: string; quantity: number }[];
  /** Sent to another country. */ abroad?: boolean;
  said?: string;
  link?: string;
}
export interface Parcel {
  id: number;
  order_id: number;
  carrier: string;
  status: ParcelStatus;
  outside_id: string;
  tracking: string;
  pickup: string;
  data: ParcelData;
  checked_at: string | null;
  created_at: string;
}
const hydrate = ({ label: _label, ...row }: any): Parcel => ({ ...row, data: json(row.data, {}) });
export const findParcel = async (id: number): Promise<Parcel | null> => {
  const row = await get('SELECT * FROM {shop_parcels} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
export const parcelsOf = async (orderId: number): Promise<Parcel[]> =>
  (await all('SELECT * FROM {shop_parcels} WHERE order_id = ? ORDER BY id', orderId)).map(hydrate);
/** Where to follow a parcel; one entered by hand may carry its own address. */
export const linkOf = (parcel: Parcel): string =>
  (parcel.data.link || (parcel.tracking ? carrierOf(parcel.carrier)?.link(parcel.tracking) : '')) ?? '';

export function senderOf(settings: Settings): Party {
  const text = (name: string): string => String(settings[name] ?? '').trim();
  const [, postcode = '', city = ''] = /^(\d{2}-?\d{3})\s+(.+)$/.exec(text('sender_city') || text('seller_city')) ?? [];
  return {
    name: text('sender_name') || text('seller_name'),
    company: text('seller_name'),
    ...splitStreet(text('sender_street') || text('seller_street')),
    postcode,
    city,
    country: 'PL',
    phone: text('sender_phone'),
    email: text('sender_email') || option('admin_email'),
  };
}
export const canSend = (settings: Settings): boolean => {
  const sender = senderOf(settings);
  return !!(sender.name && sender.street && sender.house && sender.postcode && sender.city && sender.phone && sender.email);
};
export const receiverOf = (order: Order): Party => {
  const place = order.data.delivery ?? order.data.address;
  return {
    name: place.name,
    company: order.data.delivery ? '' : order.data.company,
    ...splitStreet(place.street),
    postcode: place.postcode,
    city: place.city,
    country: place.country,
    phone: order.data.phone,
    email: order.email,
  };
};
/** Pieces of an order that are not in any parcel yet. */
export async function unpacked(order: Order): Promise<{ line: number; name: string; quantity: number; left: number; weight: number }[]> {
  const inside = new Map<number, number>();
  for (const parcel of await parcelsOf(order.id))
    if (parcel.status !== 'cancelled')
      for (const one of parcel.data.lines) inside.set(one.line, (inside.get(one.line) ?? 0) + one.quantity);
  const weights = new Map(
    (
      await all<{ id: number; weight: number }>(
        'SELECT l.id, i.weight FROM {shop_lines} l LEFT JOIN {shop_items} i ON i.id = l.item_id WHERE l.order_id = ?',
        order.id,
      )
    ).map((row) => [Number(row.id), Number(row.weight) || 0]),
  );
  return (await linesOf(order.id)).map((line) => ({
    line: Number(line.id),
    name: line.name,
    quantity: Number(line.quantity),
    left: Math.max(0, Number(line.quantity) - (inside.get(Number(line.id)) ?? 0)),
    weight: weights.get(Number(line.id)) ?? 0,
  }));
}
/** What is still to be collected from the receiver; only one parcel of an order asks for money. */
export async function codOf(order: Order): Promise<number> {
  return order.payment === 'cod' && !order.paid_at && !(await parcelsOf(order.id)).some((one) => one.data.cod && one.status !== 'cancelled')
    ? dueOf(order)
    : 0;
}

export interface Packing {
  carrier: string;
  key: string;
  weight: number;
  size: Size;
  sides: [number, number, number];
  point: string;
  insured: boolean;
  insurance: number;
  pieces: Map<number, number>;
  /** For a parcel sent without a connection to the carrier. */ tracking?: string;
  link?: string;
}
/** Orders a parcel from the carrier. The same form sent twice gives one parcel. */
export async function pack(order: Order, input: Packing, userId: number | null): Promise<Parcel> {
  const known = await get('SELECT * FROM {shop_parcels} WHERE make_key = ?', input.key);
  if (known) return hydrate(known);
  if (['new', 'cancelled', 'refunded'].includes(order.status)) throw new Error('Tego zamówienia nie można teraz wysłać.');
  const settings = settingsOf();
  const carrier = carrierOf(input.carrier);
  const own = input.carrier === 'own';
  if (!own && !carrier?.ready(settings)) throw new Error('Ten przewoźnik nie jest połączony. Uzupełnij jego dane w ustawieniach.');
  if (!own && !canSend(settings)) throw new Error('Uzupełnij dane nadawcy w ustawieniach dostawy.');
  if (carrier && !input.point && !carrier.kinds.includes('door')) throw new Error('Podaj kod punktu odbioru.');
  if (!own && !(input.weight > 0)) throw new Error('Podaj wagę paczki.');
  const receiver = receiverOf(order);
  const abroad = receiver.country !== 'PL';
  if (abroad && carrier) {
    if (!carrier.abroad) throw new Error('Tym połączeniem wyślesz tylko w Polsce. Nadaj paczkę u przewoźnika i wpisz jej numer ręcznie.');
    if (!UNION.includes(receiver.country))
      throw new Error('Paczka poza Unię wymaga danych celnych. Nadaj ją na stronie przewoźnika i wpisz jej numer ręcznie.');
  }
  const lines = (await unpacked(order)).flatMap(({ line, name, left }) => {
    const quantity = Math.min(left, Math.max(0, Math.trunc(input.pieces.get(line) ?? 0)));
    return quantity ? [{ line, name, quantity }] : [];
  });
  if (!lines.length) throw new Error('Wybierz, co wkładasz do paczki.');
  if (own && !input.tracking?.trim() && !input.link?.trim()) throw new Error('Wpisz numer przesyłki albo link do śledzenia.');
  const cod = own ? 0 : await codOf(order);
  if (cod && abroad) throw new Error('Za granicę nie wyślesz paczki za pobraniem. Poproś klienta o płatność z góry.');
  const data: ParcelData = {
    weight: Math.round(input.weight),
    size: input.size,
    sides: [...input.sides].map((side) => Math.max(1, Math.round(side) || 1)).sort((a, b) => b - a) as [number, number, number],
    point: input.point.trim().toUpperCase(),
    cod,
    insurance: input.insured ? input.insurance : 0,
    lines,
    ...(abroad ? { abroad } : {}),
    ...(input.link?.trim() && /^https?:\/\//.test(input.link.trim()) ? { link: input.link.trim().slice(0, 300) } : {}),
  };
  let id: number;
  try {
    id = await insert('shop_parcels', {
      order_id: order.id,
      carrier: input.carrier,
      make_key: input.key,
      status: own ? 'moving' : 'new',
      outside_id: '',
      tracking: own ? (input.tracking ?? '').trim().slice(0, 60) : '',
      pickup: '',
      data: JSON.stringify(data),
      label: null,
      checked_at: null,
      user_id: userId,
      created_at: now(),
    });
  } catch (error) {
    const other = await get('SELECT * FROM {shop_parcels} WHERE make_key = ?', input.key);
    if (other) return hydrate(other);
    throw error;
  }
  if (carrier) {
    try {
      const made = await carrier.create(settings, {
        sender: senderOf(settings),
        receiver,
        point: data.point,
        weight: data.weight,
        size: data.size,
        sides: data.sides,
        cod,
        insurance: data.insurance,
        reference: `Zamówienie ${order.number}`,
        account: (/(\d[\d\s]{24,40}\d)/.exec(String(settings.cod_account ?? settings.account ?? ''))?.[1] ?? '').replace(/\s/g, ''),
      });
      await run(
        "UPDATE {shop_parcels} SET status = 'ready', outside_id = ?, tracking = ?, label = ? WHERE id = ?",
        made.outside,
        made.tracking,
        made.label?.toString('base64') ?? null,
        id,
      );
    } catch (error) {
      // A clear refusal leaves nothing behind. Silence may mean that the parcel is there, so it stays to be checked by a person.
      if (error instanceof Refused) await run('DELETE FROM {shop_parcels} WHERE id = ?', id);
      else
        await run(
          "UPDATE {shop_parcels} SET status = 'unsure', data = ? WHERE id = ?",
          JSON.stringify({ ...data, said: (error as Error).message }),
          id,
        );
      throw error;
    }
  }
  const parcel = (await findParcel(id))!;
  await insert('shop_events', { order_id: order.id, kind: 'parcel', text: `${id}:${parcel.tracking}`, user_id: userId, created_at: now() });
  await doAction('shop:parcel', parcel, order);
  return parcel;
}
/** Marks what a person has found out about a parcel the carrier did not answer about, or gives up one that was not handed over. */
export async function dropParcel(parcel: Parcel): Promise<void> {
  if (!['unsure', 'ready', 'new', 'moving'].includes(parcel.status) || (parcel.carrier !== 'own' && parcel.status === 'moving'))
    throw new Error('Tej przesyłki nie można już anulować.');
  await run("UPDATE {shop_parcels} SET status = 'cancelled' WHERE id = ? AND status = ?", parcel.id, parcel.status);
}
export async function labelOf(parcel: Parcel): Promise<Buffer> {
  const kept = (await get<{ label: string | null }>('SELECT label FROM {shop_parcels} WHERE id = ?', parcel.id))?.label;
  if (kept) return Buffer.from(kept, 'base64');
  const carrier = carrierOf(parcel.carrier);
  if (!carrier?.label || !parcel.outside_id) throw new Error('Ta przesyłka nie ma etykiety.');
  const label = await carrier.label(settingsOf(), {
    outside: parcel.outside_id,
    tracking: parcel.tracking,
    abroad: parcel.data.abroad,
  });
  await run('UPDATE {shop_parcels} SET label = ? WHERE id = ?', label.toString('base64'), parcel.id);
  return label;
}

/** Tells the customer that the parcel waits for them; about the rest of the way they hear from the carrier. */
async function changed(parcel: Parcel, status: ParcelStatus): Promise<void> {
  const order = await findOrder(parcel.order_id);
  if (!order) return;
  await doAction('shop:parcel', { ...parcel, status }, order);
  if (status === 'delivered' && order.status === 'sent' && NEXT.sent.includes('done')) {
    const rest = (await parcelsOf(order.id)).filter((one) => one.status !== 'cancelled');
    if (rest.every((one) => one.status === 'delivered') && (await unpacked(order)).every((line) => !line.left))
      await moveOrder(order, 'done', null);
  }
  if (status === 'returned') {
    await addNote(order.id, t('Przesyłka {number} wraca do sklepu.', { number: parcel.tracking }, mainLanguage()), null);
    const to = settingsOf().notify || option('admin_email');
    if (to)
      await withLanguage(mainLanguage(), true, () =>
        sendMail({
          to,
          subject: t('Przesyłka wraca: zamówienie {number}', { number: order.number }),
          html: `<p>${escapeHtml(t('Przesyłka {number} wraca do sklepu.', { number: parcel.tracking }))}</p><p><a href="${siteUrl(`/admin/x/shop/orders?id=${order.id}`)}">${escapeHtml(order.number)}</a></p>`,
        }),
      ).catch((error) => console.error('[shop]', error.message));
  }
}
/** Asks carriers where parcels are, the longest unasked first. */
export async function followParcels(orderId = 0): Promise<number> {
  const settings = settingsOf();
  // A restart in the middle of asking the carrier leaves a parcel nobody knows about for sure.
  await run(
    "UPDATE {shop_parcels} SET status = 'unsure' WHERE status = 'new' AND created_at < ?",
    new Date(Date.now() - 5 * 6e4).toISOString(),
  );
  const recent = new Date(Date.now() - 45 * 6e4).toISOString();
  const rows = (
    await all(
      `SELECT * FROM {shop_parcels} WHERE status IN ('ready', 'moving', 'waiting') AND carrier != 'own' AND created_at > ?${orderId ? ' AND order_id = ?' : ' AND (checked_at IS NULL OR checked_at < ?)'} ORDER BY checked_at LIMIT 60`,
      new Date(Date.now() - 45 * 864e5).toISOString(),
      orderId || recent,
    )
  ).map(hydrate);
  let moved = 0;
  for (const parcel of rows) {
    const carrier = carrierOf(parcel.carrier);
    if (!carrier?.hear || !carrier.ready(settings)) continue;
    try {
      const heard = await carrier.hear(settings, { outside: parcel.outside_id, tracking: parcel.tracking });
      const status = heard.state ?? parcel.status;
      const { changes } = await run(
        'UPDATE {shop_parcels} SET status = ?, tracking = ?, data = ?, checked_at = ? WHERE id = ? AND status = ?',
        status,
        heard.tracking || parcel.tracking,
        JSON.stringify({ ...parcel.data, said: heard.text.slice(0, 300) }),
        now(),
        parcel.id,
        parcel.status,
      );
      if (changes && status !== parcel.status) {
        moved++;
        await changed(parcel, status);
      }
    } catch (error) {
      console.error('[shop]', (error as Error).message);
      await run('UPDATE {shop_parcels} SET checked_at = ? WHERE id = ?', now(), parcel.id);
    }
  }
  return moved;
}
/** Orders a courier for everything of one carrier that waits to be handed over. */
export async function callCourier(carrierId: string, day: string, from: string, to: string): Promise<{ number: string; parcels: number }> {
  const settings = settingsOf();
  const carrier = carrierOf(carrierId);
  if (!carrier?.collect || !carrier.ready(settings)) throw new Error('Tego przewoźnika zamów na jego stronie.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to) || from >= to)
    throw new Error('Podaj dzień i godziny odbioru.');
  const mark = `?${randomBytes(9).toString('hex')}`;
  // Marked first, so two people pressing at once do not order two couriers for the same parcels.
  await run("UPDATE {shop_parcels} SET pickup = ? WHERE carrier = ? AND status = 'ready' AND pickup = ''", mark, carrierId);
  const parcels = (await all('SELECT * FROM {shop_parcels} WHERE pickup = ? AND carrier = ?', mark, carrierId)).map(hydrate);
  if (!parcels.length) throw new Error('Nie ma przesyłek, które czekają na kuriera.');
  try {
    const number = await carrier.collect(settings, {
      day,
      from,
      to,
      sender: senderOf(settings),
      parcels: parcels.map((one) => ({
        outside: one.outside_id,
        tracking: one.tracking,
        weight: one.data.weight,
        abroad: one.data.abroad,
      })),
    });
    await run('UPDATE {shop_parcels} SET pickup = ? WHERE pickup = ?', number.slice(0, 60), mark);
    return { number, parcels: parcels.length };
  } catch (error) {
    await run("UPDATE {shop_parcels} SET pickup = '' WHERE pickup = ?", mark);
    throw error;
  }
}
/** Labels hold addresses, so they go once nobody needs them. */
export const pruneLabels = async (): Promise<number> =>
  (
    await run(
      'UPDATE {shop_parcels} SET label = NULL WHERE label IS NOT NULL AND created_at < ?',
      new Date(Date.now() - 60 * 864e5).toISOString(),
    )
  ).changes;
export const toHand = (carrier: string): Promise<number> =>
  count("SELECT COUNT(*) FROM {shop_parcels} WHERE carrier = ? AND status = 'ready' AND pickup = ''", carrier);
