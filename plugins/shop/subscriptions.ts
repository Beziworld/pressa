import { all, get, insert, json, now, run } from '@/core/db';
import { labels, language, mainLanguage, t, withLanguage } from '@/core/i18n';
import { sendMail } from '@/core/mail';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { formatDate, meta } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { offerOf, today } from './catalog';
import type { FullLine } from './cart';
import { EVERY, rhythmsOf, type Answer, type Every } from './custom';
import { gatewayOf, type Card } from './gateways';
import { money, toCents } from './money';
import {
  addNote,
  dueOf,
  findOrder,
  nameOf,
  orderUrl,
  paymentsFor,
  placeOrder,
  shippingRate,
  SoldOut,
  type Order,
  type OrderData,
  type Payment,
  type Shipping,
} from './orders';
import { chargeAgain } from './payments';
import { findPoint } from './points';
import { amountUnder, linesUnder, rateUnder, taxingOf } from './taxes';

export type SubStatus = 'waiting' | 'active' | 'paused' | 'ended';
export const SUB_STATUS: Record<SubStatus, string> = labels({
  waiting: 'Czeka na pierwszą płatność',
  active: 'Działa',
  paused: 'Wstrzymana',
  ended: 'Zakończona',
});
interface SubLine {
  item: number;
  name: string;
  quantity: number;
  /** Agreed price of a piece, with answers and the discount. */ price: number;
  custom?: Answer[];
}
export interface SubData {
  lines: SubLine[];
  shipping: Shipping | null;
  payment: string;
  /** Card given for the next deliveries, and the page of the operator where a new one is being given. */ card?: Card;
  asking?: { outside: string; since: string };
  order: Pick<
    OrderData,
    'address' | 'delivery' | 'phone' | 'company' | 'nip' | 'language' | 'point' | 'shippingName' | 'paymentName' | 'paymentText'
  >;
}
export interface Subscription {
  id: number;
  make_key: string;
  user_id: number | null;
  email: string;
  status: SubStatus;
  every: Every;
  next_on: string;
  told_on: string;
  order_id: number;
  last_order_id: number;
  tries: number;
  data: SubData;
  created_at: string;
  updated_at: string;
}
type Settings = Record<string, any>;
const settingsOf = (): Settings => option<Settings>('plugin_shop', {});
const hydrate = (row: any): Subscription => ({ ...row, data: json(row.data, {}) });
export const findSubscription = async (id: number): Promise<Subscription | null> => {
  const row = await get('SELECT * FROM {shop_subscriptions} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
/** Days before a delivery when the customer hears about it. */
const NOTICE = 3;
/** Unpaid deliveries in a row after which the subscription stops by itself. */
const UNPAID = 2;
const DAY = 864e5;

/** The same day of a later month, or its last one when the month is shorter. `anchor` keeps the 31st from sliding to the 28th for good. */
export function nextDay(from: string, every: Every, anchor = Number(from.slice(8))): string {
  const count = Number(every.slice(1));
  if (every.startsWith('w')) return new Date(Date.parse(`${from}T12:00:00Z`) + count * 7 * DAY).toISOString().slice(0, 10);
  const [year, month] = from.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + (every.startsWith('y') ? count * 12 : count), 1, 12));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return `${first.toISOString().slice(0, 8)}${String(Math.min(anchor, last)).padStart(2, '0')}`;
}
export const everyOf = (custom?: Answer[]): Every | null => {
  const code = custom?.find((one) => one.key === 'every')?.code;
  return code && code in EVERY ? (code as Every) : null;
};
export const amountOf = (data: SubData): number =>
  data.lines.reduce((sum, line) => sum + line.price * line.quantity, 0) + (data.shipping?.price ?? 0);
/** What the customer agrees to before the first order. */
export function promiseOf(lines: FullLine[], shipping: number | null): string[] {
  const sums = new Map<Every, number>();
  for (const line of lines) {
    const every = everyOf(line.custom);
    if (every) sums.set(every, (sums.get(every) ?? 0) + line.price.now * line.quantity);
  }
  return [...sums].map(([every, sum]) =>
    t(shipping === null ? '{every}: {amount} i dostawa' : '{every}: {amount} z dostawą', {
      every: t(EVERY[every]),
      amount: money(sum + (shipping ?? 0), 'PLN', language()),
    }),
  );
}

