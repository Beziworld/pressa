import { BIGGEST_ID, all, count, get, insert, now, run, transaction } from '@/core/db';
import { csvLine } from '@/core/csv';
import { mainLanguage, t } from '@/core/i18n';
import { option } from '@/core/options';
import { touchContent } from '@/core/page-cache';
import { formatDate } from '@/core/posts';
import { escapeHtml } from '@/core/util';
import { sendMail } from '@/core/mail';
import { fullLines, type FullLine } from './cart';
import { offerOf, type Item } from './catalog';
import { clientOf, priceNow, type Client } from './firms';
import { loadedTiers, priceFor, tiersIn } from './tiers';
import { returnPieces } from './lots';
import { isNip, money, toCents } from './money';
import {
  addNote,
  boxOf,
  ELSEWHERE,
  findOrder,
  linesOf,
  dueOf,
  moveOrder,
  nameOf,
  orderTable,
  ORDER_STATUS,
  paymentsFor,
  placeOrder,
  shipped,
  shippingRate,
  shippingsFor,
  takeMore,
  type Address,
  type Loose,
  type Order,
  type OrderData,
  type OrderLine,
  type Payment,
  type Shipping,
} from './orders';
import { codOf, unpacked } from './parcels';
import { findPoint } from './points';
import { amountUnder, linesUnder, rateUnder, taxingOf } from './taxes';

const settingsOf = (): Record<string, any> => option('plugin_shop', {});
const like = (text: string): string => `%${text.replace(/[%_!]/g, '!$&')}%`;
const isDay = (value: string): boolean => /^\d{4}-\d\d-\d\d$/.test(value);

/** Orders that fit the filters of the list. The same filters serve the export, so the file holds what the screen shows. */
export function ordersWhere(params: URLSearchParams): { where: string; values: (string | number)[] } {
  const parts: string[] = [];
  const values: (string | number)[] = [];
  const add = (sql: string, ...more: (string | number)[]): void => {
    parts.push(sql);
    values.push(...more);
  };
  const status = params.get('status') ?? '';
  if (Object.hasOwn(ORDER_STATUS, status)) add('status = ?', status);
  if (isDay(params.get('from') ?? '')) add('created_at >= ?', startOf(params.get('from')!));
  if (isDay(params.get('to') ?? '')) add('created_at < ?', startOf(params.get('to')!, 1));
  const search = (params.get('q') ?? '').trim().slice(0, 100);
  if (search) {
    const found = like(search);
    const inside = (key: string, text: string): string => `%"${key}":"${like(text)}`;
    const digits = search.replace(/[\s-]/g, '');
    // The name, the company and the numbers lie in the data of the order, each under a key of its own.
    const tests: [string, string][] = [
      ["number LIKE ? ESCAPE '!'", found],
      ["email LIKE ? ESCAPE '!'", found],
      ["data LIKE ? ESCAPE '!'", inside('name', JSON.stringify(search).slice(1, -1))],
      ["data LIKE ? ESCAPE '!'", inside('company', JSON.stringify(search).slice(1, -1))],
      ["data LIKE ? ESCAPE '!'", inside('tracking', search)],
      ["EXISTS (SELECT 1 FROM {shop_parcels} p WHERE p.order_id = {shop_orders}.id AND p.tracking LIKE ? ESCAPE '!')", like(digits)],
      ...(/^[A-Z]{0,2}\d{4,}$/i.test(digits)
        ? ([
            ["data LIKE ? ESCAPE '!'", inside('nip', digits)],
            ["data LIKE ? ESCAPE '!'", inside('phone', digits)],
          ] as [string, string][])
        : []),
    ];
    add(`(${tests.map(([sql]) => sql).join(' OR ')})`, ...tests.map(([, value]) => value));
  }
  return { where: parts.join(' AND ') || '1 = 1', values };
}
/** The moment a day begins at the place of the site. */
function startOf(day: string, later = 0): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + later);
  const wall = new Date(at.toLocaleString('sv-SE', { timeZone: option('timezone') }).replace(' ', 'T') + 'Z');
  return new Date(at.getTime() - (wall.getTime() - at.getTime())).toISOString();
}

