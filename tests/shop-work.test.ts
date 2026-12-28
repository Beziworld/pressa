import { afterEach, beforeEach, expect, it } from 'vitest';
import { reportSheet } from '../plugins/shop/admin-work.ts';
import { changeCart, putInto } from '../plugins/shop/cart.ts';
import { itemsOf, priceOf, setStock, today } from '../plugins/shop/catalog.ts';
import { findOrder, linesOf, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { isPicked, pickList, pickPiece, setPicked } from '../plugins/shop/packing.ts';
import { applyPrices, planPrices, rounded, undoPrices, type PriceChange } from '../plugins/shop/prices.ts';
import { remindCarts, resumeCart, resumeMark } from '../plugins/shop/reminders.ts';
import { report } from '../plugins/shop/reports.ts';
import { get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, savePost, setMeta, type Post } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { remind: true, remind_hours: 4 });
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
const product = (title: string, more: Record<string, unknown>): Promise<Post> =>
  savePost({ type: 'product', status: 'publish', title, meta: { shop_kind: 'simple', ...more } });
const change = (more: Partial<PriceChange>): PriceChange => ({
  category: 0,
  brand: '',
  how: 'percent',
  by: 1000,
  field: 'price',
  round: 'none',
  from: '',
  to: '',
  ...more,
});

it('shows a change of prices before doing it and takes it back without losing later corrections', async () => {
  expect([rounded(1950, '99'), rounded(1940, '99'), rounded(30, '99'), rounded(1950, '00'), rounded(-5, 'none')]).toEqual([
    1999, 1899, 99, 2000, 1,
  ]);
  const [a, b] = [
    await product('A', { shop_price: '10', shop_brand: 'X' }),
    await product('B', {
      shop_kind: 'variants',
      shop_price: '20',
      shop_brand: 'Y',
      shop_variants: [{ name: 'S' }, { name: 'M', price: '30', sale_price: '25' }],
    }),
  ];
  expect((await planPrices(change({}))).map((step) => [step.title, step.variant, step.before, step.after])).toEqual([
    ['A', '', '10,00', '11,00'],
    ['B', '', '20,00', '22,00'],
    ['B', 'M', '30,00', '33,00'],
  ]);
  expect((await planPrices(change({ brand: 'x' }))).map((step) => step.title)).toEqual(['A']);
  expect((await itemsOf(a.id))[0].price).toBe(1000);
  const { id, done } = await applyPrices(change({}), 'Up', null);
  expect([done, (await itemsOf(b.id)).map((item) => item.price)]).toEqual([3, [2200, 3300]]);
  await setMeta(a.id, 'shop_price', '12');
  expect(await undoPrices(id)).toEqual({ done: 2, left: 1 });
  expect([(await meta(a.id)).shop_price, (await itemsOf(b.id)).map((item) => item.price)]).toEqual(['12', [2000, 3000]]);
  await expect(undoPrices(id)).rejects.toThrow('cofnięta');
});
it('makes a promotion from the regular price, so repeating it does not lower it again', async () => {
  const a = await product('A', { shop_price: '20' });
  const sale = change({ field: 'sale', by: -2500, from: '2020-01-01', to: '2090-01-01' });
  await applyPrices(sale, 'Sale', null);
  const [item] = await itemsOf(a.id);
  expect([item.sale_price, item.sale_to, priceOf(item).now]).toEqual([1500, '2090-01-01', 1500]);
  await expect(applyPrices(sale, 'Sale', null)).rejects.toThrow('niczego');
  // A promotion above the price is no promotion.
  expect(await planPrices(change({ field: 'sale', by: 1000 }))).toEqual([]);
  await applyPrices(change({ field: 'sale', how: 'clear', by: 0 }), 'End', null);
  expect((await itemsOf(a.id))[0].sale_price).toBeNull();
});