/** Writes down what the order should repeat. One subscription stands for one rhythm. Nothing happens before the first order is paid. */
export async function subscribe(order: Order, lines: FullLine[], shipping: Shipping | null): Promise<void> {
  const groups = new Map<Every, FullLine[]>();
  for (const line of lines) {
    const every = everyOf(line.custom);
    if (every) groups.set(every, [...(groups.get(every) ?? []), line]);
  }
  const { address, delivery, phone, company, nip, language: code, point, shippingName, paymentName, paymentText } = order.data;
  for (const [every, group] of groups) {
    const key = `${order.id}:${every}`;
    if (await get('SELECT 1 AS found FROM {shop_subscriptions} WHERE make_key = ?', key)) continue;
    const data: SubData = {
      lines: group.map((line) => ({
        item: line.item.id,
        name: nameOf(line),
        quantity: line.quantity,
        price: line.price.now,
        ...(line.custom?.length ? { custom: line.custom } : {}),
      })),
      shipping,
      payment: order.payment,
      order: { address, delivery, phone, company, nip, language: code, point, shippingName, paymentName, paymentText },
    };
    await insert('shop_subscriptions', {
      make_key: key,
      user_id: order.user_id,
      email: order.email,
      status: 'waiting',
      every,
      next_on: nextDay(today(), every),
      told_on: '',
      order_id: order.id,
      last_order_id: order.id,
      tries: 0,
      data: JSON.stringify(data),
      created_at: now(),
      updated_at: now(),
    });
  }
  // The money may have come before this was written.
  await followOrder((await findOrder(order.id))!);
}
/** Starts, goes on or stops with the state of an order that belongs to a subscription. */
export async function followOrder(order: Order): Promise<void> {
  const rows = (await all('SELECT * FROM {shop_subscriptions} WHERE last_order_id = ? AND status <> ?', order.id, 'ended')).map(hydrate);
  for (const one of rows) {
    if (['paid', 'packing', 'sent', 'done'].includes(order.status)) {
      await run(
        "UPDATE {shop_subscriptions} SET status = CASE WHEN status = 'waiting' THEN 'active' ELSE status END, tries = 0, updated_at = ? WHERE id = ?",
        now(),
        one.id,
      );
    } else if (['cancelled', 'refunded'].includes(order.status)) {
      if (one.order_id === order.id) {
        await run("UPDATE {shop_subscriptions} SET status = 'ended', updated_at = ? WHERE id = ?", now(), one.id);
        continue;
      }
      // Counted once for an order, however often its state is announced. The state comes first, because MariaDB counts what follows with values already changed.
      if (
        !(
          await run(
            "UPDATE {shop_subscriptions} SET status = CASE WHEN tries + 1 >= ? THEN 'paused' ELSE status END, tries = tries + 1, last_order_id = order_id, updated_at = ? WHERE id = ? AND last_order_id = ?",
            UNPAID,
            now(),
            one.id,
            order.id,
          )
        ).changes
      )
        continue;
      if ((await findSubscription(one.id))!.status === 'paused')
        await tell(
          one,
          'Dostawy cykliczne wstrzymane',
          'Dwie kolejne dostawy nie zostały opłacone, więc wstrzymaliśmy następne. Możesz je wznowić w każdej chwili.',
        );
    }
  }
}

export const linkMark = (id: number): string => `${id}.${sign(`subscription:${id}`)}`;
export const subscriptionOf = async (mark: string): Promise<Subscription | null> => {
  const [id, signature = ''] = mark.split('.');
  return signedEquals(`subscription:${id}`, signature) ? findSubscription(Number(id)) : null;
};
let pathOf: (code: string) => Promise<string> = async () => '/';
const placeOf = async (one: Subscription): Promise<string> =>
  siteUrl(`${await pathOf(one.data.order.language || mainLanguage())}?subscription=${linkMark(one.id)}`);
