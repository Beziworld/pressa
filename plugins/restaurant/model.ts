import { all, get, holdName, insert, json, now, run, transaction } from '@/core/db';
import { labels, mainLanguage, t } from '@/core/i18n';
import { option, setOption } from '@/core/options';
import { sendMail } from '@/core/mail';
import { findPost, meta, terms, postTerms } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { addDays, iso, local, moment, readHours, weekday, type Hours } from '../booking/time';
import { gatewayOf } from '../shop/gateways';
import { money, toCents } from '../shop/money';
import { findOrder, fits, paymentsFor, placeOrder, type Order, type Payment } from '../shop/orders';
import { refundOrder, startPayment } from '../shop/payments';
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
/** Something added to a dish. Of those in one group a customer chooses exactly one; the rest come in any number. */
export interface Extra {
  group: string;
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
  extras: Extra[];
  /** When the dish is served; null means always. */ hours: Hours | null;
  /** Hours are written, but nobody can read them. */ unclear: boolean;
  /** Tax of its own; empty means the one from the settings. */ rate: string;
}
export const RATES: Record<string, string> = labels({ 23: '23%', 8: '8%', 5: '5%', zw: 'Zwolniony z VAT' });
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
  zones: [],
  rate: '8',
  ...option<Record<string, any>>('plugin_restaurant', {}),
});
/** Hours of a dish or of the kitchen. Hours nobody can read limit nothing, and the list of orders says so. */
const hoursOf = (text: unknown): Hours | null => {
  if (!String(text ?? '').trim()) return null;
  try {
    return readHours(String(text), mainLanguage(), true);
  } catch {
    return null;
  }
};
/** Whether hours take in a moment, given as day and time on local clocks. Hours past midnight belong to the day before. */
export function within(hours: Hours, at: string): boolean {
  const [day, clock] = at.split('T');
  const minute = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  const covers = (date: string, value: number): boolean => (hours[weekday(date)] ?? []).some(([from, to]) => value >= from && value <= to);
  return covers(day, minute) || covers(addDays(day, -1), minute + 1440);
}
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
    extras: (Array.isArray(values.rs_extras) ? values.rs_extras : []).flatMap((row: any): Extra[] => {
      const cost = String(row?.price ?? '').trim() ? toCents(row.price) : 0;
      return row?.name && cost !== null ? [{ group: String(row.group ?? '').trim(), name: String(row.name), price: cost }] : [];
    }),
    hours: hoursOf(values.rs_hours),
    unclear: !!String(values.rs_hours ?? '').trim() && !hoursOf(values.rs_hours),
    rate: String(values.rs_rate ?? '') in RATES ? String(values.rs_rate) : '',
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
  rate?: string;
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

