import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { changeCart, fullLines, putInto } from '../plugins/shop/cart.ts';
import { itemsOf, priceOf, setStock } from '../plugins/shop/catalog.ts';
import { changeLot, expireLots, lotsOf } from '../plugins/shop/lots.ts';
import { findOrder, linesOf, moveOrder, placeOrder, type Order, type Placing } from '../plugins/shop/orders.ts';
import { pickList, waitingOrders } from '../plugins/shop/packing.ts';
import { checkoutHtml, productHtml } from '../plugins/shop/pages.ts';
import { quoteCart } from '../plugins/shop/discounts.ts';
import { payBy } from '../plugins/shop/firms.ts';
import { report } from '../plugins/shop/reports.ts';
import { today } from '../plugins/shop/catalog.ts';
import { pickOf } from '../plugins/proofs/plugin.ts';
import { pricesOf } from '../plugins/estate/plugin.ts';
import { book, bookingsWhere, findBooking } from '../plugins/booking/model.ts';
import { payFor } from '../plugins/booking/money.ts';
import { iso, moment } from '../plugins/booking/time.ts';
import { findMeal, mealsWhere, moveMeal, pause, takeMeal, timesFree, zoneFor, type Wish as MealWish } from '../plugins/restaurant/model.ts';
import { orderHtml } from '../plugins/restaurant/pages.ts';
import { all, get, insert, now, run } from '../src/core/db.ts';
import { addAction, addFilter, applyFilters, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, permalink, savePost, type Post } from '../src/core/posts.ts';
import { sign, siteUrl } from '../src/core/render.ts';
import { storeFile } from '../src/core/media.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite, settle } from './setup.ts';

const PLUGINS = ['shop', 'booking', 'members', 'giving', 'restaurant', 'proofs', 'estate', 'shop-office', 'shop-markets', 'import-shop'];
const sent: Message[] = [];
/** While set, every letter fails, as it does when the mail server is down. */
let broken = false;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  broken = false;
  for (const name of PLUGINS) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('timezone', 'Europe/Warsaw');
  await setOption('admin_email', 'owner@example.com');
  await setOption('plugin_shop', { account: '11', transfer: true, points: true });
  await togglePlugin('shop', true);
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        if (broken) throw new Error('The mail server is down.');
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const product = (title: string, more: Record<string, unknown> = {}): Promise<Post> =>
  savePost({ type: 'product', status: 'publish', title, meta: { shop_kind: 'simple', shop_price: '10', ...more } });
/** Sends a form or opens an address of a plugin, as a browser would. */
async function send(
  route: string,
  fields: Record<string, string> | null,
  { user = null, cookie = '', query = '' }: { user?: User | null; cookie?: string; query?: string } = {},
): Promise<{ status: number; to: string; cookie: string; body: string }> {
  const url = new URL(`http://localhost:4321/pressa/${route}${query}`);
  const body = fields ? new FormData() : undefined;
  for (const [name, value] of Object.entries(fields ?? {})) body!.append(name, value);
  const request = new Request(url, { method: fields ? 'POST' : 'GET', body, headers: cookie ? { cookie } : {} });
  const visit = { request, url, user, address: '1.1.1.1', sure: false };
  const response = await duringVisit(visit, () => pluginRoute(route)!(visit));
  return {
    status: response.status,
    to: response.headers.get('location') ?? '',
    cookie: response.headers
      .getSetCookie()
      .map((one) => one.split(';')[0])
      .join('; '),
    body: response.status === 303 ? '' : await response.text(),
  };
}
let keys = 0;
const placing = async (things: [Post, number][], more: Partial<Placing> = {}): Promise<Placing> => ({
  key: `s-${++keys}`,
  email: `buyer${keys}@example.com`,
  userId: null,
  visitor: '',
  lines: await Promise.all(
    things.map(async ([post, quantity]) => {
      const [item] = await itemsOf(post.id);
      return { item, post, fields: {}, price: priceOf(item), quantity, total: priceOf(item).now * quantity, problem: '' as const };
    }),
  ),
  shipping: null,
  currency: 'PLN',
  payment: { id: 'transfer', name: 'Przelew', about: '', text: '', fee: 0, later: false, hold: 1440 },
  data: {
    address: { name: 'Ola', street: 'Prosta 2', postcode: '00-001', city: 'Warszawa', country: 'PL' },
    phone: '',
    company: '',
    nip: '',
    note: '',
    language: 'pl',
    shippingName: '',
    paymentName: 'Przelew',
    paymentText: '',
    extra: [],
    consents: [],
  },
  ...more,
});
const buy = async (things: [Post, number][], more: Partial<Placing> = {}): Promise<Order> =>
  (await placeOrder(await placing(things, more))).order;
const again = async (order: Order): Promise<Order> => (await findOrder(order.id))!;

it('lets a customer pay with points, and still finds points of pickup', async () => {
  const user = await account('ola', 'subscriber');
  const [item] = await itemsOf((await product('A')).id);
  const cookies = await changeCart(new Request('http://localhost:4321/'), user, (data) => putInto(data, item.id, 1));
  const cookie = cookies.map((one) => one.split(';')[0]).join('; ');
  expect((await send('shop/points', { on: '1' }, { user, cookie })).status).toBe(303);
  const read = async (): Promise<any> => JSON.parse((await get('SELECT data FROM {shop_carts} WHERE user_id = ?', user.id))!.data);
  expect((await read()).points).toBe(true);
  await send('shop/points', {}, { user, cookie });
  expect((await read()).points).toBeUndefined();
  expect((await send('shop/points', null, { query: '?by=inpost&q=krakow' })).status).toBe(404);
  await setOption('plugin_shop', { ...option('plugin_shop', {}), shipping: [{ name: 'P', kind: 'point', carrier: 'inpost' }] });
  vi.stubGlobal('fetch', async () => Response.json({ items: [] }));
  const found = await send('shop/points', null, { query: '?by=inpost&q=krakow' });
  expect([found.status, found.body]).toEqual([200, '[]']);
});

it('finishes orders with nothing to send by itself, so they do not wait among parcels', async () => {
  const loose = [{ name: 'Wizyta', sku: '', quantity: 1, total: 5000, rate: '23' }];
  const visit = await buy([], { loose });
  const goods = await buy([[await product('A'), 2]]);
  const file = await buy([[await product('Plik', { shop_kind: 'digital' }), 1]]);
  for (const one of [visit, goods, file]) await moveOrder(await again(one), 'paid', null);
  expect([(await again(visit)).status, (await again(goods)).status, (await again(file)).status]).toEqual(['done', 'paid', 'done']);
  // One left from before this rule is no parcel either.
  await run("UPDATE {shop_orders} SET status = 'paid' WHERE id = ?", visit.id);
  expect((await waitingOrders()).map((one) => one.id)).toEqual([goods.id]);
  expect((await pickList()).map((one) => one.name)).toEqual(['A']);
});
it('issues the invoice after dispatch also when there is nothing to dispatch', async () => {
  await setOption('plugin_shop', {
    ...option('plugin_shop', {}),
    invoice_when: 'sent',
    invoices: 'receipts',
    seller_name: 'Sklep Testowy',
    seller_nip: '1111111111',
    seller_street: 'Długa 1',
    seller_city: '00-001 Warszawa',
  });
  const visit = await buy([], { loose: [{ name: 'Wizyta', sku: '', quantity: 1, total: 5000, rate: '23' }] });
  await moveOrder(visit, 'paid', null);
  expect((await all('SELECT order_id FROM {shop_invoices}')).map((row) => Number(row.order_id))).toEqual([visit.id]);
});

