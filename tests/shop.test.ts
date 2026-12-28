import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { join, openCart } from '../plugins/shop/cart.ts';
import { findItem, itemsOf, lowestBefore, priceOf, setStock, wantedItems, type Item } from '../plugins/shop/catalog.ts';
import { isNip, percentOf, spread, taxes, taxIn, toCents } from '../plugins/shop/money.ts';
import {
  expireOrders,
  findOrder,
  linesOf,
  moveOrder,
  placeOrder,
  rateFor,
  shippingsFor,
  type Order,
  type Placing,
} from '../plugins/shop/orders.ts';
import { trapHtml } from '../src/core/antispam.ts';
import { all, count, get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { option, setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, permalink, savePost, type Post } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

const sent: Message[] = [];
let boss: User;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  boss = await account('boss', 'administrator');
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', {
    countries: 'PL, DE',
    shipping: [
      { name: 'Kurier', kind: 'courier', price: '14,99', free_from: '200', cod: true },
      { name: 'Do Niemiec', kind: 'courier', price: '50', countries: 'DE' },
    ],
    transfer: true,
    account: 'PL00 1111',
    transfer_days: 7,
    cod: true,
    cod_fee: '5',
  });
  await togglePlugin('shop', true);
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(async () => {
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const product = (title: string, meta: Record<string, unknown>): Promise<Post> =>
  savePost(
    { type: 'product', status: 'publish', title, content: '<p>About</p>', meta: { shop_kind: 'simple', shop_rate: '23', ...meta } },
    undefined,
    boss.id,
  );
const only = async (post: Post): Promise<Item> => (await itemsOf(post.id))[0];
const DATA = {
  address: { name: 'Ola', street: 'Main 1', postcode: '00-001', city: 'Warszawa', country: 'PL' },
  phone: '',
  company: '',
  nip: '',
  note: '',
  language: 'pl',
  shippingName: 'Kurier',
  paymentName: 'Przelew',
  paymentText: '',
  extra: [],
  consents: [],
};
let keys = 0;
const placing = (post: Post, item: Item, quantity: number, more: Partial<Placing> = {}): Placing => ({
  key: `key-${++keys}`,
  email: 'ola@example.com',
  userId: null,
  visitor: '',
  lines: [{ item, post, fields: {}, price: priceOf(item), quantity, total: priceOf(item).now * quantity, problem: '' }],
  shipping: null,
  payment: { id: 'transfer', name: 'Przelew', about: '', text: '', fee: 0, later: false, hold: 60 },
  data: DATA,
  currency: 'PLN',
  ...more,
});

it('counts money to the last grosz', () => {
  expect([toCents('49,99'), toCents('1 234.5'), toCents(19.99), toCents('0,005'), toCents(''), toCents('-5'), toCents('abc')]).toEqual([
    4999,
    123450,
    1999,
    1,
    null,
    null,
    null,
  ]);
  expect([taxIn(12300, '23'), taxIn(10800, '8'), taxIn(100, 'zw'), taxIn(1, '23')]).toEqual([2300, 800, 0, 0]);
  expect(percentOf(999, 15)).toBe(150);
  for (const parts of [
    [100, 100, 100],
    [1, 2, 3],
    [4999, 1],
    [0, 0],
  ]) {
    const shares = spread(100, parts);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(parts.some(Boolean) ? 100 : 0);
  }
  expect(
    taxes([
      { total: 100, rate: '23' },
      { total: 100, rate: '23' },
      { total: 50, rate: '8' },
    ]),
  ).toEqual([
    { rate: '23', gross: 200, tax: 37 },
    { rate: '8', gross: 50, tax: 4 },
  ]);
  expect([isNip('526-000-12-46'), isNip('PL5260001246'), isNip('5260001247'), isNip('123')]).toEqual([true, true, false, false]);
});
it('makes things on sale from the fields of a product and keeps their pieces', async () => {
  const post = await product('Shirt', {
    shop_kind: 'variants',
    shop_price: '50',
    shop_variants: [{ name: 'M', sku: 'S-M' }, { name: 'L', price: '60', sale_price: '55' }, { name: 'M' }],
  });
  const [m, l] = await itemsOf(post.id);
  expect([m.price, l.price, l.sale_price, (await itemsOf(post.id)).length]).toEqual([5000, 6000, 5500, 2]);
  await setStock(m.id, 4, 'Delivery', boss.id);
  await savePost({ meta: { shop_variants: [{ name: 'M', price: '45' }] } }, post.id, boss.id);
  expect(await itemsOf(post.id)).toMatchObject([{ id: m.id, price: 4500, stock: 4 }]);
  await savePost({ meta: { shop_variants: [{ name: 'M' }, { name: 'L' }] } }, post.id, boss.id);
  expect((await itemsOf(post.id)).map((item) => item.id)).toEqual([m.id, l.id]);
  expect(wantedItems({ shop_price: '' })[0].active).toBe(0);
});
it('starts and ends a promotion on the right days and knows the lowest price of 30 days', () => {
  const item = { price: 1000, sale_price: 800, sale_from: '2026-12-10', sale_to: '2026-12-20' };
  expect(['2026-12-09', '2026-12-10', '2026-12-20', '2026-12-21'].map((day) => priceOf(item, day).now)).toEqual([1000, 800, 800, 1000]);
  expect(priceOf({ ...item, sale_price: 1200 }, '2026-12-15').onSale).toBe(false);
  const at = (day: string, price: number) => ({ since: `${day}T00:00:00.000Z`, price });
  expect(
    lowestBefore(
      [at('2026-01-01', 700), at('2026-10-01', 1000), at('2026-11-20', 900), at('2026-11-25', 1100), at('2026-12-10', 800)],
      1100,
    ),
  ).toBe(900);
  // The old low price was still in force at the beginning of the 30 days.
  expect(lowestBefore([at('2026-01-01', 700), at('2026-11-20', 900), at('2026-12-10', 800)], 900)).toBe(700);
  expect(lowestBefore([at('2026-12-10', 800)], 1000)).toBe(1000);
});
it('sells the last ten pieces to exactly ten of a hundred people', async () => {
  const [first, second] = [await product('Last', { shop_price: '10' }), await product('Other', { shop_price: '3,33' })];
  const [a, b] = [await only(first), await only(second)];
  await setStock(a.id, 10, '', null);
  await setStock(b.id, 1000, '', null);
  const [one, two] = [(await findItem(a.id))!, (await findItem(b.id))!];
  const results = await Promise.allSettled(
    Array.from({ length: 100 }, (_, index) => {
      const [mine, other] = [placing(first, one, 1), placing(second, two, 3)];
      // Every second basket names the things in the other order, which is how two orders could block each other.
      return placeOrder({ ...mine, lines: index % 2 ? [...mine.lines, ...other.lines] : [...other.lines, ...mine.lines] });
    }),
  );
  const made = results.filter((result) => result.status === 'fulfilled');
  expect(made).toHaveLength(10);
  for (const result of results) if (result.status === 'rejected') expect(result.reason.message).toContain('Last');
  expect([(await findItem(a.id))!.stock, (await findItem(b.id))!.stock]).toEqual([0, 970]);
  expect(await count('SELECT COUNT(*) FROM {shop_orders}')).toBe(10);
  expect(await count('SELECT SUM(total) FROM {shop_orders}')).toBe(10 * (1000 + 999));
  expect(await count('SELECT SUM(change_by) FROM {shop_moves} WHERE item_id = ? AND order_id IS NOT NULL', a.id)).toBe(-10);
  expect(new Set((await all('SELECT number FROM {shop_orders}')).map((row) => row.number)).size).toBe(10);
}, 30_000);
it('makes one order from a form sent many times', async () => {
  const post = await product('One', { shop_price: '10' });
  await setStock((await only(post)).id, 5, '', null);
  const input = placing(post, await only(post), 1);
  const results = await Promise.all(Array.from({ length: 6 }, () => placeOrder(input)));
  expect(new Set(results.map((result) => result.order.id)).size).toBe(1);
  expect(results.filter((result) => result.fresh)).toHaveLength(1);
  expect((await only(post)).stock).toBe(4);
});
it('gives pieces back once, whoever cancels', async () => {
  const post = await product('Back', { shop_price: '10' });
  await setStock((await only(post)).id, 5, '', null);
  const { order } = await placeOrder(placing(post, await only(post), 2));
  const moved = await Promise.all(
    [moveOrder(order, 'cancelled', null), moveOrder(order, 'cancelled', null), moveOrder(order, 'paid', null)].map((work) =>
      work.catch(() => false),
    ),
  );
  expect(moved.filter(Boolean)).toHaveLength(1);
  const after = (await findOrder(order.id))!;
  expect((await only(post)).stock).toBe(after.status === 'cancelled' ? 5 : 3);
  await expect(moveOrder({ ...after, status: 'done' }, 'packing', null)).rejects.toThrow();
  const second = (await placeOrder(placing(post, await only(post), 1))).order;
  await run("UPDATE {shop_orders} SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", second.id);
  const before = (await only(post)).stock!;
  expect(await expireOrders()).toBe(1);
  expect(await expireOrders()).toBe(0);
  expect((await only(post)).stock).toBe(before + 1);
});
it('works out the delivery from the weight, the sum and the country', () => {
  expect([
    rateFor(
      [
        { upTo: 5000, price: 20 },
        { upTo: 1000, price: 10 },
      ],
      1000,
    ),
    rateFor([{ upTo: 1000, price: 10 }], 1001),
  ]).toEqual([10, null]);
  const methods = [
    { name: 'A', price: '10', free_from: '100' },
    { name: 'B', weights: '1000 = 12,50\nbad\n2000=15' },
    { name: 'C', price: '5', countries: 'de' },
    { name: '' },
  ];
  const names = (total: number, weight: number, country: string) =>
    shippingsFor(methods, { total, weight }, country, toCents).map((way) => [way.name, way.price]);
  expect(names(5000, 1500, 'PL')).toEqual([
    ['A', 1000],
    ['B', 1500],
  ]);
  expect(names(10000, 2500, 'DE')).toEqual([
    ['A', 0],
    ['C', 500],
  ]);
});

/** A browser with cookies that fills in the checkout. */
class Buyer {
  cookies = new Map<string, string>();
  async send(route: string, values: Record<string, string>, user: User | null = null): Promise<Response> {
    const form = new FormData();
    for (const [name, value] of Object.entries(values)) form.set(name, value);
    const url = new URL(`http://localhost:4321/pressa/shop/${route}`);
    const response = await pluginRoute(`shop/${route}`)!({
      request: new Request(url, { method: 'POST', body: form, headers: { cookie: this.header(), referer: 'http://localhost:4321/' } }),
      url,
      user,
      address: '10.0.0.1',
      sure: false,
    });
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      this.cookies.set(name, value);
    }
    return response;
  }
  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  async page(name: 'cart_page' | 'checkout_page', search = '', user: User | null = null): Promise<string> {
    const post = (await findPost(option<any>('plugin_shop', {})[name]))!;
    const url = new URL((await permalink(post)) + search, 'http://localhost:4321');
    return duringVisit({ request: new Request(url, { headers: { cookie: this.header() } }), url, user, address: '' }, () =>
      contentHtml(post),
    );
  }
}
const hidden = (): Record<string, string> => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 5000);
  const html = trapHtml('shop');
  clock.mockRestore();
  return Object.fromEntries([...html.matchAll(/name="(stamp|check)" value="([^"]*)"/g)].map((match) => [match[1], match[2]]));
};
const answers = (html: string, more: Record<string, string> = {}): Record<string, string> => ({
  ...hidden(),
  key: /name="key" value="([^"]+)"/.exec(html)![1],
  seen: /name="seen" value="(\d+)"/.exec(html)![1],
  language: 'pl',
  email: 'Ola@Example.com',
  phone: '600 100 200',
  name: 'Ola Nowak',
  country: 'PL',
  street: 'Main 1',
  postcode: '00-001',
  city: 'Warszawa',
  shipping: /name="shipping" value="([^"]+)"/.exec(html)?.[1] ?? '',
  payment: 'transfer',
  ...more,
});
it('leads from a product through the basket to an order, and tells both sides', async () => {
  const post = await product('Mug', { shop_price: '40', shop_low_stock: 3 });
  const item = await only(post);
  await setStock(item.id, 5, '', null);
  const buyer = new Buyer();
  expect(await buyer.page('cart_page')).toContain('Koszyk jest pusty');
  await buyer.send('add', { item: String(item.id), quantity: '2' });
  expect(buyer.cookies.get('shop_count')).toBe('2');
  expect(await buyer.page('cart_page')).toMatch(/80,00/);
  const html = await buyer.page('checkout_page');
  expect(html).toContain('Zamawiam z obowiązkiem zapłaty');
  expect((await buyer.send('order', answers(html, { postcode: 'x' }))).headers.get('location')).toContain('problem=1');
  const again = await buyer.page('checkout_page', '?problem=1');
  expect(again).toContain('00-000');
  expect(again).toContain('value="Ola Nowak"');
  const done = await buyer.send('order', answers(again));
  const link = done.headers.get('location')!;
  expect(link).toMatch(/\?order=[\w-]{43}$/);
  const [order] = await all<Order>('SELECT * FROM {shop_orders}');
  expect(order).toMatchObject({ status: 'new', email: 'ola@example.com', items_total: 8000, shipping_total: 1499, total: 9499 });
  expect(JSON.stringify(order)).not.toContain(link.split('order=')[1]);
  expect(await linesOf(order.id)).toMatchObject([{ name: 'Mug', quantity: 2, total: 8000 }]);
  const page = await buyer.page('checkout_page', `?order=${link.split('order=')[1]}`);
  expect(page).toContain('PL00 1111');
  expect(await buyer.page('checkout_page', `?order=${'x'.repeat(43)}`)).toContain('Nie ma takiego zamówienia');
  expect(await buyer.page('cart_page')).toContain('Koszyk jest pusty');
  await vi.waitFor(() =>
    expect(sent.map((message) => message.to).sort()).toEqual(['office@example.com', 'office@example.com', 'ola@example.com']),
  );
  expect(sent.some((message) => message.subject.includes('Kończą się'))).toBe(true);
});
it('refuses a changed price, a wrong delivery and payment, and a product nobody may buy', async () => {
  const post = await product('Lamp', { shop_price: '40' });
  const item = await only(post);
  const buyer = new Buyer();
  await buyer.send('add', { item: String(item.id), quantity: '1' });
  const html = await buyer.page('checkout_page');
  const way = (country: string): string =>
    new RegExp(`data-countries="${country}"><label><input type="radio" name="shipping" value="([^"]+)"`).exec(html)![1];
  for (const wrong of [
    { shipping: 'x:0' },
    { shipping: answers(html).shipping.replace(/:\d+$/, ':0') },
    { shipping: way('DE') },
    { payment: 'free' },
    { country: 'US' },
    { seen: '1' },
    { invoice: '1', company: 'A', nip: '123' },
    { email: 'x' },
    { stamp: '1' },
  ] as Record<string, string>[])
    expect((await buyer.send('order', answers(html, wrong))).headers.get('location'), JSON.stringify(wrong)).toContain('problem=1');
  await savePost({ meta: { shop_price: '45' } }, post.id, boss.id);
  expect((await buyer.send('order', answers(html))).headers.get('location')).toContain('problem=1');
  expect(await count('SELECT COUNT(*) FROM {shop_orders}')).toBe(0);
  await savePost({ status: 'draft' }, post.id, boss.id);
  expect((await buyer.send('add', { item: String(item.id), quantity: '1' })).status).toBe(422);
  expect((await new Buyer().send('add', { item: String(item.id), quantity: '-1' })).status).toBe(422);
});
it('asks for the consents a product needs and keeps their exact version', async () => {
  const terms = await savePost({ type: 'page', status: 'publish', title: 'Regulamin', content: '<p>Rule 1</p>' }, undefined, boss.id);
  await setOption('plugin_shop', { ...option<any>('plugin_shop', {}), terms_page: terms.id });
  const post = await product('Book', { shop_price: '20', shop_kind: 'digital', shop_adult: true });
  const buyer = new Buyer();
  await buyer.send('add', { item: String((await only(post)).id), quantity: '1' });
  const html = await buyer.page('checkout_page');
  expect(html).not.toContain('name="shipping"');
  expect((await buyer.send('order', answers(html, { terms: '1' }))).headers.get('location')).toContain('problem');
  expect((await buyer.send('order', answers(html, { terms: '1', digital: '1', adult: '1' }))).headers.get('location')).toContain('order=');
  const { data } = (await get('SELECT data FROM {shop_orders}'))!;
  expect(JSON.parse(data).consents.map((item: any) => [item.version.length, item.text])).toMatchObject([
    [8, expect.stringContaining('Regulamin')],
    [8, expect.any(String)],
    [8, expect.stringContaining('18')],
  ]);
  await vi.waitFor(() => expect(sent.find((message) => message.to === 'ola@example.com')?.html).toContain('Rule 1'));
});
it('keeps the basket of an account on every device and joins the one from before signing in', async () => {
  const [one, two] = [await only(await product('A', { shop_price: '1' })), await only(await product('B', { shop_price: '1' }))];
  const [phone, laptop] = [new Buyer(), new Buyer()];
  await phone.send('add', { item: String(one.id), quantity: '1' }, boss);
  await laptop.send('add', { item: String(two.id), quantity: '2' });
  const visit = (buyer: Buyer, user: User | null) => openCart(new Request('http://x', { headers: { cookie: buyer.header() } }), user);
  expect((await visit(laptop, boss))!.data.lines).toEqual([
    { item: one.id, quantity: 1 },
    { item: two.id, quantity: 2 },
  ]);
  expect((await visit(phone, boss))!.data.lines).toHaveLength(2);
  // Whoever takes the cookie of a signed-in person over without the session sees nothing.
  expect(await visit(phone, null)).toBeNull();
  expect(join([{ item: 1, quantity: 2 }], [{ item: 1, quantity: 5 }])).toEqual([{ item: 1, quantity: 5 }]);
});
it('shows the box on the page of a product only, with the price the law asks for', async () => {
  const post = await product('Chair', {
    shop_price: '100',
    shop_sale_price: '80',
    shop_unit_amount: 0.5,
    shop_unit: 'kg',
    shop_producer: 'Maker <b>',
  });
  const url = new URL(await permalink(post), 'http://localhost:4321');
  const html = await duringVisit({ request: new Request(url), url, user: null, address: '' }, () => contentHtml(post));
  expect(html).toMatch(/80,00.*100,00/s);
  expect(html).toContain('Najniższa cena z 30 dni');
  expect(html).toMatch(/160,00.*kg/s);
  expect(html).toContain('Maker &lt;b&gt;');
  expect(await contentHtml(post)).toBe('<p>About</p>');
  await savePost({ meta: { shop_members: true } }, post.id, boss.id);
  expect(await duringVisit({ request: new Request(url), url, user: null, address: '' }, () => contentHtml(post))).not.toMatch(
    /80,00|"price"/,
  );
});

it('opens an order that lacks a part of its data', async () => {
  const post = await product('Mug', { shop_price: '49,99', shop_stock: 5 });
  const { order } = await placeOrder(placing(post, await only(post), 1));
  const screen = screens().find((item) => item.plugin === 'shop' && item.slug === 'orders')!;
  const url = new URL(`http://localhost:4321/admin/x/shop/orders?id=${order.id}`);
  for (const data of [
    { address: { name: 'Ola', street: 'Main 1', postcode: '00-001', city: 'Warszawa', country: 'PL' }, language: 'pl' },
    {},
  ]) {
    await run('UPDATE {shop_orders} SET data = ? WHERE id = ?', JSON.stringify(data), order.id);
    expect(await screen.render({ url, user: boss, params: url.searchParams })).toContain('ola@example.com');
  }
});