const typed = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
/** Orders as a sheet: a row for each order, or for each thing sold. */
export async function ordersSheet(params: URLSearchParams): Promise<string> {
  const { where, values } = ordersWhere(params);
  const byLine = params.get('rows') === 'lines';
  const head = [
    t('Numer'),
    t('Data'),
    t('Stan'),
    t('E-mail'),
    t('Imię i nazwisko'),
    t('Telefon'),
    t('Ulica'),
    t('Kod pocztowy'),
    t('Miasto'),
    t('Kraj'),
    t('Firma'),
    'NIP',
    t('Dostawa'),
    t('Punkt'),
    t('Śledzenie'),
    t('Płatność'),
    t('Zapłacono'),
    ...(byLine
      ? [t('Produkt'), 'SKU', t('Liczba'), t('Cena'), 'VAT', t('Razem')]
      : [t('Produkty'), t('Koszt dostawy'), t('Rabat'), t('Karta podarunkowa'), t('Razem')]),
    t('Waluta'),
    t('Uwagi'),
  ];
  let sheet = `\uFEFF${csvLine(head)}`;
  for (let last = BIGGEST_ID; ;) {
    const rows = await all<{ id: number }>(
      `SELECT id FROM {shop_orders} WHERE ${where} AND id < ? ORDER BY id DESC LIMIT 200`,
      ...values,
      last,
    );
    if (!rows.length) return sheet;
    for (const { id } of rows) {
      const order = (await findOrder(id))!;
      const { data } = order;
      const place = data.delivery ?? data.address;
      const lines = await linesOf(id);
      const parcels = await all<{ tracking: string }>(
        "SELECT tracking FROM {shop_parcels} WHERE order_id = ? AND status != 'cancelled' AND tracking != '' ORDER BY id",
        id,
      );
      const time = (value: string | null): string => (value ? formatDate(value, { dateStyle: 'short', timeStyle: 'short' }) : '');
      const start = [
        order.number,
        time(order.created_at),
        ORDER_STATUS[order.status],
        order.email,
        place.name,
        data.phone,
        place.street,
        place.postcode,
        place.city,
        place.country,
        data.company,
        data.nip,
        data.shippingName,
        data.point?.code ?? '',
        parcels.map((one) => one.tracking).join(' ') || (data.tracking ?? ''),
        data.paymentName,
        time(order.paid_at),
      ];
      const end = [order.currency, data.note];
      sheet += byLine
        ? lines
            .map((line) =>
              csvLine([
                ...start,
                line.name,
                line.sku,
                String(line.quantity),
                typed(line.price),
                String(line.rate),
                typed(line.total),
                ...end,
              ]),
            )
            .join('')
        : csvLine([
            ...start,
            lines.map((line) => `${line.quantity} x ${line.name}`).join(', '),
            typed(order.shipping_total),
            typed(order.discount_total),
            typed(Number(order.voucher_total ?? 0)),
            typed(order.total),
            ...end,
          ]);
    }
    last = Number(rows.at(-1)!.id);
  }
}

/** Things to choose from while a person types. The number at the end says exactly which one is meant. */
export async function findGoods(search: string): Promise<{ label: string; price: number; stock: number | null }[]> {
  const text = search.trim();
  if (text.length < 2) return [];
  const found = like(text);
  return (
    await all<Item & { title: string }>(
      "SELECT i.*, p.title FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE i.active = 1 AND p.status = 'publish' AND (p.title LIKE ? ESCAPE '!' OR i.name LIKE ? ESCAPE '!' OR i.sku LIKE ? ESCAPE '!' OR i.ean LIKE ? ESCAPE '!') ORDER BY p.title, i.position LIMIT 30",
      found,
      found,
      found,
      found,
    )
  ).map((item) => ({
    label: `${[item.title, item.name].filter(Boolean).join(', ')}${item.sku ? ` (${item.sku})` : ''} #${item.id}`,
    price: priceNow(item, null).now,
    stock: item.stock,
  }));
}
/** The thing meant by a text from the list, a code or a full name. */
export async function itemFrom(text: string): Promise<number> {
  const clean = text.trim();
  const id = /#(\d+)$/.exec(clean)?.[1];
  if (id) return Number(id);
  const rows = await all<{ id: number }>(
    "SELECT i.id FROM {shop_items} i JOIN {posts} p ON p.id = i.post_id WHERE i.active = 1 AND p.status = 'publish' AND (LOWER(i.sku) = ? OR i.ean = ? OR (LOWER(p.title) = ? AND i.name = '')) LIMIT 2",
    clean.toLowerCase(),
    clean,
    clean.toLowerCase(),
  );
  if (rows.length !== 1) throw new Error(t('Nie wiadomo, o który produkt chodzi: {name}. Wybierz go z listy.', { name: clean }));
  return Number(rows[0].id);
}