it('says that money came only when it has come', async () => {
  const order = await buy([[await product('A'), 1]]);
  await moveOrder(order, 'paid', null);
  await settle();
  expect(sent.at(-1)!.html).toContain('Mamy Twoją płatność');
  sent.length = 0;
  // A firm that pays after the goods come has paid nothing yet, although the order goes on.
  const later = await buy([[await product('B'), 1]], {
    held: true,
    payment: { id: 'credit', name: 'Termin', about: '', text: '', fee: 0, later: true, hold: 0 },
  });
  await moveOrder(later, 'paid', null);
  await settle();
  const letter = sent.find((one) => one.to === later.email)!;
  expect([letter.html.includes('Mamy Twoją płatność'), letter.html.includes('Przyjęliśmy zamówienie')]).toEqual([false, true]);
});

it('counts in reports only what was really sold', async () => {
  const a = await product('A');
  const [good, held, back] = [await buy([[a, 1]]), await buy([[a, 1]], { held: true }), await buy([[a, 1]])];
  await moveOrder(good, 'paid', null);
  await moveOrder(back, 'paid', null);
  await moveOrder(await again(back), 'refunded', null);
  expect((await again(held)).status).toBe('held');
  const day = today();
  const sum = await report(day, day);
  expect([sum.orders, sum.revenue, sum.pieces]).toEqual([1, 1000, 1]);
});
it('opens reports with a day that does not exist', async () => {
  const user = await account('boss', 'administrator');
  const screen = screens().find((one) => one.plugin === 'shop' && one.slug === 'reports')!;
  for (const query of ['from=0000-00-00', 'from=2026-02-31&to=2026-99-99', 'from=9999-99-99&to=0000-00-00'])
    expect(await screen.render({ params: new URLSearchParams(query), user } as any)).toContain('<svg');
  expect((await send('shop/report', null, { user, query: '?from=0000-00-00&to=2026-01-01' })).status).toBe(404);
});

const bundle = async (parts: [Post, number][], title = 'Zestaw'): Promise<Post> =>
  product(title, { shop_kind: 'bundle', shop_price: '50', shop_bundle: parts.map(([post, quantity]) => ({ product: post.id, quantity })) });
it('shares the shelf between a set and its parts in one basket', async () => {
  const a = await product('A');
  const [item] = await itemsOf(a.id);
  await setStock(item.id, 3, 'hand', null);
  const [set] = await itemsOf((await bundle([[a, 2]])).id);
  const other = (await itemsOf((await bundle([[a, 1]], 'Drugi')).id))[0];
  const problems = async (lines: { item: number; quantity: number }[]): Promise<string[]> =>
    (await fullLines({ lines })).lines.map((line) => line.problem);
  expect(
    await problems([
      { item: set.id, quantity: 1 },
      { item: item.id, quantity: 1 },
    ]),
  ).toEqual(['', '']);
  expect(
    await problems([
      { item: set.id, quantity: 1 },
      { item: item.id, quantity: 2 },
    ]),
  ).toEqual(['', 'short']);
  expect(
    await problems([
      { item: item.id, quantity: 2 },
      { item: set.id, quantity: 1 },
    ]),
  ).toEqual(['', 'gone']);
  expect(
    await problems([
      { item: set.id, quantity: 1 },
      { item: other.id, quantity: 2 },
    ]),
  ).toEqual(['', 'short']);
});
it('warns about a part that runs low when a set is sold, and tells other plugins', async () => {
  const seen: any[] = [];
  addAction('shop:low' as any, (items: any) => void seen.push(items), 10, 'test');
  const a = await product('A', { shop_low_stock: 2, shop_sku: 'A-1' });
  const [item] = await itemsOf(a.id);
  await setStock(item.id, 4, 'hand', null);
  const set = await bundle([[a, 2]]);
  const [whole] = await itemsOf(set.id);
  const { lines } = await fullLines({ lines: [{ item: whole.id, quantity: 1 }] });
  await placeOrder({ ...(await placing([])), lines });
  await settle();
  expect(sent.find((one) => one.subject === 'Kończą się produkty')?.html).toContain('A: 2');
  expect(seen).toEqual([[expect.objectContaining({ item: item.id, product: a.id, title: 'A', sku: 'A-1', stock: 2, low: 2 })]]);
});

it('does not put pieces of an expired batch back on sale', async () => {
  const a = await product('A');
  const [item] = await itemsOf(a.id);
  const day = (shift: number): string => today(new Date(Date.now() + shift * 864e5));
  await setStock(item.id, 0, 'hand', null);
  await changeLot({ itemId: item.id, place: '', batch: 'X', expires: day(1), quantity: 5, delivery: true }, null);
  const order = await buy([[a, 2]]);
  await run('UPDATE {shop_lots} SET expires_on = ?', day(-1));
  await expireLots();
  await moveOrder(order, 'cancelled', null);
  expect([Number((await itemsOf(a.id))[0].stock), (await lotsOf(item.id))[0].quantity]).toEqual([0, 5]);
});

it('never keeps pages of bookings, courses and collections, whatever their address is called', async () => {
  await setOption('languages', ['pl', 'en', 'de']);
  await setOption('native_slugs', true);
  for (const name of ['booking', 'members', 'giving']) await togglePlugin(name, true);
  const kept = (path: string): Promise<boolean> => applyFilters('cache.page', true, new URL(`http://localhost:4321${path}`)) as any;
  const about = async (type: string, language = 'pl'): Promise<string> =>
    permalink(await savePost({ type, status: 'publish', title: `X ${type}`, language }));
  const paths: string[] = [];
  for (const type of ['event', 'service', 'stay', 'plan', 'course', 'lesson', 'zbiorka'])
    for (const language of ['pl', 'en', 'de']) paths.push(await about(type, language).catch(() => ''));
  for (const path of paths) expect([path, await kept(path)]).toEqual([path, false]);
  expect(new Set(paths).size).toBeGreaterThan(18);
  expect(await kept('/o-nas/')).toBe(true);
});

