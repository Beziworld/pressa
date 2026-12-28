import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { consent, findCodes, readCodes, sendOffer } from '../plugins/shop/firm-pages.ts';
import { askVies } from '../plugins/shop/lookup.ts';
import {
  clientOf,
  creditLeft,
  debtOf,
  findFirm,
  findQuotation,
  meetClient,
  needsConsent,
  overdue,
  priceNow,
  remindDebts,
  saveFirm,
  saveMember,
} from '../plugins/shop/firms.ts';
import { firmOf, splitAddress, townsOf } from '../plugins/shop/lookup.ts';
import { changeCart, fullLines, putInto, type CartData } from '../plugins/shop/cart.ts';
import { itemsOf } from '../plugins/shop/catalog.ts';
import { quoteCart } from '../plugins/shop/discounts.ts';
import { findOrder, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { get, insert, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { option, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost, type Post } from '../src/core/posts.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { groups: [{ key: 'hurt', name: 'H', percent: '10', net: true }], quotes: true, account: '11' });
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
  vi.unstubAllGlobals();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const product = async (title: string, more: Record<string, unknown> = {}): Promise<{ post: Post; item: number }> => {
  const post = await savePost({ type: 'product', status: 'publish', title, meta: { shop_kind: 'simple', shop_price: '100', ...more } });
  return { post, item: (await itemsOf(post.id))[0].id };
};
const person = async (login: string): Promise<User> =>
  (await findUser(await saveUser({ login, email: `${login}@example.com`, name: login, password: 'zielony-traktor-7', role: 'editor' })))!;
const as = <T>(user: User | null, work: () => Promise<T>): Promise<T> => {
  const url = new URL('http://localhost:4321/');
  return duringVisit({ request: new Request(url), url, user, address: '10.0.0.9' } as Parameters<typeof duringVisit>[0], async () => {
    await meetClient();
    return work();
  }) as Promise<T>;
};
const lines = (...list: [number, number][]): CartData => ({ lines: list.map(([item, quantity]) => ({ item, quantity })) });
let keys = 0;
async function buy(
  user: User,
  data: CartData,
  firmId: number,
  payment = 'credit',
  held = false,
  known?: Awaited<ReturnType<typeof quoteCart>>,
): Promise<Order> {
  const quote = known ?? (await as(user, () => quoteCart(data, option<any>('plugin_shop', {}), user.id)));
  return (
    await placeOrder({
      key: `f-${++keys}`,
      email: user.email,
      userId: user.id,
      visitor: '',
      lines: quote.lines,
      shipping: null,
      currency: 'PLN',
      firmId,
      held,
      offerId: quote.offer || undefined,
      payment: { id: payment, name: '', about: '', text: '', fee: 0, later: payment !== 'transfer', hold: payment === 'transfer' ? 60 : 0 },
      data: {
        address: { name: 'O', street: '', postcode: '', city: '', country: 'PL' },
        phone: '',
        company: '',
        nip: '',
        note: '',
        language: 'pl',
        shippingName: '',
        paymentName: '',
        paymentText: '',
        extra: [],
        consents: [],
      },
    })
  ).order;
}

it('knows towns of postcodes and takes addresses from registers apart', async () => {
  expect(await townsOf('00-002')).toEqual(['Warszawa']);
  expect((await townsOf('05500')).includes('Piaseczno')).toBe(true);
  expect([await townsOf('99-99'), await townsOf('00-000')]).toEqual([[], []]);
  expect(splitAddress('ŚWIĘTOKRZYSKA 12\n00-916 WARSZAWA')).toEqual({ street: 'ŚWIĘTOKRZYSKA 12', postcode: '00-916', city: 'WARSZAWA' });
});
it('asks registers for a company, one after another, and only once a day', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (address: string) => {
    const { host } = new URL(address);
    asked.push(host);
    if (host.startsWith('wl-api')) throw new TypeError('down');
    return Response.json({ isValid: true, userError: 'VALID', name: 'ZAŻÓŁĆ SP. Z O.O.', address: 'DŁUGA 5/7\n00-001 WARSZAWA' });
  });
  expect(await firmOf('526-025-02-74')).toMatchObject({
    name: 'Zażółć sp. z o.o.',
    street: 'Długa 5/7',
    postcode: '00-001',
    city: 'Warszawa',
  });
  await firmOf('5260250274');
  expect([asked, await firmOf('1234567890')]).toEqual([['wl-api.mf.gov.pl', 'ec.europa.eu'], null]);
  vi.stubGlobal('fetch', async () => Response.json({ isValid: false, userError: 'MS_UNAVAILABLE' }));
  await expect(askVies('DE', 'DE1')).rejects.toThrow('UNAVAILABLE');
  vi.stubGlobal('fetch', async () => Response.json({ isValid: false, userError: 'INVALID' }));
  expect(await askVies('DE', 'DE1')).toBeNull();
});
it('shows a firm its own prices, and nobody else', async () => {
  const [{ item: a }, { item: b }, { item: c }] = [await product('A'), await product('B'), await product('C', { shop_sale_price: '50' })];
  const anna = await person('anna');
  const firm = await saveFirm({ name: 'F', nip: '', street: '', city: '', group_key: 'hurt', credit: 0, days: 14, note: '' });
  await saveMember(firm, anna.id, false, null);
  await insert('shop_group_prices', { group_key: 'hurt', item_id: b, price: 7000 });
  const price = async (user: User | null, item: number): Promise<number> =>
    as(user, async () => (await fullLines(lines([item, 1]))).lines[0].price.now);
  expect([await price(anna, a), await price(anna, b), await price(anna, c), await price(null, b)]).toEqual([9000, 7000, 5000, 10000]);
  await run('DELETE FROM {shop_members}');
  expect(await price(anna, b)).toBe(10000);
  expect(priceNow((await itemsOf((await product('D')).post.id))[0]).now).toBe(10000);
});
it('keeps a firm within its credit, counts what it owes and reminds after the time', async () => {
  const [{ item }, anna] = [await product('A'), await person('anna')];
  const firm = await saveFirm({ name: 'F', nip: '', street: '', city: '', group_key: '', credit: 25000, days: 14, note: '' });
  await saveMember(firm, anna.id, false, null);
  const order = await buy(anna, lines([item, 2]), firm);
  expect([order.status, order.paid_at, await debtOf(firm), await creditLeft((await findFirm(firm))!)]).toEqual(['paid', null, 20000, 5000]);
  await moveOrder(order, 'packing', null);
  await moveOrder((await findOrder(order.id))!, 'paid', null);
  await moveOrder((await findOrder(order.id))!, 'done', null);
  // Sending goods and closing an order does not mean that the money has come.
  expect([(await findOrder(order.id))!.paid_at, await overdue()]).toEqual([null, []]);
  await run('UPDATE {shop_orders} SET created_at = ? WHERE id = ?', new Date(Date.now() - 15 * 864e5).toISOString(), order.id);
  expect([(await overdue()).length, await remindDebts(), sent.at(-1)!.to]).toEqual([1, 1, 'anna@example.com']);
  await run('UPDATE {shop_orders} SET paid_at = ? WHERE id = ?', new Date().toISOString(), order.id);
  expect([await debtOf(firm), await overdue()]).toEqual([0, []]);
});
it('waits for the consent of somebody else in the firm above a limit', async () => {
  const [{ item, post }, anna, boss, stranger] = [await product('A'), await person('anna'), await person('boss'), await person('stranger')];
  const firm = await saveFirm({ name: 'F', nip: '', street: '', city: '', group_key: '', credit: 0, days: 14, note: '' });
  await saveMember(firm, anna.id, false, 15000);
  expect(await needsConsent(await clientOf(anna.id), 20000)).toBe(false);
  await saveMember(firm, boss.id, true, null);
  expect([
    await needsConsent(await clientOf(anna.id), 20000),
    await needsConsent(await clientOf(anna.id), 15000),
    await needsConsent(await clientOf(boss.id), 99999),
  ]).toEqual([true, false, false]);
  const order = await buy(anna, lines([item, 2]), firm, 'transfer', true);
  expect([order.status, sent.filter((message) => message.to === 'boss@example.com').length]).toEqual(['held', 1]);
  const decide = async (user: User): Promise<number> => {
    const form = new FormData();
    form.set('order', String(order.id));
    form.set('yes', '1');
    const url = new URL('http://localhost:4321/pressa/shop/consent');
    return (
      await pluginRoute('shop/consent')!({ request: new Request(url, { method: 'POST', body: form }), url, user, address: '', sure: false })
    ).status;
  };
  expect([await decide(stranger), await decide(anna), (await findOrder(order.id))!.status]).toEqual([403, 403, 'held']);
  expect(await decide(boss)).toBe(303);
  const agreed = (await findOrder(order.id))!;
  expect([agreed.status, agreed.paid_at, !!agreed.expires_at]).toEqual(['new', null, true]);
  await expect(consent(agreed, true, boss.id)).rejects.toThrow('nie czeka');
  void post;
});
it('makes an offer whose prices hold only for exactly what it was made for, and only once', async () => {
  const [{ item: a }, { item: b }, anna] = [await product('A'), await product('B'), await person('anna')];
  const id = await insert('shop_offers', {
    email: 'x@example.com',
    user_id: null,
    status: 'asked',
    data: JSON.stringify({
      name: 'X',
      company: '',
      phone: '',
      message: '',
      language: 'pl',
      lines: [{ item: a, name: 'A', quantity: 10, usual: 10000, price: 10000 }],
    }),
    valid_to: '',
    created_at: new Date().toISOString(),
  });
  const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  await expect(sendOffer(id, [0], day, '')).rejects.toThrow('cenę');
  await expect(sendOffer(id, [6000], '2020-01-01', '')).rejects.toThrow('dzień');
  await sendOffer(id, [6000], day, 'Hello');
  expect(sent.at(-1)!.html).toContain('/pressa/shop/offer?take=');
  const settings = option<any>('plugin_shop', {});
  expect((await quoteCart({ ...lines([a, 10]), offer: id }, settings)).total).toBe(60000);
  for (const data of [lines([a, 9]), lines([a, 10], [b, 1])]) expect((await quoteCart({ ...data, offer: id }, settings)).offer).toBe(0);
  // Both orders start from the same summary, as two people who have it open; the form itself refuses a total that has changed.
  const data = { ...lines([a, 10]), offer: id };
  const known = await as(anna, () => quoteCart(data, settings, anna.id));
  const results = await Promise.allSettled([1, 2].map(() => buy(anna, data, 0, 'credit', false, known)));
  expect([results.filter((one) => one.status === 'fulfilled').length, (await findQuotation(id))!.status]).toEqual([1, 'used']);
  expect((await quoteCart({ ...lines([a, 10]), offer: id }, settings)).total).toBe(100000);
});
it('takes codes from a sheet and minds the smallest number of pieces', async () => {
  const { item } = await product('A', { shop_sku: 'ABC 1', shop_ean: '5901234123457', shop_min: 6, shop_step: 6 });
  await product('Secret', { shop_sku: 'S', shop_members: true });
  expect(readCodes('ABC 1; 12\n5901234123457\t3\n\nS')).toEqual([
    { code: 'ABC 1', quantity: 12 },
    { code: '5901234123457', quantity: 3 },
    { code: 'S', quantity: 1 },
  ]);
  expect(await findCodes(readCodes('abc 1 12\nS\nnope 2'), false)).toEqual({ found: [{ item, quantity: 12 }], missing: ['S', 'nope'] });
  expect(await Promise.all([3, 6, 8, 12].map(async (quantity) => (await fullLines(lines([item, quantity]))).lines[0].problem))).toEqual([
    'few',
    '',
    'few',
    '',
  ]);
  await changeCart(new Request('http://localhost:4321/'), null, (data) => putInto(data, item, 6));
  expect(Number((await get('SELECT COUNT(*) AS n FROM {shop_carts}'))!.n)).toBe(1);
});