export interface HandLine {
  text: string;
  quantity: number;
  /** Price of one piece; null means the usual one. */ price: number | null;
}
export interface HandLoose {
  name: string;
  quantity: number;
  price: number;
  rate: string;
}
const RATES = ['23', '8', '5', '0', 'zw', 'np'];
/** Rows of a form named `item_0`, `amount_0`, `price_0` and `own_0`, `own_amount_0`, `own_price_0`, `own_rate_0`. */
export function readRows(form: FormData): { lines: HandLine[]; loose: HandLoose[] } {
  const read = (name: string): string => String(form.get(name) ?? '').trim();
  const rows = (prefix: string): string[] =>
    [...form.keys()].filter((name) => new RegExp(`^${prefix}_\\d+$`).test(name)).map((name) => name.slice(prefix.length + 1));
  const pieces = (name: string): number => {
    const value = read(name) || '1';
    if (!/^[1-9]\d{0,3}$/.test(value)) throw new Error('Podaj liczbę sztuk.');
    return Number(value);
  };
  const price = (name: string): number | null => {
    if (!read(name)) return null;
    const cents = toCents(read(name));
    if (cents === null) throw new Error('Podaj poprawną cenę.');
    return cents;
  };
  return {
    lines: rows('item')
      .filter((row) => read(`item_${row}`))
      .slice(0, 100)
      .map((row) => ({ text: read(`item_${row}`), quantity: pieces(`amount_${row}`), price: price(`price_${row}`) })),
    loose: rows('own')
      .filter((row) => read(`own_${row}`))
      .slice(0, 50)
      .map((row) => {
        const cost = price(`own_price_${row}`);
        if (cost === null) throw new Error('Podaj cenę pozycji spoza sklepu.');
        const rate = read(`own_rate_${row}`);
        return {
          name: read(`own_${row}`).slice(0, 200),
          quantity: pieces(`own_amount_${row}`),
          price: cost,
          rate: RATES.includes(rate) ? rate : '23',
        };
      }),
  };
}
async function goodsOf(lines: HandLine[], client: Client | null): Promise<FullLine[]> {
  const ready: FullLine[] = [];
  for (const line of lines) {
    const item = await itemFrom(line.text);
    const offer = await offerOf(item);
    if (!offer) throw new Error(t('Tego produktu nie ma w sprzedaży: {name}.', { name: line.text }));
    const tiers = [...tiersIn(offer.item, offer.fields), ...((await loadedTiers([item], client)).get(item) ?? [])];
    const price = line.price ?? priceFor(priceNow(offer.item, client), tiers, line.quantity).now;
    const { lines: found } = await fullLines({ lines: [{ item, quantity: line.quantity }] }, new Map([[item, price]]));
    ready.push(...found);
  }
  return ready;
}
const looseOf = (rows: HandLoose[]): Loose[] =>
  rows.map((row) => ({ name: row.name, sku: '', quantity: row.quantity, total: row.price * row.quantity, rate: row.rate }));

/** Every way of delivery to a country, whatever the weight, for a person who knows what they do. */
export const waysTo = (country: string): Shipping[] =>
  shippingsFor(
    (Array.isArray(settingsOf().shipping) ? settingsOf().shipping : []).map((way: any) => ({ ...way, weights: '', sizes: '' })),
    { total: 0, weight: 0 },
    country,
    toCents,
  );
/** Paid at the counter, by a terminal or in another way the shop does not see. */
export const byHand = (): Payment => ({ id: 'hand', name: t('Zapłacone na miejscu'), about: '', text: '', fee: 0, later: false, hold: 0 });
export const handPayments = async (shipping: Shipping | null): Promise<Payment[]> => [
  byHand(),
  ...(await paymentsFor(settingsOf(), shipping, toCents)).filter((way) => way.id !== 'credit' && !way.range),
];