/** A stand-in for the operator of payments that gives money back at once. */
const refunds: { amount: number }[] = [];
async function paidOnline(order: Order): Promise<void> {
  refunds.length = 0;
  await setOption('plugin_shop', { ...option('plugin_shop', {}), stripe: true, stripe_key: encrypt('sk_test_x') });
  vi.stubGlobal('fetch', async (_: string, init: RequestInit = {}) => {
    refunds.push({ amount: Number(new URLSearchParams(String(init.body)).get('amount')) });
    return Response.json({ id: 're_1', status: 'succeeded' });
  });
  await insert('shop_payments', {
    order_id: order.id,
    operator: 'stripe',
    reference: `s${order.id}`,
    outside_id: `pi_${order.id}`,
    amount: order.total,
    refunded: 0,
    currency: 'PLN',
    status: 'paid',
    created_at: now(),
  });
}

it('counts a refund into what is left to settle after a correction, but not a refused one', async () => {
  const boss = await account('boss', 'administrator');
  const order = await buy([[await product('Kubek'), 4]]);
  await moveOrder(order, 'paid', null);
  await paidOnline(order);
  const [payment] = await all<{ id: number }>('SELECT id FROM {shop_payments} WHERE order_id = ?', order.id);
  // The order was paid with 40 and is worth 25 after the correction.
  await run(
    'UPDATE {shop_orders} SET total = 2500, items_total = 2500, data = ? WHERE id = ?',
    JSON.stringify({ ...(await again(order)).data, settled: 4000 }),
    order.id,
  );
  const working = globalThis.fetch;
  vi.stubGlobal('fetch', async () => Response.json({ id: 're_0', status: 'failed' }));
  await expect(press('shop', 'orders', 'refund', { payment: payment.id, amount: '15' }, boss)).rejects.toThrow('odrzucił');
  expect((await again(order)).data.settled).toBe(4000);
  vi.stubGlobal('fetch', working);
  await press('shop', 'orders', 'refund', { payment: payment.id, amount: '5' }, boss);
  expect((await again(order)).data.settled).toBe(3500);
  expect(await show('shop', 'orders', `id=${order.id}`, boss)).toContain('oddaj klientowi 10,00');
  await press('shop', 'orders', 'refund', { payment: payment.id, amount: '10' }, boss);
  expect((await again(order)).data.settled).toBeUndefined();
  expect(refunds).toEqual([{ amount: 500 }, { amount: 1000 }]);
});

it('frees the time of a visit when its money is given back in the shop', async () => {
  await setOption('plugin_booking', { hours: 'pn-nd 9:00-17:00' });
  await togglePlugin('booking', true);
  const post = await savePost({
    type: 'service',
    status: 'publish',
    title: 'Masaż',
    meta: { bk_minutes: 60, bk_price: '100', bk_deposit: 100, bk_hours: 'pn-nd 9:00-17:00' },
  });
  const day = today(new Date(Date.now() + 5 * 864e5));
  await insert('bk_sources', { kind: 'person', name: 'Ola', active: 1, data: JSON.stringify({ services: [post.id] }), created_at: now() });
  const {
    bookings: [one],
  } = await book({
    key: 'k1',
    post,
    start: iso(moment(`${day}T10:00`, 'Europe/Warsaw')),
    people: 1,
    name: 'Jan',
    email: 'jan@example.com',
    phone: '',
    data: { note: '', language: 'pl' },
    by: 'shop',
    ways: true,
  } as any);
  await run("UPDATE {bk_bookings} SET status = 'held' WHERE id = ?", one.id);
  await payFor([(await findBooking(one.id))!], 10000, 'transfer', '/masaz/', '23');
  const made = (await findBooking(one.id))!;
  const order = (await findOrder(made.order_id!))!;
  await moveOrder(order, 'paid', null);
  expect([(await findBooking(one.id))!.status, (await again(order)).status]).toEqual(['confirmed', 'done']);
  await settle();
  sent.length = 0;
  await moveOrder(await again(order), 'refunded', null);
  expect((await findBooking(one.id))!.status).toBe('cancelled');
  await settle();
  // The place is free again and nobody gives the money back for the second time.
  expect(await count2('bk_holds')).toBe(0);
  expect((await all("SELECT text FROM {shop_events} WHERE kind = 'note'")).filter((row) => String(row.text).includes('zwróć'))).toEqual([]);
  expect(sent.some((one_) => one_.subject.startsWith('Rezerwacja odwołana'))).toBe(true);
});
const count2 = async (table: string): Promise<number> => Number((await get(`SELECT COUNT(*) AS n FROM {${table}}`))!.n);

const dish = (title: string, more: Record<string, unknown> = {}): Promise<Post> =>
  savePost({ type: 'dish', status: 'publish', title, meta: { rs_price: '30', rs_away: true, ...more } });
