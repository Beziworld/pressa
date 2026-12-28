import { all, get, insert, json, now, run } from '@/core/db';
import { labels, mainLanguage, t } from '@/core/i18n';
import { option } from '@/core/options';
import { sendMail } from '@/core/mail';
import { findPost, meta, terms, postTerms } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { addDays, iso, local, moment, readHours, weekday } from '../booking/time';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import { fits, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { startPayment } from '../shop/payments';
import { isActive } from '@/core/plugins';
import { entries } from '../shared/entry';

export const DISH = 'dish';
export const SECTION = 'dish_section';
/** The fourteen groups the law tells to name, numbered the way cards usually do. */
export const ALLERGENS: Record<string, string> = labels({
  gluten: 'Gluten',
  crustaceans: 'Skorupiaki',
  eggs: 'Jaja',
  fish: 'Ryby',
  peanuts: 'Orzeszki ziemne',
  soy: 'Soja',
  milk: 'Mleko',
  nuts: 'Orzechy',
  celery: 'Seler',
  mustard: 'Gorczyca',
  sesame: 'Sezam',
  sulphites: 'Siarczyny',
  lupin: 'Łubin',
  molluscs: 'Mięczaki',
});
export const DIETS: Record<string, string> = labels({ vegetarian: 'Wegetariańskie', vegan: 'Wegańskie', spicy: 'Ostre', new: 'Nowość' });
export interface Portion {
  name: string;
  price: number;
}
export interface Dish {
  id: number;
  title: string;
  about: string;
  image: number | null;
  section: string;
  portions: Portion[];
  allergens: string[];
  diets: string[];
  out: boolean;
  away: boolean;
}
export const settingsOf = (): Record<string, any> => ({
  hours: 'pn-nd 12:00-21:00',
  step: 15,
  lead: 40,
  most: 6,
  ahead: 2,
  least: '',
  deliver: false,
  fee: '',
  free: '',
  areas: '',
  rate: '8',
  ...option<Record<string, any>>('plugin_restaurant', {}),
});
const dishOf = async (
  post: { id: number; title: string; excerpt?: string | null; content?: string; featured_id?: number | null },
  values: Record<string, any>,
): Promise<Dish> => {
  const sizes = (Array.isArray(values.rs_sizes) ? values.rs_sizes : []).flatMap((row: any): Portion[] => {
    const price = toCents(row?.price);
    return row?.name && price !== null ? [{ name: String(row.name), price }] : [];
  });
  const price = toCents(values.rs_price);
  return {
    id: post.id,
    title: post.title,
    about: String(post.excerpt ?? ''),
    image: post.featured_id ?? null,
    section: (await postTerms(post.id, SECTION))[0]?.name ?? '',
    portions: sizes.length ? sizes : price === null ? [] : [{ name: '', price }],
    allergens: [values.rs_allergens ?? []].flat().filter((name: string) => name in ALLERGENS),
    diets: [values.rs_diets ?? []].flat().filter((name: string) => name in DIETS),
    out: !!values.rs_out,
    away: values.rs_away !== false && values.rs_away !== '',
  };
};
/** The whole card, in the order of its sections. */
export async function cardOf(): Promise<{ section: string; dishes: Dish[] }[]> {
  const dishes = await Promise.all((await entries(DISH)).map(({ post, values }) => dishOf(post, values)));
  const order = (await terms(SECTION)).map((term) => term.name);
  return [...order, '']
    .map((section) => ({ section, dishes: dishes.filter((dish) => dish.section === section) }))
    .filter(({ dishes: list }) => list.length);
}

/* Orders to take away */
export type Status = 'held' | 'new' | 'cooking' | 'ready' | 'done' | 'cancelled';
export const STATUS: Record<Status, string> = labels({
  held: 'Czeka na płatność',
  new: 'Nowe',
  cooking: 'W kuchni',
  ready: 'Gotowe',
  done: 'Wydane',
  cancelled: 'Anulowane',
});
export interface Line {
  dish: number;
  name: string;
  quantity: number;
  price: number;
}
export interface Data {
  lines: Line[];
  note: string;
  language: string;
  address?: { street: string; postcode: string; city: string };
  fee: number;
  way: string;
  paid: boolean;
}
export interface Meal {
  id: number;
  status: Status;
  kind: 'pickup' | 'delivery';
  name: string;
  phone: string;
  email: string;
  ready_at: string;
  total: number;
  data: Data;
  order_id: number | null;
  created_at: string;
  changed_at: string;
}
const hydrate = (row: any): Meal => ({ ...row, data: json(row.data, {}) });
export const findMeal = async (id: number): Promise<Meal | null> => {
  const row = await get('SELECT * FROM {rs_orders} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
export const mealsWhere = async (where: string, ...values: (string | number)[]): Promise<Meal[]> =>
  (await all(`SELECT * FROM {rs_orders} WHERE ${where}`, ...values)).map(hydrate);
export const markOf = (id: number): string => `${id}.${sign(`meal:${id}`)}`;
export const mealOf = async (mark: string): Promise<Meal | null> => {
  const [id, signature = ''] = mark.split('.');
  return signedEquals(`meal:${id}`, signature) ? findMeal(Number(id)) : null;
};

const LIVE = "status NOT IN ('cancelled') AND NOT (status = 'held' AND created_at < ?)";
const HOLD = 30 * 6e4;
/** Times when an order can be ready: within the opening hours, after the time the kitchen needs, and while it has hands free. */
export async function timesFree(at = Date.now()): Promise<{ at: string; day: string; clock: string }[]> {
  const settings = settingsOf();
  const zone = option('timezone');
  const [step, lead, most, ahead] = [settings.step, settings.lead, settings.most, settings.ahead].map((value, index) =>
    Math.max([5, 0, 1, 1][index], Number(value) || [15, 40, 6, 2][index]),
  );
  let hours;
  try {
    hours = readHours(String(settings.hours));
  } catch {
    return [];
  }
  const first = at + lead * 6e4;
  const day = local(at, zone).slice(0, 10);
  const taken = new Map<string, number>();
  for (const row of await all(
    `SELECT ready_at, COUNT(*) AS n FROM {rs_orders} WHERE ready_at >= ? AND ${LIVE} GROUP BY ready_at`,
    iso(at),
    iso(at - HOLD),
  ))
    taken.set(row.ready_at, Number(row.n));
  const list: { at: string; day: string; clock: string }[] = [];
  for (let index = 0; index < Math.min(14, ahead); index++) {
    const date = addDays(day, index);
    for (const [from, to] of hours[weekday(date)] ?? [])
      for (let minute = from + step; minute <= to; minute += step) {
        const clock = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
        if (minute >= 1440) break;
        const ready = moment(`${date}T${clock}`, zone);
        if (ready >= first && (taken.get(iso(ready)) ?? 0) < most) list.push({ at: iso(ready), day: date, clock });
      }
  }
  return list;
}
const shopSettings = (): Record<string, any> => option('plugin_shop', {});
export const waysFor = async (amount: number): Promise<Payment[]> =>
  isActive('shop') && amount > 0
    ? (await paymentsFor(shopSettings(), null, toCents)).filter((way) => gatewayOf(way.id) && fits(way, amount))
    : [];
const reaches = (areas: string, postcode: string): boolean => {
  const list = areas.split(/[\s,;]+/).filter(Boolean);
  return !list.length || list.some((area) => postcode.replace(/\D/g, '').startsWith(area.replace(/\D/g, '')));
};

export interface Wish {
  key: string;
  kind: 'pickup' | 'delivery';
  at: string;
  name: string;
  phone: string;
  email: string;
  note: string;
  language: string;
  address?: Data['address'];
  way: string;
  wanted: { dish: number; portion: number; quantity: number }[];
}
/** Takes an order. Prices come from the card and never from the form. Returns the address where to go next. */
export async function takeMeal(wish: Wish, page: string): Promise<string> {
  const settings = settingsOf();
  const own = (meal: Meal): string => `${page}?meal=${markOf(meal.id)}#meal`;
  const before = await get('SELECT * FROM {rs_orders} WHERE make_key = ?', wish.key);
  if (before) return own(hydrate(before));
  const lines: Line[] = [];
  for (const { dish: id, portion, quantity } of wish.wanted.slice(0, 60)) {
    const post = await findPost(id);
    if (!post || post.type !== DISH || post.status !== 'publish' || !Number.isInteger(quantity) || quantity < 1 || quantity > 50)
      throw new Error('dish');
    const dish = await dishOf(post, await meta(post.id));
    const chosen = dish.portions[portion];
    if (!chosen || dish.out || !dish.away) throw new Error('dish');
    lines.push({ dish: id, name: `${dish.title}${chosen.name ? `, ${chosen.name}` : ''}`, quantity, price: chosen.price });
  }
  const sum = lines.reduce((total, line) => total + line.price * line.quantity, 0);
  if (!lines.length) throw new Error('empty');
  if (sum < (toCents(settings.least) ?? 0)) throw new Error('least');
  if (
    wish.kind === 'delivery' &&
    (!settings.deliver || !wish.address?.street || !wish.address.city || !reaches(String(settings.areas), wish.address.postcode))
  )
    throw new Error('area');
  const free = toCents(settings.free);
  const fee = wish.kind === 'delivery' && !(free && sum >= free) ? (toCents(settings.fee) ?? 0) : 0;
  const total = sum + fee;
  const way = wish.way === 'place' ? null : (await waysFor(total)).find((item) => item.id === wish.way);
  if (way === undefined) throw new Error('pay');
  if (!(await timesFree()).some((time) => time.at === wish.at)) throw new Error('time');
  const id = await insert('rs_orders', {
    make_key: wish.key,
    status: way ? 'held' : 'new',
    kind: wish.kind,
    name: wish.name,
    phone: wish.phone,
    email: wish.email,
    ready_at: wish.at,
    total,
    data: JSON.stringify({
      lines,
      note: wish.note,
      language: wish.language,
      ...(wish.kind === 'delivery' ? { address: wish.address } : {}),
      fee,
      way: way?.name ?? '',
      paid: false,
    } satisfies Data),
    order_id: null,
    created_at: now(),
    changed_at: now(),
  });
  const meal = (await findMeal(id))!;
  if (!way) {
    await tellNew(meal);
    return own(meal);
  }
  const rate = String(settings.rate);
  const { order } = await placeOrder({
    key: `meal:${wish.key}`,
    email: wish.email,
    userId: null,
    visitor: '',
    lines: [],
    loose: [
      ...lines.map((line) => ({
        name: line.name.slice(0, 180),
        sku: '',
        quantity: line.quantity,
        total: line.price * line.quantity,
        rate,
      })),
      ...(fee ? [{ name: t('Dostawa'), sku: '', quantity: 1, total: fee, rate }] : []),
    ],
    shipping: null,
    payment: way,
    currency: 'PLN',
    data: {
      address: {
        name: wish.name,
        street: wish.address?.street ?? '',
        postcode: wish.address?.postcode ?? '',
        city: wish.address?.city ?? '',
        country: 'PL',
      },
      phone: wish.phone,
      company: '',
      nip: '',
      note: wish.note,
      language: wish.language,
      shippingName: '',
      paymentName: way.name,
      paymentText: way.text,
      extra: [],
      consents: [],
      meal: id,
    },
  });
  await run('UPDATE {rs_orders} SET order_id = ? WHERE id = ?', order.id, id);
  return order.status === 'new' ? startPayment(order, own(meal)) : own(meal);
}
/** Goes with what happens to the payment. */
export async function followMeal(order: Order): Promise<void> {
  const [meal] = await mealsWhere('order_id = ?', order.id);
  if (!meal) return;
  if (['paid', 'packing', 'sent', 'done'].includes(order.status) && !meal.data.paid) {
    // The money may come after the time has gone; the kitchen then sees it and calls.
    const { changes } = await run(
      "UPDATE {rs_orders} SET status = 'new', data = ?, changed_at = ? WHERE id = ? AND status IN ('held', 'cancelled')",
      JSON.stringify({ ...meal.data, paid: true }),
      now(),
      meal.id,
    );
    if (changes) await tellNew((await findMeal(meal.id))!);
  } else if (order.status === 'cancelled')
    await run("UPDATE {rs_orders} SET status = 'cancelled', changed_at = ? WHERE id = ? AND status = 'held'", now(), meal.id);
}
export const whenText = (meal: Meal): string =>
  new Date(meal.ready_at).toLocaleString(meal.data.language || mainLanguage(), {
    timeZone: option('timezone'),
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
const rows = (meal: Meal, code: string): string =>
  `<ul>${meal.data.lines.map((line) => `<li>${line.quantity} × ${escapeHtml(line.name)}: ${escapeHtml(money(line.price * line.quantity, 'PLN', code))}</li>`).join('')}${meal.data.fee ? `<li>${escapeHtml(t('Dostawa', {}, code))}: ${escapeHtml(money(meal.data.fee, 'PLN', code))}</li>` : ''}</ul><p><b>${escapeHtml(t('Razem: {amount}', { amount: money(meal.total, 'PLN', code) }, code))}</b></p>`;
const deliver = (to: string, subject: string, html: string): Promise<void> =>
  sendMail({ to, subject, html }).then(
    () => undefined,
    (error) => console.error('[restaurant]', error.message),
  );
async function tellNew(meal: Meal): Promise<void> {
  const main = mainLanguage();
  const place = meal.data.address
    ? `<p>${escapeHtml(`${meal.data.address.street}, ${meal.data.address.postcode} ${meal.data.address.city}`)}</p>`
    : '';
  await deliver(
    String(settingsOf().notify || option('admin_email')),
    t('Nowe zamówienie na {time}', { time: whenText(meal) }, main),
    `<p>${escapeHtml(meal.name)}, <a href="tel:${escapeHtml(meal.phone)}">${escapeHtml(meal.phone)}</a></p>${place}${rows(meal, main)}${meal.data.note ? `<p>${escapeHtml(meal.data.note)}</p>` : ''}<p>${escapeHtml(meal.data.paid ? t('Zapłacone z góry.', {}, main) : t('Płatność przy odbiorze.', {}, main))}</p><p><a href="${siteUrl('/admin/x/restaurant/orders')}">${escapeHtml(t('Otwórz zamówienia', {}, main))}</a></p>`,
  );
  const code = meal.data.language || main;
  await deliver(
    meal.email,
    t('Przyjęliśmy zamówienie na {time}', { time: whenText(meal) }, code),
    `${rows(meal, code)}<p>${escapeHtml(meal.kind === 'pickup' ? t('Odbiór na miejscu.', {}, code) : t('Dostarczymy pod podany adres.', {}, code))}</p>`,
  );
}
export async function moveMeal(id: number, status: Status, reason = ''): Promise<void> {
  const meal = await findMeal(id);
  if (!meal || !Object.hasOwn(STATUS, status) || meal.status === status) return;
  await run('UPDATE {rs_orders} SET status = ?, changed_at = ? WHERE id = ?', status, now(), id);
  const code = meal.data.language || mainLanguage();
  if (status === 'ready')
    await deliver(
      meal.email,
      meal.kind === 'pickup' ? t('Zamówienie czeka na odbiór', {}, code) : t('Zamówienie jest w drodze', {}, code),
      rows(meal, code),
    );
  if (status === 'cancelled')
    await deliver(
      meal.email,
      t('Nie zrealizujemy zamówienia', {}, code),
      `<p>${escapeHtml(reason || t('Przepraszamy. Zadzwoń, jeśli chcesz ustalić inny termin.', {}, code))}</p>${meal.data.paid ? `<p>${escapeHtml(t('Wpłatę zwrócimy.', {}, code))}</p>` : ''}`,
    );
}
/** Lets go of orders nobody has paid for, and forgets people after half a year. */
export async function tidyMeals(): Promise<void> {
  await run(
    "UPDATE {rs_orders} SET status = 'cancelled', changed_at = ? WHERE status = 'held' AND created_at < ?",
    now(),
    iso(Date.now() - 864e5),
  );
  await run('DELETE FROM {rs_orders} WHERE created_at < ?', iso(Date.now() - 183 * 864e5));
}
