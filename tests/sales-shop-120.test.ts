import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fullLines } from '../plugins/shop/cart.ts';
import { itemsOf, setStock } from '../plugins/shop/catalog.ts';
import { closeCounting, countPiece, noteCount, openCounting, shelves } from '../plugins/shop/counting.ts';
import { meetClient } from '../plugins/shop/firms.ts';
import { changeLot, lotsOf } from '../plugins/shop/lots.ts';
import { findOrder, linesOf, moveOrder, placeOrder, type Order, type Placing } from '../plugins/shop/orders.ts';
import { caseLink, caseOfLink, cartHtml, grantFor, productHtml } from '../plugins/shop/pages.ts';
import { priceOf, today } from '../plugins/shop/catalog.ts';
import { casePhoto, draftCase, findCase, sendCase, watchCases } from '../plugins/shop/cases.ts';
import { questionsOf, readAnswers } from '../plugins/shop/custom.ts';
import { sendGifts } from '../plugins/shop/vouchers.ts';
import { remindTransfers } from '../plugins/shop/again.ts';
import { choicesOf } from '../plugins/shop/variants.ts';
import { accountHtml } from '../plugins/members/pages.ts';
import { all, get, insert, now, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { option, setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, meta, savePost, type Post } from '../src/core/posts.ts';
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

const upload = async (kind: string, text: string, user: User, more: Record<string, string> = {}): Promise<URLSearchParams> => {
  const form = new FormData();
  form.append('kind', kind);
  for (const [name, value] of Object.entries(more)) form.append(name, value);
  form.append('file', new File([text], 'a.csv', { type: 'text/csv' }));
  const { to } = await screenOf('shop', 'sheets').actions.load(form, { user, params: new URLSearchParams() });
  return new URLSearchParams(to.slice(1));
};

it('makes the missing variants of a product from its properties, once', async () => {
  expect(choicesOf('S, M,L; XL + 10,50, 36,37').map((one) => [one.name, one.extra])).toEqual([
    ['S', 0],
    ['M', 0],
    ['L', 0],
    ['XL', 1050],
    ['36', 0],
    ['37', 0],
  ]);
  const post = await product('Koszulka', {
    shop_kind: 'variants',
    shop_price: '50',
    shop_code_start: 'KOSZ',
    shop_options: [
      { name: 'Rozmiar', values: 'S, XL + 10' },
      { name: 'Kolor', values: 'czarny, biały' },
    ],
    shop_variants: [{ name: 'S, czarny', price: '45', sku: 'OLD' }],
    shop_grow: true,
  });
  const items = await itemsOf(post.id);
  expect(items.map((one) => [one.name, one.price, one.sku])).toEqual([
    ['S, czarny', 4500, 'OLD'],
    ['S, biały', 5000, 'KOSZ-S-BIALY'],
    ['XL, czarny', 6000, 'KOSZ-XL-CZARNY'],
    ['XL, biały', 6000, 'KOSZ-XL-BIALY'],
  ]);
  const fields = await meta(post.id);
  expect(fields.shop_grow).toBe(false);
  // One that was removed does not come back with the next save.
  await savePost({ meta: { ...fields, shop_variants: fields.shop_variants.slice(0, 2) } }, post.id);
  expect(await itemsOf(post.id)).toHaveLength(2);
  const many = await product('Dużo', {
    shop_kind: 'variants',
    shop_options: [
      { name: 'A', values: Array.from({ length: 30 }, (_, index) => `a${index}`).join(', ') },
      { name: 'B', values: Array.from({ length: 30 }, (_, index) => `b${index}`).join(', ') },
    ],
    shop_grow: true,
  });
  expect(await itemsOf(many.id)).toHaveLength(100);
});

it('sells cheaper from a number of pieces, for everybody and for a group', async () => {
  await setOption('plugin_shop', { ...option<any>('plugin_shop', {}), groups: [{ key: 'hurt', name: 'Hurt', percent: 10 }] });
  const boss = await account('boss', 'administrator');
  const a = await product('A', {
    shop_sku: 'A1',
    shop_tiers: [
      { from: 10, price: '8' },
      { from: 20, percent: 30 },
      { from: 5, price: '12' },
    ],
  });
  const [item] = await itemsOf(a.id);
  const price = async (quantity: number, user: User | null = null): Promise<number> => {
    const url = new URL('http://localhost:4321/');
    return duringVisit({ request: new Request(url), url, user, address: '1' } as any, async () => {
      await meetClient();
      return (await fullLines({ lines: [{ item: item.id, quantity }] })).lines[0].price.now;
    }) as Promise<number>;
  };
  expect([await price(1), await price(5), await price(9), await price(10), await price(20)]).toEqual([1000, 1000, 1000, 800, 700]);
  // The same thing with two engravings is bought in that number as well.
  const two = await fullLines({
    lines: [
      { item: item.id, quantity: 6 },
      { item: item.id, quantity: 4, custom: [{ key: 'k', label: 'K', value: 'Ola' }] as any },
    ],
  });
  expect(two.lines.map((line) => line.price.now)).toEqual([800, 800]);
  const page = await productHtml(a, '/koszyk');
  expect([page.includes('od 10 szt.'), page.includes('od 20 szt.'), page.includes('od 5 szt.')]).toEqual([true, true, false]);
  // The price list of a group, from a sheet.
  const firm = await insert('shop_firms', {
    name: 'F',
    nip: '',
    street: '',
    city: '',
    group_key: 'hurt',
    credit: 0,
    days: 14,
    note: '',
    created_at: now(),
  });
  const buyer = await account('buyer', 'subscriber');
  await insert('shop_members', { firm_id: firm, user_id: buyer.id, approver: 0, most: null });
  const params = await upload(
    'tiers',
    'Kod;Grupa;Od ilu sztuk;Cena brutto\nA1;Hurt;1;8,50\nA1;hurt;50;5\nA1;;100;6,00\nA1;;1;3\nA1;Nikt;2;3\nZZ;Hurt;1;3\nA1;Hurt;3;abc\n',
    boss,
    { group: '' },
  );
  const preview = await show('shop', 'sheets', String(params), boss);
  expect([
    preview.includes('Nie ma grupy cenowej „Nikt”'),
    preview.includes('Nie ma produktu z kodem ZZ'),
    preview.includes('„abc” nie jest ceną'),
  ]).toEqual([true, true, true]);
  expect(await all('SELECT * FROM {x_shop_tiers}')).toHaveLength(0);
  await expect(press('shop', 'sheets', 'apply', { ...Object.fromEntries(params), count: 9 }, boss)).rejects.toThrow('od podglądu');
  await press('shop', 'sheets', 'apply', { ...Object.fromEntries(params), count: 3 }, boss);
  expect([await price(1, buyer), await price(50, buyer), await price(100), await price(50)]).toEqual([850, 500, 600, 700]);
  const sheet = await send('shop/tiers.csv', null, { user: boss });
  expect(sheet.body).toContain(`${item.id};A1;;A;10,00;Hurt;50;5,00`);
  // The same sheet once more changes nothing; an empty price takes the price away.
  expect(await show('shop', 'sheets', String(await upload('tiers', sheet.body, boss)), boss)).toContain('Ten plik niczego nie zmienia.');
  const gone = await upload('tiers', 'Kod;Grupa;Od ilu sztuk;Cena brutto\nA1;Hurt;50;\n', boss);
  await press('shop', 'sheets', 'apply', { ...Object.fromEntries(gone), count: 1 }, boss);
  expect(await price(50, buyer)).toBe(700);
  expect((await send('shop/tiers.csv', null, { user: buyer })).status).toBe(404);
});

it('takes the stock from a sheet without bringing back pieces sold in the meantime', async () => {
  const boss = await account('boss', 'administrator');
  const [a, b, c, d] = [
    await product('A', { shop_sku: 'A1' }),
    await product('B', { shop_ean: '5901234123457' }),
    await product('C', { shop_sku: 'C1' }),
    await product('D', { shop_sku: 'c1' }),
  ];
  const [one] = await itemsOf(a.id);
  await setStock(one.id, 10, 'hand', null);
  await changeLot({ itemId: (await itemsOf(d.id))[0].id, place: 'A', batch: '', expires: '', quantity: 3, delivery: true }, null);
  const sheet = (await send('shop/stock.csv', null, { user: boss })).body;
  expect(sheet).toContain(`${one.id};A1;;A;10;`);
  const filled = sheet.replace(`${one.id};A1;;A;10;`, `${one.id};A1;;A;10;25`).replace(/(;D;3;)/, '$17');
  await buy([[a, 4]]);
  const params = await upload('stock', filled, boss);
  const page = await show('shop', 'sheets', String(params), boss);
  expect([page.includes('<strong>21</strong>'), page.includes('rozłożone na partie')]).toEqual([true, true]);
  await press('shop', 'sheets', 'apply', { ...Object.fromEntries(params), count: 1 }, boss);
  expect((await itemsOf(a.id))[0].stock).toBe(21);
  expect(await get('SELECT reason, user_id FROM {shop_moves} WHERE item_id = ? ORDER BY id DESC', one.id)).toMatchObject({
    reason: 'sheet',
    user_id: boss.id,
  });
  // A sheet of a wholesaler: only codes and numbers.
  const theirs = await upload('stock', 'EAN,Quantity\n5901234123457,7\n,3\n', boss);
  await press('shop', 'sheets', 'apply', { ...Object.fromEntries(theirs), count: 1 }, boss);
  expect((await itemsOf(b.id))[0].stock).toBe(7);
  const twice = await show('shop', 'sheets', String(await upload('stock', 'Kod;Stan\nC1;3\nA1;-1\n', boss)), boss);
  expect([twice.includes('ma kilka produktów'), twice.includes('nie jest liczbą sztuk')]).toEqual([true, true]);
  expect(await show('shop', 'sheets', String(await upload('stock', 'Nazwa;Stan\nC;3\n', boss)), boss)).toContain('kolumnę Kod albo EAN');
  expect((await itemsOf(c.id))[0].stock).toBeNull();
});

it('counts the stock while the shop is selling and corrects only the difference', async () => {
  const boss = await account('boss', 'administrator');
  const [a, b, c] = [
    await product('A', { shop_sku: 'A1' }),
    await product('B', { shop_sku: 'B1' }),
    await product('C', { shop_sku: 'C1' }),
  ];
  const [x, y, z] = [(await itemsOf(a.id))[0].id, (await itemsOf(b.id))[0].id, (await itemsOf(c.id))[0].id];
  await setStock(x, 10, 'hand', null);
  await setStock(z, 5, 'hand', null);
  await changeLot({ itemId: y, place: 'Regał', batch: 'P1', expires: '', quantity: 6, delivery: true }, null);
  await changeLot({ itemId: y, place: 'Sklep', batch: 'P2', expires: '', quantity: 4, delivery: true }, null);
  // Two pieces are sold but still here, so the shelf holds ten.
  const order = await buy([[a, 2]]);
  const id = await openCounting('Grudzień', boss.id);
  expect((await shelves(x))[0]).toMatchObject({ stock: 8, waiting: 2 });
  for (let time = 0; time < 9; time++) await countPiece(id, 'A1', boss.id);
  await expect(countPiece(id, 'B1', boss.id)).rejects.toThrow('w kilku miejscach');
  await expect(countPiece(id, 'nic', boss.id)).rejects.toThrow('nic');
  const lots = await lotsOf(y);
  await noteCount(id, y, lots[0].id, 7, boss.id);
  await expect(press('shop', 'counting', 'note', { id, item: y, lot: lots[1].id, counted: 'dużo' }, boss)).rejects.toThrow();
  // Sold and sent after the counting: neither changes what was found.
  await buy([[a, 3]]);
  await moveOrder(await again(order), 'paid', null);
  await moveOrder(await again(order), 'sent', null);
  const page = await show('shop', 'counting', `id=${id}`, boss);
  expect(page).toContain('Policzone: 2 z 4');
  expect((await closeCounting(id, 'zero', boss.id)).changed).toBe(4);
  expect([(await itemsOf(a.id))[0].stock, (await itemsOf(b.id))[0].stock, (await itemsOf(c.id))[0].stock]).toEqual([4, 7, 0]);
  expect((await lotsOf(y)).map((lot) => lot.quantity)).toEqual([7]);
  await expect(closeCounting(id, 'leave', boss.id)).rejects.toThrow('już zamknięta');
  const protocol = await send('shop/counting.csv', null, { user: boss, query: `?id=${id}` });
  expect(protocol.body).toContain('A;A1;;;;10;9;-1');
  expect(await show('shop', 'counting', '', boss)).toContain('Zamknięta');
});

const cartOf = async (user: User): Promise<any> =>
  JSON.parse((await get('SELECT data FROM {shop_carts} WHERE user_id = ?', user.id))?.data ?? '{"lines":[]}');
it('puts an earlier order into the basket at the prices of today', async () => {
  const [ola, other] = [await account('ola', 'subscriber'), await account('other', 'subscriber')];
  const a = await product('A', { shop_custom: [{ label: 'Grawer', type: 'text', price: '5', required: true }] });
  const [b, gone] = [await product('B'), await product('C')];
  const placed = await placing(
    [
      [a, 1],
      [b, 3],
      [gone, 1],
    ],
    { userId: ola.id },
  );
  placed.lines[0].custom = [{ label: 'Grawer', value: 'Dla Oli', price: 100 }];
  const { order, token } = await placeOrder(placed);
  await savePost({ status: 'draft' }, gone.id);
  expect((await send('shop/again', { id: String(order.id) }, { user: other })).status).toBe(404);
  expect((await send('shop/again', { id: String(order.id) })).status).toBe(404);
  const back = await send('shop/again', { id: String(order.id) }, { user: ola });
  expect([back.status, back.to.includes('again=1')]).toEqual([303, true]);
  const { lines } = await cartOf(ola);
  expect(lines).toEqual([
    { item: (await itemsOf(a.id))[0].id, quantity: 1, custom: [{ label: 'Grawer', value: 'Dla Oli', price: 500 }] },
    { item: (await itemsOf(b.id))[0].id, quantity: 3 },
  ]);
  // The link of the order is enough, also without an account.
  const guest = await send('shop/again', { order: token });
  expect([guest.status, guest.cookie.includes('=')]).toEqual([303, true]);
  await togglePlugin('members', true);
  const url = new URL('http://localhost:4321/konto');
  expect(await duringVisit({ request: new Request(url), url, user: ola, address: '1' } as any, () => accountHtml())).toContain(
    'Kup ponownie',
  );
});
it('says how much is left to a free delivery', async () => {
  const ola = await account('ola', 'subscriber');
  const a = await product('A', { shop_price: '80' });
  await setOption('plugin_shop', {
    ...option<any>('plugin_shop', {}),
    shipping: [
      { name: 'Kurier', price: '15', free_from: '200' },
      { name: 'Paczkomat', price: '12', free_from: '99,50' },
      { name: 'Odbiór', kind: 'pickup', price: '0' },
    ],
  });
  await send('shop/add', { item: String((await itemsOf(a.id))[0].id), quantity: '1' }, { user: ola });
  const cart = (): Promise<string> => {
    const url = new URL('http://localhost:4321/koszyk');
    return duringVisit({ request: new Request(url), url, user: ola, address: '1' } as any, () =>
      cartHtml(option('plugin_shop', {})),
    ) as Promise<string>;
  };
  expect((await cart()).replace(/\u00a0/g, ' ')).toContain('Brakuje 19,50 zł do darmowej dostawy: Paczkomat.');
  await send('shop/add', { item: String((await itemsOf(a.id))[0].id), quantity: '1' }, { user: ola });
  expect(await cart()).not.toContain('Brakuje');
});
it('reminds once of a transfer before the order is cancelled', async () => {
  const order = await buy([[await product('A'), 1]], {
    payment: { id: 'transfer', name: 'P', about: '', text: '', fee: 0, later: false, hold: 7 * 1440 },
  });
  expect(await remindTransfers()).toBe(0);
  const at = (days: number): string => new Date(Date.now() + days * 864e5).toISOString();
  await run('UPDATE {shop_orders} SET created_at = ?, expires_at = ? WHERE id = ?', at(-5.5), at(1.5), order.id);
  await setOption('plugin_shop', { ...option<any>('plugin_shop', {}), transfer_remind: 0 });
  expect(await remindTransfers()).toBe(0);
  await setOption('plugin_shop', { ...option<any>('plugin_shop', {}), transfer_remind: 2 });
  expect([await remindTransfers(), await remindTransfers()]).toEqual([1, 0]);
  expect(sent.at(-1)).toMatchObject({ to: order.email, subject: `Zamówienie ${order.number} czeka na wpłatę` });
  expect((await again(order)).status).toBe('new');
  // A short time to pay: nobody is hurried in its first half.
  const short = await buy([[await product('B'), 1]]);
  expect(await remindTransfers()).toBe(0);
  await moveOrder(short, 'paid', null);
});

it('sends a gift card on the chosen day and shows its balance', async () => {
  await setOption('plugin_shop', { ...option<object>('plugin_shop', {}), vouchers: true });
  const card = await product('Karta', { shop_kind: 'voucher', shop_price: '100' });
  const day = today(new Date(Date.now() + 3 * 864e5));
  const form = new FormData();
  form.set('custom_to', 'jan@example.com');
  form.set('custom_day', today(new Date(Date.now() - 864e5)));
  await expect(readAnswers(questionsOf({ shop_kind: 'voucher' }), form)).rejects.toThrow('Popraw');
  form.set('custom_day', day);
  const custom = await readAnswers(questionsOf({ shop_kind: 'voucher' }), form);
  const wait = async (): Promise<Order> => {
    const input = await placing([[card, 1]]);
    input.lines = input.lines.map((line) => ({ ...line, custom, item: { ...line.item, rate: 'np' } }));
    const { order } = await placeOrder(input);
    await moveOrder(order, 'paid', null);
    return order;
  };
  const [first, second] = [await wait(), await wait()];
  await settle();
  const cards = (): Promise<any[]> => all('SELECT * FROM {shop_vouchers}');
  expect([(await cards()).length, sent.some((one) => one.to === 'jan@example.com')]).toEqual([0, false]);
  expect(await sendGifts()).toBe(0);
  // The money of the second one goes back before the day, so its card is never made.
  await moveOrder(await again(second), 'refunded', null);
  expect(await sendGifts(day)).toBe(1);
  expect(await sendGifts(day)).toBe(0);
  const [made] = await cards();
  expect([(await cards()).length, Number(made.order_id), sent.filter((one) => one.to === 'jan@example.com').length]).toEqual([
    1,
    first.id,
    1,
  ]);
  const page = await send('shop/balance', { code: ` ${made.code.toLowerCase()} ` });
  expect(page.body.replace(/\s/g, ' ')).toContain('100,00 zł');
  expect((await send('shop/balance', null)).body).not.toContain('Nie ma takiej karty');
  expect((await send('shop/balance', { code: 'KP-AAAA-AAAA-AAAA' })).body).toContain('Nie ma takiej karty');
  for (let round = 0; round < 15; round++) await send('shop/balance', { code: 'KP-AAAA-AAAA-AAAA' });
  // Somebody who guesses learns nothing more, not even about a real card.
  expect((await send('shop/balance', { code: made.code })).body).not.toContain('100,00');
});
it('takes a complaint with pictures only its customer and the staff can see', async () => {
  const cup = await product('Kubek');
  const order = await buy([[cup, 1]]);
  await moveOrder(order, 'paid', null);
  const [line] = await linesOf(order.id);
  const picture = await sharp({ create: { width: 2400, height: 600, channels: 3, background: '#a00' } })
    .jpeg()
    .toBuffer();
  const report = async (kind: string, file: File): Promise<URLSearchParams> => {
    const url = new URL('http://localhost:4321/pressa/shop/case');
    const body = new FormData();
    for (const [name, value] of Object.entries({
      case: grantFor(order.id),
      kind,
      name: 'Ola',
      email: 'ola@example.com',
      reason: 'Pęknięty',
      [`line_${line.id}`]: '1',
    }))
      body.set(name, value);
    body.append('photos', file);
    const visit = { request: new Request(url, { method: 'POST', body }), url, user: null, address: '1.1.1.1', sure: false };
    const response = await duringVisit(visit, () => pluginRoute('shop/case')!(visit));
    return new URL(response.headers.get('location')!, url).searchParams;
  };
  const good = new File([new Uint8Array(picture)], 'x.jpg');
  expect((await report('complaint', new File(['<svg onload=alert(1)>'], 'x.jpg'))).get('problem')).toBe('photos');
  const link = (await report('complaint', good)).get('confirm')!;
  const item = (await findCase(caseOfLink(link)))!;
  expect(item.data.photos).toHaveLength(1);
  const [name] = item.data.photos!;
  const seen = async (query: string, user: User | null = null): Promise<number> =>
    (await send('shop/photo', null, { query: `?name=${name}${query}`, user })).status;
  const boss = await account('boss', 'administrator');
  const other = await buy([[cup, 1]]);
  const plain = await draftCase(
    other,
    'complaint',
    {
      name: 'X',
      email: 'x@example.com',
      reason: 'x',
      wants: '',
      language: 'pl',
      pieces: new Map([[Number((await linesOf(other.id))[0].id), 1]]),
    },
    14,
  );
  expect([
    await seen(''),
    await seen(`&confirm=${encodeURIComponent(link)}`),
    await seen(`&confirm=${encodeURIComponent(caseLink(plain))}`),
    await seen(`&case=${item.id}`),
    await seen(`&case=${item.id}`, boss),
    await seen(`&case=${plain}`, boss),
  ]).toEqual([404, 200, 404, 404, 200, 404]);
  await sendCase(item.id, '');
  expect(await show('shop', 'cases', `id=${item.id}`, boss)).toContain(`photo?name=${name}&amp;case=${item.id}`);
  // A withdrawal needs no pictures, and one nobody confirms takes its files away.
  expect((await findCase(caseOfLink((await report('withdrawal', good)).get('confirm')!)))!.data.photos).toBeUndefined();
  const lost = (await findCase(caseOfLink((await report('complaint', good)).get('confirm')!)))!;
  await run('UPDATE {shop_cases} SET created_at = ? WHERE id = ?', new Date(Date.now() - 2 * 864e5).toISOString(), lost.id);
  expect(casePhoto(lost, lost.data.photos![0])).not.toBeNull();
  await watchCases();
  expect([casePhoto(lost, lost.data.photos![0]), casePhoto(item, name) === null]).toEqual([null, false]);
});