let meals = 0;
const meal = async (lines: [Post, number][], more: Partial<MealWish> = {}): Promise<MealWish> => ({
  key: `meal-key-${++meals}-${'x'.repeat(20)}`,
  kind: 'pickup',
  at: (await timesFree())[0]?.at ?? '',
  name: 'Ola',
  phone: '600600600',
  email: 'ola@example.com',
  note: '',
  language: 'pl',
  way: 'place',
  wanted: lines.map(([post, quantity]) => ({ dish: post.id, portion: 0, quantity })),
  ...more,
});
const kitchen = async (more: Record<string, unknown> = {}): Promise<void> => {
  await setOption('plugin_restaurant', { hours: 'pn-nd 0:00-24:00', ...more });
  await togglePlugin('restaurant', true);
};
it('takes no more meals for one time than the kitchen can make, also from people who order together', async () => {
  await kitchen({ most: 2 });
  const soup = await dish('Zupa');
  const { at } = await meal([]);
  const tries = await Promise.all(Array.from({ length: 6 }, () => meal([[soup, 1]], { at })));
  const done = await Promise.allSettled(tries.map((one) => takeMeal(one, '/')));
  expect(done.filter((one) => one.status === 'fulfilled')).toHaveLength(2);
  expect(await count2('rs_orders')).toBe(2);
});
it('gives the money of a cancelled meal back, and stops cooking when the shop has given it back', async () => {
  await kitchen();
  const soup = await dish('Zupa', { rs_rate: '23' });
  const paidMeal = async (): Promise<[number, Order]> => {
    await takeMeal(await meal([[soup, 2]]), '/');
    const { id } = (await mealsWhere('id > 0 ORDER BY id DESC'))[0];
    const order = await buy([], { loose: [{ name: 'Zupa', sku: '', quantity: 2, total: 6000, rate: '8' }] });
    await run('UPDATE {shop_orders} SET data = ? WHERE id = ?', JSON.stringify({ ...order.data, meal: id }), order.id);
    await run("UPDATE {rs_orders} SET order_id = ?, status = 'held' WHERE id = ?", order.id, id);
    await moveOrder(await again(order), 'paid', null);
    await paidOnline(await again(order));
    return [id, await again(order)];
  };
  const [first, order] = await paidMeal();
  expect([(await findMeal(first))!.status, (await findMeal(first))!.data.paid, order.status]).toEqual(['new', true, 'done']);
  await moveMeal(first, 'cancelled', 'Zabrakło buraków.');
  expect([refunds, (await again(order)).status]).toEqual([[{ amount: 6000 }], 'refunded']);
  expect(sent.at(-1)!.html + sent.at(-2)!.html).toMatch(/Zwracamy 60,00/);
  // A finished order cannot be cooked again.
  await moveMeal(first, 'cooking');
  expect((await findMeal(first))!.status).toBe('cancelled');
  const [second, next] = await paidMeal();
  await moveOrder(next, 'refunded', null);
  expect((await findMeal(second))!.status).toBe('cancelled');
});
it('serves dishes with things added, in their hours, each with its own tax', async () => {
  await kitchen();
  const pizza = await dish('Pizza', {
    rs_rate: '5',
    rs_extras: [
      { name: 'Ser', price: '4', group: '' },
      { name: 'Czosnkowy', price: '', group: 'Sos' },
      { name: 'Ostry', price: '1,50', group: 'Sos' },
    ],
  });
  const order = async (extras: [number, number][], more = {}): Promise<unknown> =>
    takeMeal(await meal([[pizza, 2]], { extras: extras.map(([extra, quantity]) => ({ dish: pizza.id, extra, quantity })), ...more }), '/');
  await expect(order([])).rejects.toThrow('extra');
  await expect(
    order([
      [1, 1],
      [2, 1],
    ]),
  ).rejects.toThrow('extra');
  await expect(
    order([
      [1, 1],
      [0, 11],
    ]),
  ).rejects.toThrow('extra');
  await expect(
    order([
      [1, 1],
      [0, -1],
    ]),
  ).rejects.toThrow('extra');
  await order([
    [2, 1],
    [0, 1],
  ]);
  const [made] = await mealsWhere('id > 0');
  expect(made.data.lines.map((line) => [line.name, line.quantity, line.price, line.rate])).toEqual([
    ['Pizza', 2, 3000, '5'],
    ['+ Ser (Pizza)', 1, 400, '5'],
    ['+ Sos: Ostry (Pizza)', 2, 150, '5'],
  ]);
  expect(made.total).toBe(6700);
  const html = await orderHtml();
  expect(html).toContain(`name="g${pizza.id}-0"`);
  expect(html).toContain(`name="e${pizza.id}-0"`);

  const days = ['pn', 'wt', 'śr', 'cz', 'pt', 'so', 'nd'];
  vi.useFakeTimers({ now: moment('2027-01-04T10:00', 'Europe/Warsaw'), toFake: ['Date'] });
  const lunch = await dish('Lunch', { rs_hours: `${days[0]} 12:00-15:00` });
  const at = (clock: string): string => iso(moment(`2027-01-04T${clock}`, 'Europe/Warsaw'));
  await expect(takeMeal(await meal([[lunch, 1]], { at: at('16:00') }), '/')).rejects.toThrow('hours');
  await takeMeal(await meal([[lunch, 1]], { at: at('13:00') }), '/');
  await savePost({ type: 'dish', title: 'Lunch', status: 'publish', meta: { rs_price: '30', rs_hours: 'kiedyś' } }, lunch.id);
  const list = screens().find((one) => one.plugin === 'restaurant' && one.slug === 'orders')!;
  expect(await list.render({ params: new URLSearchParams(), user: null } as any)).toContain('podajemy je zawsze: Lunch.');
});
it('delivers by zones, and takes the most exact one', async () => {
  const zones = [
    { name: 'Centrum', areas: '30-0, 31-1', fee: '5', least: '', free: '50' },
    { name: 'Dalej', areas: '30, 32', fee: '15', least: '60', free: '' },
  ];
  await kitchen({ deliver: true, zones });
  expect([zoneFor('30-001')?.name, zoneFor('30-900')?.name, zoneFor('00-001')]).toEqual(['Centrum', 'Dalej', null]);
  const soup = await dish('Zupa');
  const to = async (postcode: string, quantity: number): Promise<number> => {
    await takeMeal(await meal([[soup, quantity]], { kind: 'delivery', address: { street: 'Długa 1', postcode, city: 'Kraków' } }), '/');
    return (await mealsWhere('id > 0 ORDER BY id DESC'))[0].data.fee;
  };
  expect([await to('30-001', 1), await to('31-100', 2), await to('32-100', 2)]).toEqual([500, 0, 1500]);
  await expect(to('32-100', 1)).rejects.toThrow('least');
  await expect(to('99-100', 3)).rejects.toThrow('area');
  await setOption('plugin_restaurant', { hours: 'pn-nd 0:00-24:00', deliver: true, fee: '7', areas: '' });
  expect(await to('99-100', 1)).toBe(700);
});
it('stops taking orders for a while, and works past midnight', async () => {
  vi.useFakeTimers({ now: moment('2027-01-08T23:30', 'Europe/Warsaw'), toFake: ['Date'] });
  await kitchen({ hours: 'pt 18:00-2:00', lead: 30, step: 30, ahead: 1 });
  // It is Friday; the last orders go out on Saturday.
  expect((await timesFree()).map((one) => `${one.day} ${one.clock}`)).toEqual([
    '2027-01-09 00:00',
    '2027-01-09 00:30',
    '2027-01-09 01:00',
    '2027-01-09 01:30',
    '2027-01-09 02:00',
  ]);
  vi.setSystemTime(moment('2027-01-09T00:40', 'Europe/Warsaw'));
  expect((await timesFree()).map((one) => one.clock)).toEqual(['01:30', '02:00']);
  const soup = await dish('Zupa', { rs_hours: 'pt 18:00-1:30' });
  const ready = await meal([[soup, 1]]);
  await expect(takeMeal({ ...ready, at: iso(moment('2027-01-09T02:00', 'Europe/Warsaw')) }, '/')).rejects.toThrow('hours');
  await takeMeal(ready, '/');
  await pause('30');
  expect((await timesFree()).map((one) => one.clock)).toEqual(['02:00']);
  await pause('always');
  expect(await timesFree()).toEqual([]);
  expect(await orderHtml()).toContain('Teraz nie przyjmujemy');
  await expect(takeMeal(await meal([[soup, 1]]), '/')).rejects.toThrow('pause');
  await pause('');
  expect((await timesFree()).length).toBe(2);
  await expect(pause('7')).rejects.toThrow();
});
it('shows the kitchen what to cook, and moves each order one step at a time', async () => {
  await kitchen();
  await takeMeal(await meal([[await dish('<b>Zupa'), 1]]), '/');
  const [made] = await mealsWhere('id > 0');
  const screen = screens().find((one) => one.plugin === 'restaurant' && one.slug === 'kitchen')!;
  const html = await screen.render({ params: new URLSearchParams(), user: null } as any);
  expect([html.includes('&lt;b&gt;Zupa'), html.includes(`data-meal="${made.id}"`), html.includes('nonce=')]).toEqual([true, true, true]);
  const press = async (from: string): Promise<void> => {
    const form = new FormData();
    form.set('id', String(made.id));
    form.set('from', from);
    await (screen.actions as any).move(form, {});
  };
  await press('new');
  await press('new');
  expect((await findMeal(made.id))!.status).toBe('cooking');
  await press('cooking');
  await press('ready');
  expect((await findMeal(made.id))!.status).toBe('done');
});