export interface HandOrder {
  key: string;
  email: string;
  phone: string;
  address: Address;
  company: string;
  nip: string;
  note: string;
  shipping: string;
  /** Price of the delivery; null means the one from the list. */ shippingPrice: number | null;
  point: string;
  payment: string;
  lines: HandLine[];
  loose: HandLoose[];
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function readAddress(form: FormData, prefix = ''): Address {
  const read = (name: string, most = 200): string =>
    String(form.get(prefix + name) ?? '')
      .trim()
      .slice(0, most);
  return {
    name: read('name'),
    street: read('street'),
    postcode: read('postcode', 20),
    city: read('city'),
    country: read('country', 2).toUpperCase() || 'PL',
  };
}
/** An order taken by phone, by a message or at the counter. It goes the same way as one from the shop. */
export async function makeByHand(input: HandOrder, userId: number): Promise<{ order: Order; token: string; fresh: boolean }> {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error('Podaj poprawny adres e-mail.');
  if (!input.address.name) throw new Error('Podaj imię i nazwisko klienta.');
  if (input.nip && input.address.country === 'PL' && !isNip(input.nip)) throw new Error('Podaj poprawny NIP.');
  if (!input.lines.length && !input.loose.length) throw new Error('Dodaj przynajmniej jeden produkt.');
  const customer = await get<{ id: number }>('SELECT id FROM {users} WHERE LOWER(email) = ?', email);
  const client = await clientOf(customer ? Number(customer.id) : null);
  const settings = settingsOf();
  const lines = await goodsOf(input.lines, client);
  const { country } = input.address;
  const goods = shipped(lines);
  let shipping: Shipping | null = null;
  if (input.shipping) {
    const way = waysTo(country).find((one) => one.id === input.shipping);
    if (!way) throw new Error('Ta dostawa nie obejmuje tego kraju.');
    const usual = shippingsFor(
      settings.shipping ?? [],
      {
        total: lines.reduce((sum, line) => sum + line.total, 0),
        weight: lines.reduce((sum, line) => sum + line.item.weight * line.quantity, 0),
        sides: boxOf(lines),
      },
      country,
      toCents,
    ).find((one) => one.id === way.id);
    if (!usual && input.shippingPrice === null) throw new Error('Cennik tej dostawy nie obejmuje takiej paczki. Wpisz koszt dostawy.');
    shipping = { ...way, price: input.shippingPrice ?? usual!.price };
  }
  if (goods && !shipping) throw new Error('Wybierz sposób dostawy.');
  if (shipping && !shipping.pickup && !(input.address.street && input.address.postcode && input.address.city))
    throw new Error('Uzupełnij adres dostawy.');
  let point: OrderData['point'];
  if (shipping?.point) {
    const code = input.point.trim();
    const found = code
      ? await findPoint(shipping.carrier, code, shipping.places).catch(() => ({
          carrier: shipping.carrier,
          code: code.toUpperCase(),
          name: code.toUpperCase(),
          address: '',
        }))
      : null;
    if (!found) throw new Error('Podaj poprawny kod punktu odbioru.');
    point = { carrier: found.carrier, code: found.code, name: found.name, address: found.address };
  }
  const payment = (await handPayments(shipping)).find((way) => way.id === input.payment);
  if (!payment) throw new Error('Wybierz sposób płatności, który pasuje do dostawy.');
  const taxing = await taxingOf(settings, country, input.nip);
  const way = shipping && { ...shipping, price: amountUnder(taxing, shipping.price, shippingRate()) };
  const made = await placeOrder({
    key: input.key,
    email,
    userId: customer ? Number(customer.id) : null,
    visitor: '',
    lines: linesUnder(taxing, lines, settings),
    loose: looseOf(input.loose),
    shipping: way,
    // The customer hears about the order later than in the shop, so the pieces wait for the money longer.
    payment: { ...payment, hold: payment.hold ? Math.max(payment.hold, (Number(settings.transfer_days) || 7) * 1440) : 0 },
    currency: 'PLN',
    firmId: client?.firm.id ?? null,
    data: {
      address: input.address,
      ...(point ? { point } : {}),
      ...(taxing.kind === 'home' ? {} : { taxing, shippingRate: rateUnder(taxing, shippingRate(), settings) }),
      phone: input.phone,
      company: input.company,
      nip: input.nip.replace(/[\s-]/g, ''),
      note: input.note,
      language: mainLanguage(),
      shippingName: shipping?.name ?? '',
      paymentName: payment.name,
      paymentText: payment.text,
      extra: [],
      consents: [],
    },
  });
  if (made.fresh) await addNote(made.order.id, t('Zamówienie wpisane ręcznie.', {}, mainLanguage()), userId);
  // Also after a break between the two steps, because the same form comes back with the same key.
  if (payment.id === 'hand' && made.order.status === 'new') {
    await moveOrder(made.order, 'paid', userId);
    made.order = (await findOrder(made.order.id))!;
  }
  return made;
}

/** Why the contents of an order may not be changed; empty when they may. */
export async function lockedBy(order: Order): Promise<string> {
  if (!['held', 'new', 'paid', 'packing'].includes(order.status)) return t('To zamówienie jest już zamknięte albo wysłane.');
  if (order.data.market) return t('Zawartość zamówienia z serwisu sprzedażowego zmienisz tylko w tym serwisie.');
  if (ELSEWHERE.some((name) => order.data[name]))
    return t('To zamówienie opłaca rezerwację, dostęp albo wpłatę i nie ma własnej zawartości.');
  if (
    await count(
      "SELECT COUNT(*) FROM {shop_payments} WHERE order_id = ? AND status = 'started' AND created_at > ?",
      order.id,
      new Date(Date.now() - 36e5).toISOString(),
    )
  )
    return t('Klient może właśnie płacić za to zamówienie. Spróbuj za godzinę albo zapytaj operatora o płatność.');
  if (order.payment === 'cod' && !order.paid_at && (await codOf(order)) === 0 && dueOf(order) > 0)
    return t('Paczka za pobraniem jest już nadana na starą kwotę. Najpierw ją anuluj.');
  return '';
}
export interface Correction {
  /** Moment of the last change the person saw. */ seen: string;
  email: string;
  phone: string;
  address: Address;
  delivery?: Address;
  company: string;
  nip: string;
  /** Pieces and prices of the lines that are there. */ lines: Map<number, { quantity: number; price: number }>;
  add: HandLine[];
  loose: HandLoose[];
  shipping: number | null;
}
/**
 * Corrects an order: who gets it, what is in it and what the delivery costs. Pieces go back to the
 * shelf or leave it, the total follows, and what was paid stays written down next to it.
 */
export async function correctOrder(order: Order, input: Correction, userId: number): Promise<Order> {
  if (['cancelled', 'refunded'].includes(order.status)) throw new Error('Tego zamówienia nie można już poprawić.');
  if (!EMAIL.test(input.email)) throw new Error('Podaj poprawny adres e-mail.');
  if (!input.address.name) throw new Error('Podaj imię i nazwisko klienta.');
  if (input.nip && input.address.country === 'PL' && !isNip(input.nip)) throw new Error('Podaj poprawny NIP.');
  const before = await linesOf(order.id);
  const wishes = before.map((line) => ({
    line,
    wish: input.lines.get(Number(line.id)) ?? { quantity: Number(line.quantity), price: Number(line.price) },
  }));
  const changed = wishes.filter(({ line, wish }) => wish.quantity !== Number(line.quantity) || wish.price !== Number(line.price));
  const shipping = input.shipping ?? Number(order.shipping_total);
  const contents = changed.length || input.add.length || input.loose.length || shipping !== Number(order.shipping_total);
  if (contents) {
    const why = await lockedBy(order);
    if (why) throw new Error(why);
  }
  for (const { wish } of changed)
    if (!Number.isInteger(wish.quantity) || wish.quantity < 0 || wish.quantity > 9999 || wish.price < 0)
      throw new Error('Podaj liczbę sztuk.');
  const inParcels = new Map((await unpacked(order)).map((one) => [one.line, one.quantity - one.left]));
  for (const { line, wish } of changed)
    if (wish.quantity < (inParcels.get(Number(line.id)) ?? 0))
      throw new Error(t('Te sztuki są już w nadanej paczce: {name}.', { name: line.name }));
  const settings = settingsOf();
  const taxing = order.data.taxing ?? { kind: 'home' as const, country: 'PL' };
  const fresh = linesUnder(taxing, await goodsOf(input.add, await clientOf(order.user_id)), settings);
  if (contents && !wishes.some(({ wish }) => wish.quantity) && !fresh.length && !input.loose.length)
    throw new Error('Zamówienie bez produktów? Anuluj je zamiast poprawiać.');

  // One number for each thing on the shelf, so a line that grows may take what another one gives back.
  const net = new Map<number, { quantity: number; name: string }>();
  const need = (item: number, quantity: number, name: string): void =>
    void net.set(item, { quantity: (net.get(item)?.quantity ?? 0) + quantity, name });
  const counted = new Set(
    (await all<{ item_id: number }>('SELECT DISTINCT item_id FROM {shop_moves} WHERE order_id = ?', order.id)).map((row) =>
      Number(row.item_id),
    ),
  );
  const partsOf = (line: OrderLine): { item: number; quantity: number }[] =>
    line.parts ? JSON.parse(line.parts) : line.item_id ? [{ item: Number(line.item_id), quantity: 1 }] : [];
  for (const { line, wish } of changed)
    for (const part of partsOf(line))
      if (counted.has(Number(part.item))) need(Number(part.item), part.quantity * (wish.quantity - Number(line.quantity)), line.name);
  for (const line of fresh) {
    if (line.parts)
      line.parts.forEach((part, index) => line.shelves![index] !== null && need(part.item, part.quantity * line.quantity, part.name));
    else if (line.item.stock !== null) need(Number(line.item.id), line.quantity, nameOf(line));
  }

  const at = now();
  const said: string[] = [];
  const sum = (cents: number): string => money(cents, order.currency, mainLanguage());
  await transaction(async () => {
    if (
      !(
        await run(
          'UPDATE {shop_orders} SET updated_at = ? WHERE id = ? AND updated_at = ? AND status = ?',
          at,
          order.id,
          input.seen,
          order.status,
        )
      ).changes
    )
      throw new Error('Ktoś zmienił to zamówienie przed chwilą. Otwórz je jeszcze raz.');
    if (contents) {
      const back = new Map([...net].filter(([, { quantity }]) => quantity < 0).map(([item, { quantity }]) => [item, -quantity]));
      if (back.size) await returnPieces(order.id, 'back', userId, at, back);
      await takeMore(order.id, net, userId, at);
      for (const { line, wish } of changed) {
        const was = Number(line.quantity);
        if (!wish.quantity) await run('DELETE FROM {shop_lines} WHERE id = ?', line.id);
        else {
          const discount = Math.min(wish.price * wish.quantity, Math.round((Number(line.discount) * wish.quantity) / was));
          await run(
            'UPDATE {shop_lines} SET quantity = ?, price = ?, discount = ?, total = ?, picked = CASE WHEN picked > ? THEN ? ELSE picked END WHERE id = ?',
            wish.quantity,
            wish.price,
            discount,
            wish.price * wish.quantity - discount,
            wish.quantity,
            wish.quantity,
            line.id,
          );
        }
        said.push(
          `${line.name}: ${was} × ${sum(line.price)} → ${wish.quantity ? `${wish.quantity} × ${sum(wish.price)}` : t('usunięto', {}, mainLanguage())}`,
        );
      }
      for (const line of fresh) {
        await insert('shop_lines', {
          order_id: order.id,
          item_id: line.item.id,
          post_id: line.post.id,
          name: nameOf(line).slice(0, 480),
          sku: line.item.sku,
          quantity: line.quantity,
          price: line.price.now,
          discount: 0,
          total: line.total,
          rate: line.item.rate,
          cost: line.item.cost ?? null,
          counted: Number(!line.parts && line.item.stock !== null),
          parts: line.parts ? JSON.stringify(line.parts) : null,
          custom: null,
        });
        said.push(`+ ${line.quantity} × ${nameOf(line)}`);
      }
      for (const line of looseOf(input.loose)) {
        await insert('shop_lines', {
          order_id: order.id,
          item_id: null,
          post_id: null,
          name: line.name,
          sku: '',
          quantity: line.quantity,
          price: Math.round(line.total / line.quantity),
          discount: 0,
          total: line.total,
          rate: rateUnder(taxing, line.rate, settings),
          counted: 0,
        });
        said.push(`+ ${line.quantity} × ${line.name}`);
      }
      const lines = await linesOf(order.id);
      const items = lines.reduce((all_, line) => all_ + Number(line.total), 0);
      const total = items + shipping;
      const card = Math.min(Number(order.voucher_total ?? 0), total);
      const rest = Number(order.voucher_total ?? 0) - card;
      if (rest && order.voucher_id) {
        await run('UPDATE {shop_vouchers} SET balance = balance + ? WHERE id = ?', rest, order.voucher_id);
        await insert('shop_voucher_moves', { voucher_id: order.voucher_id, order_id: order.id, change_by: rest, created_at: at });
      }
      await run(
        'UPDATE {shop_orders} SET items_total = ?, discount_total = ?, shipping_total = ?, total = ?, voucher_total = ? WHERE id = ?',
        items,
        lines.reduce((all_, line) => all_ + Number(line.discount), 0),
        shipping,
        total,
        card,
        order.id,
      );
      if (shipping !== Number(order.shipping_total))
        said.push(`${t('Dostawa', {}, mainLanguage())}: ${sum(order.shipping_total)} → ${sum(shipping)}`);
      if (total !== Number(order.total)) said.push(`${t('Razem', {}, mainLanguage())}: ${sum(order.total)} → ${sum(total)}`);
    }
    const settled = contents && order.paid_at && order.data.settled === undefined ? await keptOf(order) : undefined;
    const data: OrderData = {
      ...order.data,
      address: input.address,
      delivery: input.delivery,
      phone: input.phone,
      company: input.company,
      nip: input.nip.replace(/[\s-]/g, ''),
      ...(settled === undefined ? {} : { settled }),
    };
    const contact = JSON.stringify([
      order.email,
      order.data.address,
      order.data.delivery,
      order.data.phone,
      order.data.company,
      order.data.nip,
    ]);
    if (contact !== JSON.stringify([input.email, data.address, data.delivery, data.phone, data.company, data.nip]))
      said.push(t('Zmienione dane klienta.', {}, mainLanguage()));
    await run('UPDATE {shop_orders} SET email = ?, data = ? WHERE id = ?', input.email, JSON.stringify(data), order.id);
    if (said.length) await addNote(order.id, `${t('Zamówienie poprawione.', {}, mainLanguage())}\n${said.join('\n')}`, userId);
  });
  if (net.size) await touchContent();
  return (await findOrder(order.id))!;
}
/** What is left of the payments online. A refund the operator has not answered yet does not count. */
async function onlineOf(orderId: number): Promise<{ kept: number; back: number }> {
  const row = await get<{ paid: number; back: number }>(
    "SELECT COALESCE(SUM(amount), 0) AS paid, COALESCE(SUM(refunded), 0) AS back FROM {shop_payments} WHERE order_id = ? AND status = 'paid'",
    orderId,
  );
  const open = await get<{ sum: number }>(
    "SELECT COALESCE(SUM(r.amount), 0) AS sum FROM {shop_refunds} r JOIN {shop_payments} p ON p.id = r.payment_id WHERE p.order_id = ? AND r.status = 'waiting' AND r.note <> ''",
    orderId,
  );
  const back = Number(row?.back ?? 0) - Number(open?.sum ?? 0);
  return { kept: Number(row?.paid ?? 0) - back, back };
}
/** What the shop holds for a paid order whose content is about to change: all that was due, less the refunds since then. */
async function keptOf(order: Order): Promise<number> {
  const { kept, back } = await onlineOf(order.id);
  if (order.data.squared !== undefined) return dueOf(order) + kept - order.data.squared;
  return back ? kept : dueOf(order);
}
/** What the customer still owes after a correction, or, below zero, what should go back to them. */
export const differenceOf = (order: Order): number => (order.data.settled === undefined ? 0 : dueOf(order) - order.data.settled);
/** Notes that the difference was settled outside of the shop, or lowers what was paid by a refund. */
export async function settleDifference(order: Order, refunded = 0): Promise<void> {
  if (order.data.settled === undefined) return;
  const left = order.data.settled - refunded;
  const open = refunded && left !== dueOf(order);
  await run(
    'UPDATE {shop_orders} SET data = ?, updated_at = ? WHERE id = ?',
    JSON.stringify({
      ...order.data,
      settled: open ? left : undefined,
      squared: open ? order.data.squared : (await onlineOf(order.id)).kept,
    }),
    now(),
    order.id,
  );
}
/** Sends the customer the order as it looks after the correction. */
export async function announceCorrection(order: Order): Promise<void> {
  const code = order.data.language || mainLanguage();
  const say = (text: string, values?: Record<string, string>): string => t(text, values, code);
  await sendMail({
    to: order.email,
    subject: say('Zmiana w zamówieniu {number}', { number: order.number }),
    html: `<p>${escapeHtml(say('Zmieniliśmy Twoje zamówienie {number}. Teraz wygląda tak:', { number: order.number }))}</p>${orderTable(order, await linesOf(order.id), code)}`,
  });
}
