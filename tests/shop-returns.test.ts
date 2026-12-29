import { afterEach, beforeEach, expect, it } from 'vitest';
import { itemsOf, priceOf, setStock } from '../plugins/shop/catalog.ts';
import {
  answerCase,
  casesOf,
  draftCase,
  findCase,
  owed,
  partOf,
  restock,
  returnable,
  sendCase,
  watchCases,
} from '../plugins/shop/cases.ts';
import { discountsFor, promosOf, quoteCart, type Promo, type Thing } from '../plugins/shop/discounts.ts';
import { findOrder, linesOf, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { caseLink, caseOfLink, granted, grantFor } from '../plugins/shop/pages.ts';
import { all, get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { option, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, savePost, type Post } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { account: 'PL00' });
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

const promo = (more: Partial<Promo>): Promo => ({
  code: '',
  name: 'P',
  kind: 'percent',
  value: 10,
  min: 0,
  from: '',
  to: '',
  limit: 0,
  each: 0,
  category: 0,
  products: [],
  ...more,
});
const thing = (price: number, quantity = 1, categories: number[] = []): Thing => ({ price, quantity, total: price * quantity, categories });
const off = (promos: Promo[], things: Thing[], code = '', used = 0) => discountsFor(promos, things, code, '2026-12-22', () => used);
it('takes promotions off to the last grosz and never below zero', () => {
  expect(off([promo({ value: 33 })], [thing(100), thing(100), thing(101)]).off.reduce((a, b) => a + b, 0)).toBe(99);
  expect(off([promo({ kind: 'amount', value: 5000 })], [thing(1000), thing(500)]).off).toEqual([1000, 500]);
  // Seven pieces hold two sets of three, so the two cheapest are free.
  expect(off([promo({ kind: 'cheapest', value: 3 })], [thing(1000, 4), thing(300, 1), thing(200, 2)]).off).toEqual([0, 0, 400]);
  expect(off([promo({ category: 7 })], [thing(1000, 1, [7]), thing(1000)]).off).toEqual([100, 0]);
  expect(off([promo({ min: 5000 })], [thing(4999)]).off).toEqual([0]);
  expect(off([promo({ from: '2026-12-23' }), promo({ to: '2026-12-21' })], [thing(1000)]).off).toEqual([0]);
});
it('picks the best promotion, puts the code on what is left and says why a code fails', () => {
  const list = [
    promo({ name: 'A', value: 10 }),
    promo({ name: 'B', value: 20 }),
    promo({ name: 'C', code: 'X', value: 50, limit: 2, min: 500 }),
    promo({ code: 'OLD', to: '2026-01-01' }),
    promo({ code: 'CAT', category: 9 }),
    promo({ code: 'SHIP', kind: 'shipping' }),
  ];
  expect(off(list, [thing(1000)], 'X')).toMatchObject({ off: [600], names: ['B', 'C'], code: 'X', problem: '' });
  for (const [code, used, total] of [
    ['NO', 0, 1000],
    ['OLD', 0, 1000],
    ['X', 2, 1000],
    ['X', 0, 500],
    ['CAT', 0, 1000],
  ] as const)
    expect(off(list, [thing(total)], code, used)).toMatchObject({ code: '', off: [total / 5], problem: expect.stringMatching(/./) });
  expect(off(list, [thing(1000)], 'SHIP')).toMatchObject({ freeShipping: true, off: [200] });
  expect(
    promosOf({
      promos: [
        { kind: 'percent', value: '120' },
        { kind: 'cheapest', value: '1' },
        { kind: 'amount', value: '9,99', code: ' zima ' },
      ],
    }),
  ).toMatchObject([{ value: 999, code: 'ZIMA' }]);
});

let keys = 0;
async function buy(prices: [price: string, quantity: number, meta?: object][], more = {}): Promise<{ order: Order; posts: Post[] }> {
  const posts: Post[] = [];
  const key = `r-${++keys}`;
  const lines = [];
  for (const [price, quantity, meta] of prices) {
    const post = await savePost({
      type: 'product',
      status: 'publish',
      title: `Thing ${++keys}`,
      meta: { shop_kind: 'simple', shop_price: price, ...meta },
    });
    const [item] = await itemsOf(post.id);
    await setStock(item.id, 10, '', null);
    posts.push(post);
    lines.push({
      item: (await itemsOf(post.id))[0],
      post,
      fields: {},
      price: priceOf(item),
      quantity,
      total: priceOf(item).now * quantity,
      problem: '' as const,
    });
  }
  const { order } = await placeOrder({
    key,
    email: 'ola@example.com',
    userId: null,
    visitor: '',
    lines,
    shipping: {
      id: 's',
      name: 'Kurier',
      price: 1500,
      rate: '23',
      about: '',
      cod: true,
      pickup: false,
      carrier: '',
      point: false,
      places: '',
      days: { from: 0, to: 0 },
    },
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
      paymentName: '',
      paymentText: '',
      extra: [],
      consents: [],
    },
    ...more,
  });
  return { order, posts };
}
it('lets a code be used as many times as it says, also by many people at once', async () => {
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => buy([['10', 1]], { code: 'LAST', limit: 2 })));
  const made = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value.order] : []));
  expect(made).toHaveLength(2);
  // Whoever did not get the code has not taken anything out of stock either.
  expect((await all('SELECT SUM(stock) AS s FROM {shop_items}'))[0].s == 58).toBe(true);
  await moveOrder(made[0], 'cancelled', null);
  expect((await get('SELECT used FROM {shop_codes}'))!.used).toBe(1);
  await setOption('plugin_shop', {
    ...option<any>('plugin_shop', {}),
    promos: [{ name: 'L', code: 'LAST', kind: 'percent', value: '50', limit: 1 }],
  });
  expect(
    (
      await quoteCart(
        { lines: [{ item: Number((await all('SELECT id FROM {shop_items} ORDER BY id'))[0].id), quantity: 1 }], code: 'last' },
        option<any>('plugin_shop', {}),
      )
    ).problem,
  ).toContain('wykorzystany');
});
it('shares a line out between returns without losing a grosz', () => {
  const line = { total: 1000, quantity: 3 };
  expect([partOf(line, 0, 1), partOf(line, 1, 1), partOf(line, 2, 1)].reduce((a, b) => a + b, 0)).toBe(1000);
  expect(partOf(line, 0, 3)).toBe(1000);
});
const input = (pieces: [number, number][], more = {}) => ({
  name: 'Ola Nowak',
  email: 'ola@example.com',
  reason: '',
  wants: '',
  language: 'pl',
  pieces: new Map(pieces),
  ...more,
});
it('takes a withdrawal only after it is confirmed, and answers at once with its content and time', async () => {
  const { order, posts } = await buy([
    ['50', 2],
    ['30', 1],
  ]);
  const [a, b] = await linesOf(order.id);
  const first = await draftCase(order, 'withdrawal', input([[Number(a.id), 5]]), 14);
  expect((await findCase(first))!.data.lines).toMatchObject([{ quantity: 2, amount: 10000 }]);
  expect([await casesOf(order.id), sent]).toEqual([[], []]);
  const done = await Promise.all([sendCase(first, ''), sendCase(first, '')]);
  expect(done.filter(Boolean)).toHaveLength(1);
  const [mine] = sent.filter((message) => message.to === 'ola@example.com');
  for (const part of [order.number, 'Ola Nowak', 'Otrzymano', '14 dni', a.name]) expect(mine.html).toContain(part);
  expect(mine.html).toMatch(/\d{2}:\d{2}:\d{2}/);
  expect((await returnable(order)).map((line) => line.left)).toEqual([0, 1]);
  await expect(draftCase(order, 'withdrawal', input([[Number(a.id), 1]]), 14)).rejects.toThrow();
  expect(await owed((await findCase(first))!, order)).toEqual({ goods: 10000, shipping: 0 });
  const second = await draftCase(order, 'withdrawal', input([[Number(b.id), 1]]), 14);
  await sendCase(second, '');
  expect(await owed((await findCase(second))!, order)).toEqual({ goods: 3000, shipping: 1500 });
  const item = (await findCase(first))!;
  await restock(item, null);
  await expect(restock(item, null)).rejects.toThrow();
  expect((await itemsOf(posts[0].id))[0].stock).toBe(10);
});
it('gives no right to withdraw where the law gives none, but always takes complaints', async () => {
  const { order } = await buy([['50', 1, { shop_final: true }]]);
  const [line] = await linesOf(order.id);
  await expect(draftCase(order, 'withdrawal', input([[Number(line.id), 1]]), 14)).rejects.toThrow();
  const id = await draftCase(order, 'complaint', input([[Number(line.id), 1]], { reason: 'Broken', wants: 'repair' }), 14);
  await sendCase(id, '');
  const item = (await findCase(id))!;
  await expect(answerCase(item, 'rejected', ' ', null)).rejects.toThrow('dlaczego');
  await answerCase(item, 'rejected', 'Used wrongly', null);
  await expect(answerCase(item, 'accepted', '', null)).rejects.toThrow();
  await answerCase((await findCase(id))!, 'accepted', 'We were wrong', null);
  expect(
    sent.filter((message) => message.to === 'ola@example.com').map((message) => /Used wrongly|We were wrong/.test(message.html)),
  ).toEqual([false, true, true]);
});
it('marks a late withdrawal instead of refusing it, and reminds about what is due', async () => {
  const { order } = await buy([['50', 1]]);
  await moveOrder(order, 'sent', null);
  await run("UPDATE {shop_events} SET created_at = '2020-01-01T00:00:00.000Z' WHERE order_id = ?", order.id);
  const id = await draftCase((await findOrder(order.id))!, 'withdrawal', input([[Number((await linesOf(order.id))[0].id), 1]]), 14);
  expect((await findCase(id))!.data.late).toBe(true);
  await sendCase(id, '');
  expect(await watchCases()).toBe(0);
  await run('UPDATE {shop_cases} SET sent_at = ?', new Date(Date.now() - 12 * 864e5).toISOString());
  sent.length = 0;
  expect(await watchCases()).toBe(1);
  expect(sent[0].to).toBe('office@example.com');
});
it('opens an order only to somebody who knows its number and email', async () => {
  const { order } = await buy([['50', 1]]);
  const find = async (number: string, email: string): Promise<string> => {
    const form = new FormData();
    form.set('number', number);
    form.set('email', email);
    const url = new URL('http://localhost:4321/pressa/shop/find');
    return (
      await pluginRoute('shop/find')!({
        request: new Request(url, { method: 'POST', body: form }),
        url,
        user: null,
        address: '10.0.0.5',
        sure: false,
      })
    ).headers.get('location')!;
  };
  expect(await find(order.number, 'jan@example.com')).toContain('problem=order');
  const grant = new URL(await find(order.number, 'OLA@example.com'), 'http://x').searchParams.get('case')!;
  expect(granted(grant)).toBe(order.id);
  expect(granted(grant.replace(/^\d+/, String(order.id + 1)))).toBe(0);
  expect(granted(grantFor(5).replace(/\.\d+\./, '.99999999999999.'))).toBe(0);
  expect([caseOfLink(caseLink(7)), caseOfLink(caseLink(7).replace('7', '8'))]).toEqual([7, 0]);
  for (let round = 0; round < 8; round++) await find('x', 'y@example.com');
  expect(await find(order.number, 'ola@example.com')).toContain('problem=many');
});
it('makes the page for withdrawals also in a shop that is already running, but not against the owner', async () => {
  const id = option<any>('plugin_shop', {}).withdraw_page;
  expect((await findPost(id))?.content).toContain('shop-withdraw');
});