const screenOf = (plugin: string, slug: string): any => screens().find((one) => one.plugin === plugin && one.slug === slug)!;
const show = async (plugin: string, slug: string, query = '', user: User | null = null): Promise<string> =>
  screenOf(plugin, slug).render({ params: new URLSearchParams(query), user } as any);
const press = async (
  plugin: string,
  slug: string,
  action: string,
  fields: Record<string, string | number>,
  user: User | null = null,
): Promise<any> => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, String(value));
  return screenOf(plugin, slug).actions[action](form, { user, params: new URLSearchParams(), url: new URL('http://localhost:4321/admin') });
};
it('says when an offer has not left, and leaves it to be sent again', async () => {
  const id = await insert('shop_offers', {
    email: 'firm@example.com',
    user_id: null,
    status: 'asked',
    data: JSON.stringify({
      name: 'F',
      company: '',
      phone: '',
      message: '',
      language: 'pl',
      lines: [{ item: 1, name: 'A', quantity: 2, usual: 1000, price: 1000 }],
    }),
    valid_to: '',
    created_at: now(),
  });
  const wish = { id: String(id), price_0: '9', valid: '2099-01-01', answer: '' };
  broken = true;
  await expect(press('shop', 'offers', 'send', wish)).rejects.toThrow('nie wyszła');
  const read = async (): Promise<any> => get('SELECT status, data FROM {shop_offers} WHERE id = ?', id);
  expect([(await read()).status, JSON.parse((await read()).data).lines[0].price]).toEqual(['asked', 900]);
  broken = false;
  expect(await press('shop', 'offers', 'send', wish)).toBe('Oferta wysłana.');
  expect([(await read()).status, sent.at(-1)!.to]).toEqual(['sent', 'firm@example.com']);
});
it('names the order of a review by its number', async () => {
  const a = await product('A');
  const order = await buy([[a, 1]]);
  await insert('shop_reviews', {
    post_id: a.id,
    order_id: order.id,
    author: 'Ola',
    email: 'o@example.com',
    rating: 5,
    text: 'Dobre',
    photos: '[]',
    verified: 1,
    make_key: 'r1',
    status: 'pending',
    reply: '',
    created_at: now(),
  });
  expect(await show('shop', 'reviews')).toContain(`zamówienie ${order.number}`);
});
it('thanks for an order only while it stands', async () => {
  const { order, token } = await placeOrder(await placing([[await product('A'), 1]]));
  const read = async (): Promise<string> => {
    const url = new URL(`http://localhost:4321/x?order=${token}`);
    return duringVisit({ request: new Request(url), url, user: null, address: '1.1.1.1' }, () => checkoutHtml({}));
  };
  expect(await read()).toContain('jest przyjęte');
  await moveOrder(order, 'cancelled', null);
  const html = await read();
  expect([html.includes('jest przyjęte'), html.includes('jest anulowane')]).toEqual([false, true]);
});
it('counts days in the time zone of the shop, also just after midnight', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-31T23:30:00Z'), toFake: ['Date'] });
  const order = await buy([[await product('A'), 1]]);
  expect(order.number).toMatch(/^2027\//);
  expect(payBy(order, 7)).toBe('2027-01-08');
});
it('invites a client, takes money for more photographs and only then gives the finished ones', async () => {
  const image = async (name: string): Promise<number> =>
    (
      await storeFile(
        name,
        await sharp({ create: { width: 8, height: 8, channels: 3, background: '#a00' } })
          .jpeg()
          .toBuffer(),
        null as any,
      )
    ).id;
  const [one, two, three, done] = [await image('A.jpg'), await image('B.jpg'), await image('C.jpg'), await image('final.jpg')];
  await togglePlugin('proofs', true);
  const proof = await savePost({
    type: 'proof',
    status: 'publish',
    title: 'Ślub',
    content: '',
    meta: { pf_photos: [one, two, three], pf_limit: 1, pf_extra: '15', pf_close: true, pf_client: 'Ola' },
  });
  await expect(press('proofs', 'picks', 'invite', { id: proof.id })).rejects.toThrow('e-mail klienta');
  await expect(press('proofs', 'picks', 'invite', { id: 999 })).rejects.toThrow('Nie ma takiej galerii');
  await savePost({ meta: { pf_mail: 'ola@example.com' } }, proof.id);
  await expect(press('proofs', 'picks', 'hand', { id: proof.id })).rejects.toThrow('gotowe');
  await press('proofs', 'picks', 'invite', { id: proof.id });
  expect(sent.at(-1)).toMatchObject({ to: 'ola@example.com', subject: 'Zdjęcia do wyboru: Ślub' });
  expect([sent.at(-1)!.html.includes(proof.password!), sent.at(-1)!.html.includes('Dzień dobry, Ola!')]).toEqual([true, true]);
  const key = sign(`proof:${proof.id}:${proof.password}`);
  const id = String(proof.id);
  await send('proofs/pick', { id, key, photo: String(one), do: 'save' });
  await run(
    'UPDATE {pf_picks} SET data = ?, sent_at = ? WHERE post_id = ?',
    JSON.stringify({ ...(await pickOf(proof.id)).pick, chosen: [one, two, three] }),
    now(),
    proof.id,
  );
  const own = await permalink(proof);
  const page = async (): Promise<string> => {
    const url = new URL(siteUrl(own));
    return duringVisit({ request: new Request(url), url, user: null, address: '1.1.1.1' }, async () =>
      applyFilters('content', '', (await findPost(proof.id))!),
    );
  };
  expect(await page()).toContain('Dopłata: 30,00');
  await savePost({ meta: { pf_ready: [done] } }, proof.id);
  expect((await get('SELECT access FROM {media} WHERE id = ?', done))!.access).toBe('link');
  const files = async (query: string): Promise<number> => {
    const url = new URL(`http://localhost:4321/pressa/proofs/files?id=${id}&key=${key}${query}`);
    return (await pluginRoute('proofs/files')!({ request: new Request(url), url, user: null, address: '1.1.1.1', sure: false })).status;
  };
  expect([await files('&what=ready'), await files('')]).toEqual([403, 403]);
  await press('proofs', 'picks', 'hand', { id: proof.id });
  expect(sent.at(-1)!.html).toContain('po dopłacie');
  const pay = { id, key, way: 'transfer', name: 'Ola Nowak', email: 'ola@example.com' };
  expect((await send('proofs/pay', { ...pay, key: 'zly' })).status).toBe(403);
  expect((await send('proofs/pay', { ...pay, way: 'cod' })).to).toContain('blad=1');
  await send('proofs/pay', pay);
  await send('proofs/pay', pay);
  const { pick } = await pickOf(proof.id);
  expect([pick.orders?.length, pick.chosen.length]).toEqual([1, 3]);
  const order = (await findOrder(pick.orders![0]))!;
  expect([order.total, (await linesOf(order.id))[0].name]).toEqual([3000, 'Dodatkowe zdjęcia (2): Ślub']);
  expect(await page()).toContain(`Tytuł: ${order.number}`);
  await moveOrder(order, 'paid', null);
  expect(await files('&what=ready')).toBe(200);
  const after = await page();
  expect([after.includes('Dopłata dotarła: 30,00'), after.includes('Pobierz gotowe zdjęcia'), after.includes('pf-pay')]).toEqual([
    true,
    true,
    false,
  ]);
  expect(await show('proofs', 'picks', `?id=${id}`)).toContain('Dopłacono');
  expect(await show('proofs', 'picks')).toContain('Ola, ola@example.com');
});