/** Until when nothing is taken: a moment, `always` until somebody turns it on again, or empty. */
export const pausedUntil = (): string => {
  const until = option<string>('restaurant_pause', '');
  return until === 'always' || until > now() ? until : '';
};
export async function pause(length: string): Promise<void> {
  const minutes = Number(length);
  if (length === 'day')
    await setOption(
      'restaurant_pause',
      iso(moment(`${addDays(local(Date.now(), option('timezone')).slice(0, 10), 1)}T00:00`, option('timezone'))),
    );
  else if (length === 'always' || length === '') await setOption('restaurant_pause', length);
  else if ([30, 60, 120].includes(minutes)) await setOption('restaurant_pause', iso(Date.now() + minutes * 6e4));
  else throw new Error('Nieznana operacja.');
}
export interface Zone {
  name: string;
  areas: string;
  fee: number;
  least: number;
  free: number;
}
/** Where the kitchen delivers. Settings without zones make one zone out of the common fee and codes. */
export function zonesOf(settings = settingsOf()): Zone[] {
  const rows = (Array.isArray(settings.zones) ? settings.zones : []).filter((row: any) => String(row?.areas ?? '').trim());
  return (rows.length ? rows : [settings]).map((row: any) => ({
    name: rows.length ? String(row.name ?? '') : '',
    areas: String(row.areas ?? ''),
    fee: toCents(row.fee) ?? 0,
    least: rows.length ? (toCents(row.least) ?? 0) : 0,
    free: toCents(row.free) ?? 0,
  }));
}
/** The zone of a postcode; the most exact beginning wins. */
export function zoneFor(postcode: string, zones = zonesOf()): Zone | null {
  const digits = postcode.replace(/\D/g, '');
  let [best, length] = [null as Zone | null, -1];
  for (const zone of zones) {
    const list = zone.areas
      .split(/[\s,;]+/)
      .map((area) => area.replace(/\D/g, ''))
      .filter(Boolean);
    for (const area of list.length ? list : ['']) if (digits.startsWith(area) && area.length > length) [best, length] = [zone, area.length];
  }
  return best;
}
const LIVE = "status NOT IN ('cancelled') AND NOT (status = 'held' AND created_at < ?)";
const HOLD = 30 * 6e4;
/** Times when an order can be ready: within the opening hours, after the time the kitchen needs, and while it has hands free. */
export async function timesFree(at = Date.now()): Promise<{ at: string; day: string; clock: string }[]> {
  if (pausedUntil() === 'always') return [];
  const settings = settingsOf();
  const zone = option('timezone');
  const [step, lead, most, ahead] = [settings.step, settings.lead, settings.most, settings.ahead].map((value, index) =>
    Math.max([5, 0, 1, 1][index], Number(value) || [15, 40, 6, 2][index]),
  );
  const hours = hoursOf(settings.hours);
  if (!hours) return [];
  const first = Math.max(at, Date.parse(pausedUntil()) || 0) + lead * 6e4;
  const day = local(at, zone).slice(0, 10);
  const taken = new Map<string, number>();
  for (const row of await all(
    `SELECT ready_at, COUNT(*) AS n FROM {rs_orders} WHERE ready_at >= ? AND ${LIVE} GROUP BY ready_at`,
    iso(at),
    iso(at - HOLD),
  ))
    taken.set(row.ready_at, Number(row.n));
  const list: { at: string; day: string; clock: string }[] = [];
  const seen = new Set<string>();
  // The evening before may still last after midnight.
  for (let index = -1; index < Math.min(14, ahead); index++) {
    const date = addDays(day, index);
    for (const [from, to] of hours[weekday(date)] ?? [])
      for (let minute = from + step; minute <= to; minute += step) {
        const shown = minute % 1440;
        const clock = `${String(Math.floor(shown / 60)).padStart(2, '0')}:${String(shown % 60).padStart(2, '0')}`;
        const on = minute >= 1440 ? addDays(date, 1) : date;
        const ready = iso(moment(`${on}T${clock}`, zone));
        if (Date.parse(ready) < first || seen.has(ready) || (taken.get(ready) ?? 0) >= most) continue;
        seen.add(ready);
        list.push({ at: ready, day: on, clock });
      }
  }
  return list.sort((a, b) => a.at.localeCompare(b.at));
}
const shopSettings = (): Record<string, any> => option('plugin_shop', {});
export const waysFor = async (amount: number): Promise<Payment[]> =>
  isActive('shop') && amount > 0
    ? (await paymentsFor(shopSettings(), null, toCents)).filter((way) => gatewayOf(way.id) && fits(way, amount))
    : [];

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
  /** Things added to dishes, by their place on the list of the dish. */ extras?: { dish: number; extra: number; quantity: number }[];
}
/** Takes an order. Prices come from the card and never from the form. Returns the address where to go next. */
export async function takeMeal(wish: Wish, page: string): Promise<string> {
  const settings = settingsOf();
  const own = (meal: Meal): string => `${page}?meal=${markOf(meal.id)}#meal`;
  const before = await get('SELECT * FROM {rs_orders} WHERE make_key = ?', wish.key);
  if (before) return own(hydrate(before));
  const lines: Line[] = [];
  if (pausedUntil() === 'always') throw new Error('pause');
  const when = local(wish.at && Number.isFinite(Date.parse(wish.at)) ? wish.at : Date.now(), option('timezone'));
  const dishes = new Map<number, { dish: Dish; pieces: number }>();
  for (const { dish: id, portion, quantity } of wish.wanted.slice(0, 60)) {
    const post = await findPost(id);
    if (!post || post.type !== DISH || post.status !== 'publish' || !Number.isInteger(quantity) || quantity < 1 || quantity > 50)
      throw new Error('dish');
    const dish = await dishOf(post, await meta(post.id));
    const chosen = dish.portions[portion];
    if (!chosen || dish.out || !dish.away) throw new Error('dish');
    if (dish.hours && !within(dish.hours, when)) throw new Error('hours');
    lines.push({
      dish: id,
      name: `${dish.title}${chosen.name ? `, ${chosen.name}` : ''}`,
      quantity,
      price: chosen.price,
      ...(dish.rate ? { rate: dish.rate } : {}),
    });
    dishes.set(id, { dish, pieces: (dishes.get(id)?.pieces ?? 0) + quantity });
  }
  for (const [id, { dish, pieces }] of dishes) {
    const asked = (wish.extras ?? []).filter((one) => one.dish === id);
    const counted = dish.extras.map((extra, index) => {
      const quantity = asked.find((one) => one.extra === index)?.quantity ?? 0;
      if (!Number.isInteger(quantity) || quantity < 0 || quantity > pieces * 5) throw new Error('extra');
      return extra.group ? (quantity ? pieces : 0) : quantity;
    });
    for (const group of new Set(dish.extras.map((extra) => extra.group).filter(Boolean)))
      if (dish.extras.filter((extra, index) => extra.group === group && counted[index]).length !== 1) throw new Error('extra');
    // Added things stand right below their dish, so the kitchen reads them together.
    const at = lines.findLastIndex((line) => line.dish === id) + 1;
    lines.splice(
      at,
      0,
      ...dish.extras.flatMap((extra, index): Line[] =>
        counted[index]
          ? [
              {
                dish: id,
                name: `+ ${extra.group ? `${extra.group}: ` : ''}${extra.name} (${dish.title})`,
                quantity: counted[index],
                price: extra.price,
                ...(dish.rate ? { rate: dish.rate } : {}),
              },
            ]
          : [],
      ),
    );
  }
  const sum = lines.reduce((total, line) => total + line.price * line.quantity, 0);
  if (!lines.length) throw new Error('empty');
  if (sum < (toCents(settings.least) ?? 0)) throw new Error('least');
  const zone = wish.kind === 'delivery' ? zoneFor(wish.address?.postcode ?? '') : null;
  if (wish.kind === 'delivery' && (!settings.deliver || !wish.address?.street || !wish.address.city || !zone)) throw new Error('area');
  if (zone && sum < zone.least) throw new Error('least');
  const fee = zone && !(zone.free && sum >= zone.free) ? zone.fee : 0;
  const total = sum + fee;
  const way = wish.way === 'place' ? null : (await waysFor(total)).find((item) => item.id === wish.way);
  if (way === undefined) throw new Error('pay');
  // Two people may want the last place at the same moment, so they are let in one after another.
  const id = await transaction(async () => {
    await holdName('meals');
    if (!(await timesFree()).some((time) => time.at === wish.at)) throw new Error('time');
    return insert('rs_orders', {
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
        rate: line.rate ?? rate,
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
  } else if (order.status === 'refunded')
    // The letter about the money comes from the shop; the kitchen only has to stop cooking.
    await run(
      "UPDATE {rs_orders} SET status = 'cancelled', changed_at = ? WHERE id = ? AND status NOT IN ('done', 'cancelled')",
      now(),
      meal.id,
    );
  else if (order.status === 'cancelled')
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
/** What may come after a state. */
const AFTER: Partial<Record<Status, Status[]>> = {
  held: ['cancelled'],
  new: ['cooking', 'ready', 'done', 'cancelled'],
  cooking: ['ready', 'done', 'cancelled'],
  ready: ['done', 'cancelled'],
};
export async function moveMeal(id: number, status: Status, reason = ''): Promise<void> {
  const meal = await findMeal(id);
  if (!meal || !(AFTER[meal.status] ?? []).includes(status)) return;
  const { changes } = await run(
    'UPDATE {rs_orders} SET status = ?, changed_at = ? WHERE id = ? AND status = ?',
    status,
    now(),
    id,
    meal.status,
  );
  if (!changes) return;
  const code = meal.data.language || mainLanguage();
  if (status === 'ready')
    await deliver(
      meal.email,
      meal.kind === 'pickup' ? t('Zamówienie czeka na odbiór', {}, code) : t('Zamówienie jest w drodze', {}, code),
      rows(meal, code),
    );
  if (status !== 'cancelled') return;
  const order = meal.data.paid && meal.order_id ? await findOrder(meal.order_id) : null;
  const back = order ? await refundOrder(order, order.total, 'Odwołane danie na wynos: zwróć klientowi {amount}.') : '';
  await deliver(
    meal.email,
    t('Nie zrealizujemy zamówienia', {}, code),
    `<p>${escapeHtml(reason || t('Przepraszamy. Zadzwoń, jeśli chcesz ustalić inny termin.', {}, code))}</p>${back ? `<p>${escapeHtml(t('Zwracamy {amount}.', { amount: back }, code))}</p>` : ''}`,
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