async function tell(one: Subscription, subject: string, text: string, values: Record<string, string> = {}, more = ''): Promise<void> {
  const link = await placeOf(one);
  await withLanguage(one.data.order.language || mainLanguage(), true, async () =>
    sendMail({
      to: one.email,
      subject: t(subject, values),
      html: `<p>${escapeHtml(t(text, values))}</p>${more}<p><a href="${escapeHtml(link)}">${escapeHtml(t('Zmień, wstrzymaj lub zakończ dostawy'))}</a></p>`,
    }),
  ).catch((error) => console.error('[shop]', error.message));
}
const dayText = (day: string): string =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(language(), { dateStyle: 'long', timeZone: 'UTC' });

/** Makes the orders of the day. `next_on` moves on together with the order, whose key holds the day, so a day never gives two orders. */
export async function renewSubscriptions(day = today()): Promise<number> {
  let made = 0;
  for (const row of await all(
    "SELECT * FROM {shop_subscriptions} WHERE status = 'active' AND next_on <= ? AND told_on < next_on ORDER BY id LIMIT 200",
    new Date(Date.parse(`${day}T12:00:00Z`) + NOTICE * DAY).toISOString().slice(0, 10),
  )) {
    const one = hydrate(row);
    if (
      !(await run('UPDATE {shop_subscriptions} SET told_on = next_on WHERE id = ? AND told_on < next_on', one.id)).changes ||
      one.next_on <= day
    )
      continue;
    const code = one.data.order.language || mainLanguage();
    await tell(
      one,
      'Wkrótce kolejna dostawa',
      'Dnia {date} złożymy kolejne zamówienie na {amount}. Jeśli czegoś nie potrzebujesz, zmień to wcześniej.',
      await withLanguage(code, true, async () => ({ date: dayText(one.next_on), amount: money(amountOf(one.data), 'PLN', code) })),
    );
  }
  for (const row of await all("SELECT * FROM {shop_subscriptions} WHERE status = 'active' AND next_on <= ? ORDER BY id LIMIT 500", day)) {
    try {
      if (await renewOne(hydrate(row), day)) made++;
    } catch (error) {
      console.error('[shop]', (error as Error).message);
    }
  }
  return made;
}
async function renewOne(found: Subscription, day: string): Promise<boolean> {
  const one = await takeCard(found);
  const { data } = one;
  const settings = settingsOf();
  const lines: FullLine[] = [];
  for (const { item, quantity, price, custom } of data.lines) {
    const offer = await offerOf(item);
    if (offer)
      lines.push({
        ...offer,
        price: { now: price, regular: price, onSale: false },
        quantity,
        total: price * quantity,
        problem: '',
        ...(custom ? { custom } : {}),
      });
  }
  if (!lines.length) {
    await run("UPDATE {shop_subscriptions} SET status = 'ended', updated_at = ? WHERE id = ?", now(), one.id);
    await tell(one, 'Dostawy cykliczne zakończone', 'Nie sprzedajemy już tego, co Ci wysyłaliśmy, więc kolejnych dostaw nie będzie.');
    return false;
  }
  const ways = await paymentsFor(settings, data.shipping, toCents);
  // A way of paying that is gone gives place to one the shop still has.
  const payment = ways.find((way) => way.id === data.payment) ?? ways.find((way) => way.start) ?? ways[0];
  if (!payment) throw new Error('Sklep nie ma jeszcze ustawionych płatności.');
  const taxing = await taxingOf(settings, (data.order.delivery ?? data.order.address).country, data.order.nip);
  const following = nextDay(one.next_on, one.every, anchorOf(one));
  let result: Awaited<ReturnType<typeof placeOrder>>;
  try {
    result = await placeOrder({
      key: `subscription:${one.id}:${one.next_on}`,
      email: one.email,
      userId: one.user_id,
      visitor: '',
      lines: linesUnder(taxing, lines, settings),
      shipping: data.shipping && { ...data.shipping, price: amountUnder(taxing, data.shipping.price, shippingRate()) },
      payment: longer(payment),
      currency: 'PLN',
      data: {
        ...data.order,
        note: '',
        paymentName: payment.name,
        paymentText: payment.text,
        extra: [],
        consents: [],
        subscription: one.id,
        ...(taxing.kind === 'home' ? {} : { taxing, shippingRate: rateUnder(taxing, shippingRate(), settings) }),
      },
    });
  } catch (error) {
    if (!(error instanceof SoldOut)) throw error;
    // Tried every day for a week, and then this one delivery is left out.
    const late = Math.round((Date.parse(day) - Date.parse(one.next_on)) / DAY);
    if (late >= 7) {
      await run(
        'UPDATE {shop_subscriptions} SET next_on = ?, updated_at = ? WHERE id = ? AND next_on = ?',
        following,
        now(),
        one.id,
        one.next_on,
      );
      await tell(one, 'Tę dostawę pomijamy', 'Zabrakło nam towaru. Następna dostawa ruszy {date}.', {
        date: await withLanguage(data.order.language || mainLanguage(), true, async () => dayText(following)),
      });
    }
    return false;
  }
  const { order, token } = result;
  // Whoever moves the day on finishes the work, also after a run that broke off.
  if (
    !(
      await run(
        'UPDATE {shop_subscriptions} SET next_on = ?, last_order_id = ?, updated_at = ? WHERE id = ? AND next_on = ?',
        following > day ? following : nextDay(day, one.every),
        order.id,
        now(),
        one.id,
        one.next_on,
      )
    ).changes
  )
    return false;
  await followOrder(order);
  if (order.status !== 'new') return true;
  if (await chargeAgain(order, one.order_id, order.payment === CARD ? data.card : undefined)) return true;
  const link = orderUrl(await pathOf(order.data.language || mainLanguage()), token);
  await tell(
    one,
    'Kolejna dostawa czeka na płatność: {number}',
    'Zamówienie {number} na {amount} jest gotowe. Wyślemy je, gdy zapłacisz.',
    { number: order.number, amount: money(dueOf(order), order.currency, order.data.language || mainLanguage()) },
    `<p><a href="${escapeHtml(link)}">${escapeHtml(t('Zapłać', {}, order.data.language || mainLanguage()))}</a></p>`,
  );
  return true;
}
/** Day of the month of the first order, in the time zone of the shop. */
const anchorOf = (one: Subscription): number => Number(today(new Date(one.created_at)).slice(8));
/** Nobody waits at the screen this time, so there is a week for paying. */
const longer = (payment: Payment): Payment =>
  payment.later || !payment.hold ? payment : { ...payment, hold: Math.max(payment.hold, 7 * 1440) };