it('writes down prices of an offer, sends questions to its agent and prints a card', async () => {
  await togglePlugin('people', true);
  await togglePlugin('estate', true);
  const agent = await savePost({
    type: 'person',
    status: 'publish',
    title: 'Anna Nowak',
    meta: { pe_mail: 'anna@example.com', pe_phone: '600100200' },
  });
  const offer = await savePost({
    type: 'property',
    status: 'publish',
    title: 'Dom z ogrodem',
    content: '<p>Cichy dom.</p>',
    meta: { es_price: 500000, es_area: 100, es_deal: 'sale', es_kind: 'house', es_state: 'free', es_agent: agent.id },
  });
  expect((await pricesOf(offer.id)).map((one) => Number(one.price))).toEqual([500000]);
  // An offer from before the history began keeps its old price with the day of publishing.
  await run('DELETE FROM {x_estate_prices}');
  await savePost({ published_at: '2026-01-05T10:00:00.000Z' }, offer.id);
  await run('DELETE FROM {x_estate_prices}');
  await savePost({ meta: { es_price: 480000 } }, offer.id);
  await savePost({ meta: { es_price: 470000 } }, offer.id);
  await savePost({ title: 'Dom z ogrodem' }, offer.id);
  const steps = await pricesOf(offer.id);
  expect(steps.map((one) => [Number(one.price), one.day])).toEqual([
    [500000, '2026-01-05'],
    [470000, today()],
  ]);
  const own = await permalink(offer);
  const url = new URL(siteUrl(own));
  const page = await duringVisit({ request: new Request(url), url, user: null, address: '1.1.1.1' }, async () =>
    applyFilters('content', '', (await findPost(offer.id))!),
  );
  expect([page.includes('Historia ceny'), page.includes(`/pressa/estate/card?id=${offer.id}`)]).toEqual([true, true]);
  const { doAction } = await import('../src/core/hooks.ts');
  const ask = (where: string): Promise<void> =>
    (doAction as any)('forms:sent', 'Kontakt', {
      values: [{ label: 'Pytanie', value: 'Czy jest <b>garaż</b>?' }],
      sender: 'jan@example.com',
      page: where,
    });
  await ask(url.pathname);
  await ask('/kontakt/');
  expect(sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ to: 'anna@example.com', replyTo: 'jan@example.com', subject: 'Zapytanie o ofertę: Dom z ogrodem' });
  expect(sent[0].html).toContain('&lt;b&gt;garaż');
  const card = async (id: number) => {
    const at = new URL(`http://localhost:4321/pressa/estate/card?id=${id}`);
    return pluginRoute('estate/card')!({ request: new Request(at), url: at, user: null, address: '1.1.1.1', sure: false });
  };
  const { extractText } = await import('unpdf');
  const { text } = await extractText(new Uint8Array(await (await card(offer.id)).arrayBuffer()), { mergePages: true });
  expect(['Dom z ogrodem', 'Anna Nowak', '600100200', 'Cichy dom.'].filter((one) => !text.includes(one))).toEqual([]);
  await savePost({ status: 'draft' }, offer.id);
  expect([(await card(offer.id)).status, (await card(agent.id)).status]).toEqual([404, 404]);
});

it('limits a code to so many orders of one customer, and a promotion to chosen products', async () => {
  const [mug, plate] = [await product('Kubek'), await product('Talerz')];
  await setOption('plugin_shop', {
    ...option('plugin_shop', {}),
    promos: [{ name: 'Raz', code: 'RAZ', kind: 'percent', value: '50', products: [mug.id], limit_each: 1 }],
  });
  const settings = option<any>('plugin_shop', {});
  const data = {
    lines: await Promise.all([mug, plate].map(async (one) => ({ item: (await itemsOf(one.id))[0].id, quantity: 1 }))),
    code: 'raz',
  };
  const quote = await quoteCart(data as any, settings);
  expect([quote.discount, quote.lines.map((line) => line.discount), quote.each]).toEqual([500, [500, 0], 1]);
  const with_ = { email: 'ola@example.com', code: quote.code, limit: quote.limit, each: quote.each };
  const first = await buy([[mug, 1]], with_);
  await expect(buy([[mug, 1]], with_)).rejects.toThrow('już przez Ciebie wykorzystany');
  await buy([[mug, 1]], { ...with_, email: 'jan@example.com' });
  // The same account with another address is the same customer.
  const user = await account('ola', 'subscriber');
  await buy([[mug, 1]], { ...with_, email: 'a@example.com', userId: user.id });
  await expect(buy([[mug, 1]], { ...with_, email: 'b@example.com', userId: user.id })).rejects.toThrow('już przez Ciebie');
  // An order that was let go gives the use back, and a refused one takes nothing.
  await moveOrder(first, 'cancelled', null);
  await buy([[mug, 1]], with_);
  expect(Number((await get("SELECT used FROM {shop_codes} WHERE code = 'RAZ'"))!.used)).toBe(3);
});