let keys = 0;
async function buy(things: [Post, number][], more = {}): Promise<Order> {
  const lines = await Promise.all(
    things.map(async ([post, quantity]) => {
      const [item] = await itemsOf(post.id);
      return { item, post, fields: {}, price: priceOf(item), quantity, total: priceOf(item).now * quantity, problem: '' as const };
    }),
  );
  return (
    await placeOrder({
      key: `w-${++keys}`,
      email: `buyer${keys}@example.com`,
      userId: null,
      visitor: '',
      lines,
      shipping: null,
      currency: 'PLN',
      payment: { id: 'cod', name: '', about: '', text: '', fee: 0, later: true, hold: 0 },
      data: {
        address: { name: 'Ola', street: '', postcode: '', city: '', country: 'PL' },
        phone: '',
        company: '',
        nip: '',
        note: '',
        language: 'pl',
        shippingName: '',
        paymentName: 'COD',
        paymentText: '',
        extra: [],
        consents: [],
      },
      ...more,
    })
  ).order;
}
it('counts picked pieces by code, never too many, also when two people scan at once', async () => {
  const [a, b] = [
    await product('A', { shop_price: '10', shop_ean: '5901234123457' }),
    await product('B', { shop_price: '10', shop_sku: 'B-1' }),
  ];
  const order = await buy([
    [a, 2],
    [b, 1],
  ]);
  await buy([[a, 3]]);
  expect((await pickList()).map((row) => [row.name, row.quantity, row.orders])).toEqual([
    ['A', 5, 2],
    ['B', 1, 1],
  ]);
  const scans = await Promise.allSettled(Array.from({ length: 4 }, () => pickPiece(order.id, '5901234123457', null)));
  expect(scans.filter((one) => one.status === 'fulfilled')).toHaveLength(2);
  expect((await findOrder(order.id))!.status).toBe('packing');
  await expect(pickPiece(order.id, 'nope', null)).rejects.toThrow('kodu');
  expect(await isPicked(order.id)).toBe(false);
  await setPicked(order.id, Number((await linesOf(order.id))[1].id), 9, null);
  expect([await isPicked(order.id), (await pickList()).map((row) => row.quantity)]).toEqual([true, [3]]);
  await moveOrder((await findOrder(order.id))!, 'sent', null);
  await expect(pickPiece(order.id, 'b-1', null)).rejects.toThrow('pakować');
});
it('reports what was sold, what it cost and what was given back', async () => {
  const [a, b] = [await product('A', { shop_price: '123', shop_cost: '60' }), await product('B', { shop_price: '10' })];
  const first = await buy([
    [a, 2],
    [b, 1],
  ]);
  const gone = await buy([[a, 5]]);
  await moveOrder(gone, 'cancelled', null);
  await run('UPDATE {shop_orders} SET email = ? WHERE id = ?', 'same@example.com', first.id);
  await run("UPDATE {shop_orders} SET email = 'same@example.com' WHERE id = ?", (await buy([[b, 1]])).id);
  // The cost stays as it was on the day of the sale.
  await setMeta(a.id, 'shop_cost', '100');
  const day = today();
  const data = await report(day, day);
  expect([data.orders, data.pieces, data.revenue, data.fresh, data.regular]).toEqual([2, 4, 26600, 1, 0]);
  expect([data.margin, data.costed]).toEqual([2 * (10000 - 6000), 2]);
  expect(data.products.map((row) => [row.name, row.pieces, row.margin])).toEqual([
    ['A', 2, 8000],
    ['B', 2, null],
  ]);
  expect(data.days).toEqual([{ day, revenue: 26600, orders: 2 }]);
  expect((await report('2020-01-01', '2020-01-10')).days).toHaveLength(10);
  expect(await reportSheet(day, day)).toContain('"266,00"');
});
it('reminds of a basket once, only those who asked, and opens it from the message', async () => {
  const a = await product('A', { shop_price: '10' });
  const [item] = await itemsOf(a.id);
  const request = new Request('http://localhost:4321/');
  await changeCart(request, null, (data) => ({ ...putInto(data, item.id, 2), remind: { email: 'ola@example.com', language: 'pl' } }));
  await changeCart(request, null, (data) => putInto(data, item.id, 1));
  const path = async (): Promise<string> => '/koszyk/';
  expect(await remindCarts(path)).toBe(0);
  await run('UPDATE {shop_carts} SET updated_at = ?', new Date(Date.now() - 5 * 36e5).toISOString());
  await Promise.all([remindCarts(path), remindCarts(path)]);
  expect(sent.map((message) => message.to)).toEqual(['ola@example.com']);
  const mark = /cart=([^&"]+)/.exec(sent[0].html)![1];
  const token = (await resumeCart(mark))!;
  const cart = await get<{ id: number; data: string }>('SELECT id, data FROM {shop_carts} WHERE id = ?', Number(mark.split('.')[0]));
  expect([token.length > 20, JSON.parse(cart!.data)]).toEqual([true, { lines: [{ item: item.id, quantity: 2 }] }]);
  expect(await resumeCart(resumeMark(1).replace(/^1/, '2'))).toBeNull();
  await setStock(item.id, 0, '', null);
});