/** The operator that can keep a card. */
const CARD = 'stripe';
const canCard = (settings: Settings): boolean => !!gatewayOf(CARD)?.card && gatewayOf(CARD)!.ready(settings);
const saveData = async (one: Subscription, data: SubData): Promise<Subscription> => {
  await run('UPDATE {shop_subscriptions} SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify(data), now(), one.id);
  return { ...one, data };
};
/** Asks the operator whether the customer has given the new card. Never fails, because deliveries go on without it. */
export async function takeCard(one: Subscription): Promise<Subscription> {
  const { asking, ...data } = one.data;
  if (!asking || !canCard(settingsOf())) return one;
  try {
    const said = await gatewayOf(CARD)!.card!.check(settingsOf(), asking.outside);
    if (said === 'waiting') return Date.parse(asking.since) < Date.now() - 2 * DAY ? await saveData(one, data) : one;
    if (said === 'failed') return await saveData(one, data);
    await addNote(
      one.order_id,
      t('Subskrypcja: {what}', { what: t('Klient podał nową kartę.', {}, mainLanguage()) }, mainLanguage()),
      null,
    );
    return await saveData(one, { ...data, card: said, payment: CARD });
  } catch (error) {
    console.error('[shop]', (error as Error).message);
    return one;
  }
}
/** Address of the page of the operator where the customer gives a card for the next deliveries. */
export async function askCard(one: Subscription): Promise<string> {
  if (one.status === 'ended' || !canCard(settingsOf())) throw new Error('Karty nie można teraz zmienić.');
  const { url, outside } = await gatewayOf(CARD)!.card!.start(settingsOf(), {
    reference: `card-${one.id}-${Date.now()}`,
    email: one.email,
    language: one.data.order.language || mainLanguage(),
    back: `${await placeOf(one)}&said=card`,
  });
  await saveData(one, { ...one.data, asking: { outside, since: now() } });
  return url;
}
/** Rhythms that every product of the subscription may have. */
async function rhythmsFor(one: Subscription): Promise<Every[]> {
  const sets: Every[][] = [];
  for (const { item } of one.data.lines) {
    const offer = await offerOf(item);
    if (offer) sets.push(rhythmsOf(await meta(offer.post.id)));
  }
  return (Object.keys(EVERY) as Every[]).filter(
    (code) => code === one.every || (sets.length > 0 && sets.every((set) => set.includes(code))),
  );
}
export async function changeRhythm(one: Subscription, every: string): Promise<string> {
  if (one.status === 'ended') throw new Error('Te dostawy są już zakończone.');
  if (one.status === 'waiting') throw new Error('Najpierw opłać pierwsze zamówienie.');
  if (!(await rhythmsFor(one)).includes(every as Every)) throw new Error('Tych produktów nie wysyłamy w takim rytmie.');
  if (every === one.every) return 'Bez zmian.';
  const last = await findOrder(one.last_order_id);
  // Counted from the last delivery, but never so soon that the customer would not hear about it before.
  const counted = nextDay(today(new Date(last?.created_at ?? one.created_at)), every as Every, anchorOf(one));
  const soonest = today(new Date(Date.now() + (NOTICE + 1) * DAY));
  const lines = one.data.lines.map((line) => ({
    ...line,
    ...(line.custom
      ? {
          custom: line.custom.map((answer) =>
            answer.key === 'every' ? { ...answer, value: t(EVERY[every as Every], {}, one.data.order.language), code: every } : answer,
          ),
        }
      : {}),
  }));
  await run(
    "UPDATE {shop_subscriptions} SET every = ?, next_on = ?, told_on = '', data = ?, updated_at = ? WHERE id = ?",
    every,
    counted > soonest ? counted : soonest,
    JSON.stringify({ ...one.data, lines }),
    now(),
    one.id,
  );
  return 'Częstotliwość zmieniona.';
}
export interface Move {
  name: string;
  street: string;
  postcode: string;
  city: string;
  phone: string;
  point?: string;
}
/** Sends the next deliveries elsewhere. The country stays, because the price of the delivery and the taxes hang on it. */
export async function changeAddress(one: Subscription, input: Move): Promise<string> {
  if (one.status === 'ended') throw new Error('Te dostawy są już zakończone.');
  const { order, shipping } = one.data;
  const read = (value: string, most = 200): string => value.replace(/\s+/g, ' ').trim().slice(0, most);
  const old = order.delivery ?? order.address;
  const place = { ...old, name: read(input.name), street: read(input.street), postcode: read(input.postcode, 20), city: read(input.city) };
  const phone = read(input.phone, 40);
  if (!place.name || !place.street || !place.postcode || !place.city || (shipping && phone.replace(/\D/g, '').length < 7))
    throw new Error('Uzupełnij imię i nazwisko, adres i telefon.');
  if (place.country === 'PL' && !/^\d{2}-?\d{3}$/.test(place.postcode)) throw new Error('Kod pocztowy ma mieć postać 00-000.');
  let { point } = order;
  if (shipping?.point && input.point && input.point.trim().toUpperCase() !== point?.code) {
    const found = await findPoint(shipping.carrier, input.point, shipping.places).catch(() => null);
    if (!found) throw new Error('Podaj poprawny kod punktu odbioru.');
    point = { carrier: found.carrier, code: found.code, name: found.name, address: found.address };
  }
  await saveData(one, { ...one.data, order: { ...order, ...(order.delivery ? { delivery: place } : { address: place }), phone, point } });
  return 'Adres zmieniony.';
}
export type Wish = 'pause' | 'resume' | 'skip' | 'end' | 'pieces';
/** Does what the customer or the shop wants with a subscription. */
export async function changeSubscription(one: Subscription, wish: Wish, pieces?: Map<number, number>): Promise<string> {
  if (one.status === 'ended') throw new Error('Te dostawy są już zakończone.');
  const set = (changes: string, ...values: unknown[]): Promise<unknown> =>
    run(`UPDATE {shop_subscriptions} SET ${changes}, updated_at = ? WHERE id = ?`, ...(values as string[]), now(), one.id);
  if (wish === 'end') {
    await set("status = 'ended'");
    await tell(one, 'Dostawy cykliczne zakończone', 'Kolejnych dostaw nie będzie. Dziękujemy, że byliśmy razem.');
    return 'Dostawy zakończone.';
  }
  if (one.status === 'waiting') throw new Error('Najpierw opłać pierwsze zamówienie.');
  if (wish === 'pause') {
    await set("status = 'paused'");
    return 'Dostawy wstrzymane.';
  }
  if (wish === 'resume') {
    const next = one.next_on > today() ? one.next_on : today(new Date(Date.now() + DAY));
    await set("status = 'active', tries = 0, next_on = ?", next);
    return 'Dostawy wznowione.';
  }
  if (wish === 'skip') {
    await set('next_on = ?', nextDay(one.next_on, one.every, anchorOf(one)));
    return 'Najbliższa dostawa pominięta.';
  }
  const lines = one.data.lines
    .map((line, index) => ({ ...line, quantity: pieces?.get(index) ?? line.quantity }))
    .filter((line) => line.quantity > 0);
  if (!lines.length || lines.some((line) => !Number.isInteger(line.quantity) || line.quantity > 999))
    throw new Error('Zostaw co najmniej jedną sztukę albo zakończ dostawy.');
  await set('data = ?', JSON.stringify({ ...one.data, lines }));
  return 'Liczba sztuk zmieniona.';
}
/** Page of a subscription for its customer. */
export async function subscriptionHtml(mark: string, said: string): Promise<string> {
  const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
  const known = await subscriptionOf(mark);
  if (!known)
    return `<div class="shop-checkout"><p class="shop-message">${say('Nie ma takich dostaw. Sprawdź, czy link jest cały.')}</p></div>`;
  const button = (wish: Wish, label: string, more = ''): string =>
    `<form method="post" action="/pressa/shop/subscription"><input type="hidden" name="subscription" value="${escapeHtml(mark)}"><button name="wish" value="${wish}" class="ghost"${more}>${label}</button></form>`;
  const one = await takeCard(known);
  const open = one.status !== 'ended';
  const form = (wish: string, inner: string, label: string, title: string): string =>
    `<details><summary>${title}</summary><form method="post" action="/pressa/shop/subscription"><input type="hidden" name="subscription" value="${escapeHtml(mark)}">${inner}<button name="wish" value="${wish}">${label}</button></form></details>`;
  const place = one.data.order.delivery ?? one.data.order.address;
  const input = (name: string, label: string, value: string, more = ''): string =>
    `<label>${label}<input name="${name}" value="${escapeHtml(value)}" required maxlength="200"${more}></label>`;
  const { shipping } = one.data;
  const rhythms = open && one.status !== 'waiting' ? await rhythmsFor(one) : [];
  const more = !open
    ? ''
    : `${rhythms.length > 1 ? form('every', `<label>${say('Jak często')}<select name="every">${rhythms.map((code) => `<option value="${code}"${code === one.every ? ' selected' : ''}>${say(EVERY[code])}</option>`).join('')}</select></label>`, say('Zapisz'), say('Zmień częstotliwość')) : ''}${shipping && !shipping.pickup ? form('address', `${input('name', say('Imię i nazwisko'), place.name)}${input('street', say('Ulica i numer'), place.street)}<div class="shop-two">${input('postcode', say('Kod pocztowy'), place.postcode)}${input('city', say('Miasto'), place.city)}</div>${input('phone', say('Telefon'), one.data.order.phone, ' type="tel"')}${shipping.point ? input('point', shipping.carrier === 'inpost' ? say('Kod paczkomatu') : say('Kod punktu'), one.data.order.point?.code ?? '') : ''}`, say('Zapisz'), say('Zmień adres')) : ''}${canCard(settingsOf()) ? form('card', `<p class="shop-note">${one.data.card || one.data.payment === CARD ? say('Kolejne dostawy opłaca karta, którą masz zapisaną u operatora płatności.') : say('Kolejne dostawy opłaci sama karta. Podasz ją na stronie operatora płatności, a teraz nic nie zapłacisz.')}</p>`, one.data.card || one.data.payment === CARD ? say('Podaj inną kartę') : say('Podaj kartę'), say('Zmień kartę')) : ''}`;
  return `<div class="shop-checkout" data-plugin="shop">${said === 'card' ? `<p class="shop-message is-ok" role="status">${one.data.asking ? say('Karta nie jest jeszcze potwierdzona. Odśwież stronę za chwilę.') : say('Karta jest zapisana.')}</p>` : said === 'ok' ? `<p class="shop-message is-ok" role="status">${say('Zapisane.')}</p>` : said === 'data' ? `<p class="shop-message" role="alert">${say('Adres nie został zmieniony. Sprawdź, czy dane są pełne, a kod pocztowy i punkt poprawne.')}</p>` : said ? `<p class="shop-message" role="alert">${say('Tej zmiany nie da się teraz zrobić.')}</p>` : ''}<h2>${say('Dostawy cykliczne')}: ${say(EVERY[one.every])}</h2><p>${say('Stan')}: <strong>${escapeHtml(SUB_STATUS[one.status])}</strong>${one.status === 'active' ? `<br>${say('Następna dostawa')}: <strong>${escapeHtml(dayText(one.next_on))}</strong>` : ''}<br>${say('Kwota')}: <strong>${escapeHtml(money(amountOf(one.data), 'PLN', language()))}</strong></p>
    <form method="post" action="/pressa/shop/subscription"><input type="hidden" name="subscription" value="${escapeHtml(mark)}"><ul class="shop-lines">${one.data.lines.map((line, index) => `<li><span></span><div>${escapeHtml(line.name)}<br><small>${escapeHtml(money(line.price, 'PLN', language()))}</small></div>${open ? `<input type="number" name="pieces_${index}" min="0" max="999" value="${line.quantity}" aria-label="${say('Liczba sztuk')}: ${escapeHtml(line.name)}">` : `<span>× ${line.quantity}</span>`}</li>`).join('')}</ul>${open && one.status !== 'waiting' ? `<button name="wish" value="pieces">${say('Zapisz liczbę sztuk')}</button>` : ''}</form>
    ${open ? `<div class="shop-lists">${one.status === 'active' ? button('skip', say('Pomiń najbliższą')) + button('pause', say('Wstrzymaj')) : one.status === 'paused' ? button('resume', say('Wznów')) : ''}${button('end', say('Zakończ dostawy'))}</div>` : ''}${more}</div>`;
}
/** Subscriptions of an order, shown under it. */
export async function subscriptionLinks(order: Order): Promise<string> {
  const id = order.data.subscription;
  const rows = (await all('SELECT * FROM {shop_subscriptions} WHERE order_id = ? OR id = ? ORDER BY id', order.id, id ?? 0)).map(hydrate);
  return rows.length
    ? `<fieldset><legend>${escapeHtml(t('Dostawy cykliczne'))}</legend><ul>${rows.map((one) => `<li><a href="?subscription=${linkMark(one.id)}">${escapeHtml(t(EVERY[one.every]))}</a>: <strong>${escapeHtml(SUB_STATUS[one.status])}</strong></li>`).join('')}</ul></fieldset>`
    : '';
}

export function addSubscriptions(
  api: PluginApi,
  path: (code: string) => Promise<string>,
  back: (page: string, status?: number) => Response,
): void {
  pathOf = path;
  const hook = (name: string, work: (order: Order) => Promise<void>): void => api.addAction(name as `${string}:${string}`, work);
  hook('shop:status', followOrder);
  api.schedule('subscriptions', 'Zamówienia z dostaw cyklicznych', () => renewSubscriptions()).cron('5 6-20 * * *');
  api.addRoute('subscription', async ({ request }) => {
    const form = request.method === 'POST' ? await request.formData() : new FormData();
    const mark = String(form.get('subscription') ?? '');
    const one = await subscriptionOf(mark);
    if (!one) return back('/');
    const page = `${await path(one.data.order.language || mainLanguage())}?subscription=${encodeURIComponent(mark)}`;
    const wish = (['pause', 'resume', 'skip', 'end', 'pieces'] as const).find((name) => name === form.get('wish'));
    const read = (name: string): string => String(form.get(name) ?? '');
    const said = async (what: string): Promise<Response> => {
      await addNote(one.order_id, t('Subskrypcja: {what}', { what: t(what, {}, mainLanguage()) }, mainLanguage()), null);
      return back(`${page}&said=ok`);
    };
    try {
      if (form.get('wish') === 'card') return back(await askCard(one));
      if (form.get('wish') === 'every') return await said(await changeRhythm(one, read('every')));
      if (form.get('wish') === 'address')
        return await said(
          await changeAddress(one, {
            name: read('name'),
            street: read('street'),
            postcode: read('postcode'),
            city: read('city'),
            phone: read('phone'),
            point: read('point'),
          }),
        );
    } catch (error) {
      console.error('[shop]', (error as Error).message);
      return back(`${page}&said=${form.get('wish') === 'address' ? 'data' : 'no'}`);
    }
    if (!wish) return back(page);
    const pieces = new Map(
      [...form.keys()].filter((name) => /^pieces_\d+$/.test(name)).map((name) => [Number(name.slice(7)), Number(form.get(name))]),
    );
    try {
      await changeSubscription(one, wish, pieces);
      return back(`${page}&said=ok`);
    } catch {
      return back(`${page}&said=no`);
    }
  });
  api.addScreen({
    slug: 'subscriptions',
    label: 'Subskrypcje',
    icon: 'clock',
    capability: 'shop_orders',
    group: 'shop',
    actions: {
      change: async (form, { user }) => {
        const one = await findSubscription(Number(form.get('id')));
        const wish = (['pause', 'resume', 'skip', 'end'] as const).find((name) => name === form.get('wish'));
        if (!one || !wish) throw new Error('Nie ma takiej subskrypcji.');
        const said = await changeSubscription(one, wish);
        await addNote(one.order_id, t('Subskrypcja: {what}', { what: t(said) }), user.id);
        return said;
      },
    },
    render: async ({ params }) => {
      const status = (Object.keys(SUB_STATUS) as SubStatus[]).find((name) => name === params.get('status'));
      const rows = await all(
        `SELECT s.*, o.number FROM {shop_subscriptions} s LEFT JOIN {shop_orders} o ON o.id = s.order_id ${status ? 'WHERE s.status = ?' : "WHERE s.status <> 'ended'"} ORDER BY s.next_on, s.id LIMIT 300`,
        ...(status ? [status] : []),
      );
      const tabs = `<nav class="tabs"><a href="?"${status ? '' : ' aria-current="page"'}>${t('Trwające')}</a>${(Object.keys(SUB_STATUS) as SubStatus[]).map((name) => `<a href="?status=${name}"${status === name ? ' aria-current="page"' : ''}>${escapeHtml(SUB_STATUS[name])}</a>`).join('')}</nav>`;
      if (!rows.length)
        return `${tabs}<div class="panel empty">${t('Nie ma tu żadnych subskrypcji. Włączysz je w polach produktu.')}</div>`;
      return `${tabs}<div class="table-wrap"><table class="list"><thead><tr><th>${t('Klient')}</th><th>${t('Co')}</th><th>${t('Jak często')}</th><th>${t('Kwota')}</th><th>${t('Następna')}</th><th>${t('Stan')}</th><th></th></tr></thead><tbody>${rows
        .map((row) => {
          const one = hydrate(row);
          const act = (wish: Wish, label: string): string => `<button name="wish" value="${wish}">${label}</button>`;
          return `<tr><td>${escapeHtml(one.data.order.address.name)}<br><small class="muted">${escapeHtml(one.email)}</small></td><td>${one.data.lines.map((line) => `${escapeHtml(line.name)} × ${line.quantity}`).join('<br>')}<br><small><a href="/admin/x/shop/orders?id=${one.order_id}">${escapeHtml(row.number ?? '')}</a></small></td><td>${escapeHtml(t(EVERY[one.every]))}</td><td class="num">${escapeHtml(money(amountOf(one.data)))}</td><td class="num">${one.status === 'active' ? formatDate(`${one.next_on}T12:00:00Z`, { dateStyle: 'medium' }) : '-'}</td><td>${escapeHtml(SUB_STATUS[one.status])}</td><td>${one.status === 'ended' ? '' : `<form method="post" class="inline"><input type="hidden" name="_action" value="change"><input type="hidden" name="id" value="${one.id}">${one.status === 'active' ? act('skip', t('Pomiń')) + act('pause', t('Wstrzymaj')) : one.status === 'paused' ? act('resume', t('Wznów')) : ''}${act('end', t('Zakończ'))}</form>`}</td></tr>`;
        })
        .join('')}</tbody></table></div>`;
    },
  });
}