it('shows the legal guarantee and the label of durability on their official patterns', async () => {
  const post = await product('Pralka', { shop_brand: 'Łódzka <Pralnia>', shop_durable_years: 5, shop_durable_model: 'WM-1' });
  const page = await productHtml(post, '/koszyk');
  expect(page).toContain('Prawny obowiązek zapewnienia zgodności towaru z umową');
  expect(page).toContain(`/pressa/shop/guarantee?product=${post.id}&amp;short=1`);
  const label = await send('shop/guarantee', null, { query: `?product=${post.id}` });
  expect(label.status).toBe(200);
  expect(label.body).toContain('>5</text>');
  expect(label.body).toContain('Łódzka &lt;Pralnia&gt;');
  expect(label.body).toContain('WM-1');
  const picture = await pluginRoute('shop/guarantee')!({
    request: new Request('http://localhost:4321/pressa/shop/guarantee?language=xx'),
    url: new URL('http://localhost:4321/pressa/shop/guarantee?language=xx'),
    user: null,
    address: '1.1.1.1',
    sure: false,
  });
  expect((await sharp(Buffer.from(await picture.arrayBuffer())).metadata()).width).toBe(1186);
  // Two years are what the law gives anyway, and a file is not goods.
  for (const [title, more] of [
    ['A', { shop_brand: 'X', shop_durable_years: 2, shop_durable_model: 'M' }],
    ['B', { shop_durable_years: 5 }],
  ] as const) {
    const other = await product(title, more);
    expect(await productHtml(other, '/')).not.toContain('shop-garan"');
    expect((await send('shop/guarantee', null, { query: `?product=${other.id}` })).status).toBe(404);
  }
  expect(await productHtml(await product('Plik', { shop_kind: 'digital' }), '/')).not.toContain('shop-guarantee');
  await setOption('plugin_shop', { ...option('plugin_shop', {}), guarantee: 'off' });
  expect(await productHtml(post, '/')).not.toContain('shop-guarantee');
});

const typedOrder = (more: Record<string, string | number> = {}): Record<string, string | number> => ({
  key: `k${'x'.repeat(30)}${++keys}`,
  email: 'Phone@Example.com',
  phone: '600 100 200',
  name: 'Jan Zawiślak',
  street: 'Długa 5',
  postcode: '00-950',
  city: 'Warszawa',
  country: 'PL',
  company: 'Zawiślak sp. z o.o.',
  nip: '525-224-84-81',
  payment: 'transfer',
  ...more,
});
it('takes an order by hand, with stock, own prices, delivery and a letter', async () => {
  const boss = await account('boss', 'administrator');
  await setOption('plugin_shop', { account: '11', transfer: true, shipping: [{ name: 'Kurier', price: '15', carrier: 'dhl' }] });
  const cup = await product('Kubek', { shop_sku: 'KUB-1' });
  const [item] = await itemsOf(cup.id);
  await setStock(item.id, 5, 'hand', null);
  const html = await show('shop', 'orders', 'new=1', boss);
  const way = /<option value="(0-\w+)"/.exec(html)![1];
  const goods = await send('shop/goods', null, { user: boss, query: '?q=kub' });
  expect(JSON.parse(goods.body)).toEqual([{ label: `Kubek (KUB-1) #${item.id}`, price: 1000, stock: 5 }]);
  expect((await send('shop/goods', null, { query: '?q=kub' })).status).toBe(404);
  const fields = typedOrder({
    item_0: `Kubek (KUB-1) #${item.id}`,
    amount_0: 2,
    price_0: '8,50',
    own_0: 'Grawer',
    own_price_0: '20',
    own_rate_0: '8',
    shipping: way,
    tell: 1,
  });
  const answer = await press('shop', 'orders', 'make', fields, boss);
  const [row] = await all('SELECT id FROM {shop_orders}');
  expect(answer.to).toBe(`/admin/x/shop/orders?id=${row.id}`);
  const order = (await findOrder(Number(row.id)))!;
  expect([order.email, order.status, order.items_total, order.shipping_total, order.total]).toEqual([
    'phone@example.com',
    'new',
    3700,
    1500,
    5200,
  ]);
  expect((await itemsOf(cup.id))[0].stock).toBe(3);
  await settle();
  expect(sent.map((one) => one.to)).toEqual(['phone@example.com', 'owner@example.com']);
  // The same form again is the same order.
  await press('shop', 'orders', 'make', fields, boss);
  expect(await all('SELECT id FROM {shop_orders}')).toHaveLength(1);
  // Paid at the counter means paid at once.
  await press('shop', 'orders', 'make', typedOrder({ item_0: 'kub-1', payment: 'hand', shipping: way }), boss);
  const [paid] = await all('SELECT status, paid_at FROM {shop_orders} ORDER BY id DESC LIMIT 1');
  expect([paid.status, !!paid.paid_at]).toEqual(['paid', true]);
  for (const [more, message] of [
    [{ item_0: '' }, 'przynajmniej jeden produkt'],
    [{ item_0: 'nieznany', shipping: way }, 'nieznany'],
    [{ item_0: 'kub-1' }, 'sposób dostawy'],
    [{ item_0: 'kub-1', shipping: way, email: 'x' }, 'e-mail'],
    [{ item_0: 'kub-1', shipping: way, nip: '123' }, 'NIP'],
    [{ item_0: 'kub-1', shipping: way, amount_0: '0' }, 'liczbę sztuk'],
    [{ item_0: 'kub-1', shipping: way, amount_0: '50' }, 'zabrakło'],
  ] as [Record<string, string>, string][])
    await expect(press('shop', 'orders', 'make', typedOrder(more), boss)).rejects.toThrow(message);
  expect(await all('SELECT id FROM {shop_orders}')).toHaveLength(2);
});
it('finds orders by a name, a tax number and a parcel, and gives them as a sheet', async () => {
  const boss = await account('boss', 'administrator');
  const cup = await product('Kubek');
  const base = (await placing([[cup, 1]])).data;
  const one = await buy([[cup, 1]], {
    data: { ...base, address: { ...base.address, name: 'Jan Zawiślak' }, company: '=Firma', nip: '5252248481' },
  });
  const two = await buy([[cup, 2]]);
  await insert('shop_parcels', {
    order_id: two.id,
    carrier: 'own',
    make_key: 'p1',
    status: 'moving',
    outside_id: '',
    tracking: '620999888777',
    pickup: '',
    data: JSON.stringify({ lines: [] }),
    created_at: now(),
  });
  const numbers = async (query: string): Promise<string[]> =>
    [...(await show('shop', 'orders', query, boss)).matchAll(/<a href="\?id=(\d+)">/g)].map((found) => found[1]);
  expect(await numbers('q=zawiślak'.replace('ś', encodeURIComponent('ś')))).toEqual([String(one.id)]);
  expect(await numbers('q=525-224-84-81')).toEqual([String(one.id)]);
  expect(await numbers('q=620999888')).toEqual([String(two.id)]);
  expect(await numbers('q=nobody')).toEqual([]);
  expect(await numbers(`to=2001-01-01`)).toEqual([]);
  expect(await numbers(`from=${today()}&to=${today()}`)).toHaveLength(2);
  expect((await send('shop/orders.csv', null)).status).toBe(404);
  const sheet = (await send('shop/orders.csv', null, { user: boss, query: `?q=${encodeURIComponent('zawiślak')}` })).body
    .trim()
    .split('\r\n');
  expect(sheet).toHaveLength(2);
  expect(sheet[1]).toContain('5252248481');
  // A name that looks like a formula stays text in a spreadsheet.
  expect(sheet[1]).toContain("'=Firma");
  const rows = (await send('shop/orders.csv', null, { user: boss, query: '?rows=lines' })).body.trim().split('\r\n');
  expect(rows).toHaveLength(3);
  expect(rows[1]).toContain('Kubek');
});
it('corrects an order: pieces, prices, new things, the address and what is left to settle', async () => {
  const boss = await account('boss', 'administrator');
  const [cup, plate] = [await product('Kubek'), await product('Talerz', { shop_price: '30' })];
  const [cupItem, plateItem] = [(await itemsOf(cup.id))[0], (await itemsOf(plate.id))[0]];
  await setStock(cupItem.id, 10, 'hand', null);
  await setStock(plateItem.id, 2, 'hand', null);
  const order = await buy([[cup, 4]]);
  await moveOrder(order, 'paid', null);
  const [line] = await linesOf(order.id);
  const fields = async (more: Record<string, string | number>): Promise<Record<string, string | number>> => ({
    id: order.id,
    seen: (await again(order)).updated_at,
    email: 'new@example.com',
    phone: '1',
    name: 'Ola Nowa',
    street: 'Nowa 1',
    postcode: '00-002',
    city: 'Warszawa',
    country: 'PL',
    [`line_${line.id}`]: 4,
    [`cost_${line.id}`]: '10,00',
    shipping_price: '0',
    ...more,
  });
  expect(await show('shop', 'orders', `id=${order.id}&edit=1`, boss)).toContain(`name="line_${line.id}"`);
  const old = await fields({});
  await press(
    'shop',
    'orders',
    'correct',
    await fields({ [`line_${line.id}`]: 1, item_0: `Talerz #${plateItem.id}`, amount_0: 2, tell: 1 }),
    boss,
  );
  let fresh = await again(order);
  expect([fresh.items_total, fresh.total, fresh.email, fresh.data.address.name, fresh.data.settled]).toEqual([
    7000,
    7000,
    'new@example.com',
    'Ola Nowa',
    4000,
  ]);
  expect([(await itemsOf(cup.id))[0].stock, (await itemsOf(plate.id))[0].stock]).toEqual([9, 0]);
  await settle();
  expect(sent.at(-1)!.subject).toContain('Zmiana w zamówieniu');
  expect(await show('shop', 'orders', `id=${order.id}`, boss)).toContain('dopłacić 30,00');
  // Somebody else has changed it in the meantime.
  await expect(press('shop', 'orders', 'correct', old, boss)).rejects.toThrow('przed chwilą');
  // More than there is on the shelf changes nothing at all.
  await expect(
    press('shop', 'orders', 'correct', await fields({ [`line_${line.id}`]: 3, item_0: `Talerz #${plateItem.id}` }), boss),
  ).rejects.toThrow('Nie ma tylu sztuk');
  expect([(await itemsOf(cup.id))[0].stock, (await again(order)).total]).toEqual([9, 7000]);
  const plateLine = (await linesOf(order.id)).find((one) => one.name === 'Talerz')!;
  await press(
    'shop',
    'orders',
    'correct',
    await fields({ [`line_${line.id}`]: 0, [`line_${plateLine.id}`]: 1, [`cost_${plateLine.id}`]: '25' }),
    boss,
  );
  fresh = await again(order);
  expect([fresh.total, (await linesOf(order.id)).length, (await itemsOf(cup.id))[0].stock, (await itemsOf(plate.id))[0].stock]).toEqual([
    2500, 1, 10, 1,
  ]);
  expect(await show('shop', 'orders', `id=${order.id}`, boss)).toContain('oddaj klientowi 15,00');
  await press('shop', 'orders', 'squared', { id: order.id }, boss);
  expect((await again(order)).data.settled).toBeUndefined();
  await expect(
    press('shop', 'orders', 'correct', await fields({ [`line_${plateLine.id}`]: 0, [`line_${line.id}`]: 0 }), boss),
  ).rejects.toThrow('Anuluj');
  // Cancelling gives back exactly what is still outside.
  await moveOrder(await again(order), 'cancelled', null);
  expect([(await itemsOf(cup.id))[0].stock, (await itemsOf(plate.id))[0].stock]).toEqual([10, 2]);
});
it('keeps the contents of an order that is sent or belongs to something else, and changes only the customer', async () => {
  const boss = await account('boss', 'administrator');
  const order = await buy([[await product('A'), 2]]);
  await moveOrder(order, 'paid', null);
  await moveOrder(await again(order), 'sent', null);
  const [line] = await linesOf(order.id);
  const fields = async (quantity: number): Promise<Record<string, string | number>> => ({
    id: order.id,
    seen: (await again(order)).updated_at,
    email: 'a@example.com',
    name: 'Ala',
    [`line_${line.id}`]: quantity,
    [`cost_${line.id}`]: '10',
  });
  await expect(press('shop', 'orders', 'correct', await fields(1), boss)).rejects.toThrow('zamknięte albo wysłane');
  await press('shop', 'orders', 'correct', await fields(2), boss);
  expect((await again(order)).email).toBe('a@example.com');
  expect(await show('shop', 'orders', `id=${order.id}&edit=1`, boss)).not.toContain(`name="line_${line.id}"`);
});
it('changes many orders at once and names those that could not be changed', async () => {
  const boss = await account('boss', 'administrator');
  const thing = await product('A');
  const [one, two] = [await buy([[thing, 1]]), await buy([[thing, 1]])];
  await moveOrder(two, 'paid', null);
  const form = new FormData();
  form.set('status', 'packing');
  for (const order of [one, two]) form.append('ids[]', String(order.id));
  const said = await screenOf('shop', 'orders').actions.many(form, { user: boss });
  expect(said).toContain('Zmienione zamówienia: 1.');
  expect(said).toContain(one.number);
  expect([(await again(one)).status, (await again(two)).status]).toEqual(['new', 'packing']);
  await expect(screenOf('shop', 'orders').actions.many(new FormData(), { user: boss })).rejects.toThrow('Wybierz nowy stan');
  // Without a carrier nothing is ordered, and there are no labels to give.
  expect(await screenOf('shop', 'orders').actions.packMany(form, { user: boss })).toContain('Nadane paczki: 0.');
  expect((await send('shop/labels', null, { user: boss, query: `?ids[]=${two.id}` })).status).toBe(404);
  expect((await send('shop/labels', null, { query: `?ids[]=${two.id}` })).status).toBe(404);
});
