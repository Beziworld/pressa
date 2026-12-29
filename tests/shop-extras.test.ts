import { afterEach, beforeEach, expect, it } from 'vitest';
import type { CartData } from '../plugins/shop/cart.ts';
import { fullLines, putInto } from '../plugins/shop/cart.ts';
import { itemsOf, setStock, shownItems } from '../plugins/shop/catalog.ts';
import { questionsOf, readAnswers, readCustomFile } from '../plugins/shop/custom.ts';
import { quoteCart } from '../plugins/shop/discounts.ts';
import { issue } from '../plugins/shop/invoices.ts';
import { pointsOf } from '../plugins/shop/loyalty.ts';
import { dueOf, findOrder, linesOf, moveOrder, orderTable, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { findVoucher, isVoucherCode, makeVoucher } from '../plugins/shop/vouchers.ts';
import { get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { option, setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, savePost, type Post } from '../src/core/posts.ts';
import { saveUser } from '../src/core/users.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', {
    vouchers: true,
    loyalty: true,
    loyalty_earn: '1',
    loyalty_value: '0,05',
    seller_name: 'S',
    seller_nip: '1111111111',
    seller_street: 'A 1',
    seller_city: '00-001 B',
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
const product = (title: string, more: Record<string, unknown>): Promise<Post> =>
  savePost({ type: 'product', status: 'publish', title, meta: { shop_kind: 'simple', shop_price: '50', ...more } });
const idOf = async (post: Post): Promise<number> => (await itemsOf(post.id))[0].id;
const stockOf = async (post: Post): Promise<number | null> => (await itemsOf(post.id))[0].stock;
let keys = 0;
async function buy(data: CartData, userId: number | null = null, later = true): Promise<Order> {
  const quote = await quoteCart(data, option<any>('plugin_shop', {}), userId);
  const { order } = await placeOrder({
    key: `x-${++keys}`,
    email: 'ola@example.com',
    userId,
    visitor: '',
    lines: quote.lines,
    voucher: quote.voucher,
    points: quote.pointsUsed,
    shipping: null,
    currency: 'PLN',
    payment: { id: later ? 'cod' : 'transfer', name: '', about: '', text: '', fee: 0, later, hold: later ? 0 : 60 },
    data: {
      address: { name: 'Ola', street: 'A 1', postcode: '00-001', city: 'B', country: 'PL' },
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
  });
  return order;
}
const lines = (...list: [number, number][]): CartData => ({ lines: list.map(([item, quantity]) => ({ item, quantity })) });

it('sells a set only as long as its things last, and takes each of them off the shelf', async () => {
  const [cup, plate] = [await product('Cup', {}), await product('Plate', {})];
  await setStock(await idOf(cup), 5, '', null);
  await setStock(await idOf(plate), 9, '', null);
  const set = await product('Set', {
    shop_kind: 'bundle',
    shop_price: '80',
    shop_bundle: [
      { product: cup.id, quantity: 2 },
      { product: plate.id, quantity: 1 },
    ],
  });
  const left = async (): Promise<number | null | undefined> => (await shownItems(set.id, await meta(set.id)))[0]?.stock;
  expect(await left()).toBe(2);
  const order = await buy(lines([await idOf(set), 2]));
  expect([order.total, await stockOf(cup), await stockOf(plate), await left()]).toEqual([16000, 1, 7, 0]);
  // The one cup that is left can be bought, but not together with a set that needs two.
  await expect(buy(lines([await idOf(set), 1]))).rejects.toThrow('Cup');
  await buy(lines([await idOf(cup), 1]));
  await moveOrder(order, 'cancelled', null);
  expect([await stockOf(cup), await stockOf(plate)]).toEqual([4, 9]);
  await run("UPDATE {posts} SET status = 'trash' WHERE id = ?", plate.id);
  expect([await left(), (await fullLines(lines([await idOf(set), 1]))).lost]).toEqual([undefined, 1]);
});
it('keeps what the customer asked for as a line of its own, with its price', async () => {
  const post = await product('Ring', {
    shop_custom: [
      { label: 'Tekst', type: 'text', required: true, most: 5, price: '10' },
      { label: 'Kolor', type: 'select', options: 'red\nblue' },
      { label: 'Wzór', type: 'file' },
    ],
  });
  const questions = questionsOf(await meta(post.id));
  const form = (values: Record<string, string | File>): FormData => {
    const data = new FormData();
    for (const [name, value] of Object.entries(values)) data.set(`custom_${name}`, value);
    return data;
  };
  await expect(readAnswers(questions, form({}))).rejects.toThrow('wymagane');
  await expect(readAnswers(questions, form({ c0: '123456' }))).rejects.toThrow('Popraw');
  await expect(readAnswers(questions, form({ c0: 'ab', c1: 'green' }))).rejects.toThrow('Popraw');
  await expect(readAnswers(questions, form({ c0: 'ab', c2: new File(['x'], 'x.exe') }))).rejects.toThrow('plik');
  const answers = await readAnswers(questions, form({ c0: '<b>', c1: 'red', c2: new File(['picture'], '../a.svg') }));
  expect(readCustomFile(answers[2].file!)!.bytes.toString()).toBe('picture');
  expect([answers[2].value, readCustomFile('../../../config.json')]).toEqual(['.._a.svg', null]);
  const item = await idOf(post);
  let data = putInto(putInto(putInto({ lines: [] }, item, 1, answers), item, 1), item, 2, answers);
  expect(data.lines.map((line) => line.quantity)).toEqual([3, 1]);
  await setStock(item, 3, '', null);
  // Both lines take from one shelf.
  expect((await fullLines(data)).lines.map((line) => [line.total, line.problem])).toEqual([
    [18000, ''],
    [5000, 'gone'],
  ]);
  data = { lines: [data.lines[0]] };
  const order = await buy(data);
  expect(orderTable(order, await linesOf(order.id), 'pl')).toContain('Tekst: &lt;b&gt;');
  expect(orderTable(order, await linesOf(order.id), 'pl')).not.toContain('/pressa/shop/custom');
});
it('sells gift cards and lets them pay, never more than they hold', async () => {
  const card = await product('Card', { shop_kind: 'voucher', shop_price: '100' });
  const thing = await product('Thing', { shop_price: '70' });
  const bought = await buy(
    { lines: [{ item: await idOf(card), quantity: 2, custom: [{ label: 'x', key: 'to', value: 'jan@example.com', price: 0 }] }] },
    null,
    false,
  );
  expect(sent.filter((message) => message.to === 'jan@example.com')).toHaveLength(0);
  await expect(issue(bought, 'invoice', null)).rejects.toThrow('karty');
  await moveOrder(bought, 'paid', null);
  // Nothing is left to send, so the order is closed at once.
  expect((await findOrder(bought.id))!.status).toBe('done');
  const mails = sent.filter((message) => message.to === 'jan@example.com');
  const codes = mails.map((message) => /KP-[A-Z2-9-]{14}/.exec(message.html)![0]);
  expect([codes.length, new Set(codes).size, codes.every(isVoucherCode)]).toEqual([2, 2, true]);
  const paying: CartData = { ...lines([await idOf(thing), 1]), voucher: codes[0] };
  const results = await Promise.allSettled(Array.from({ length: 3 }, () => buy(paying)));
  const done = results.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []));
  const spent = done.reduce((sum, order) => sum + order.voucher_total, 0);
  expect([spent <= 10000, (await findVoucher(codes[0]))!.balance]).toEqual([true, 10000 - spent]);
  const first = done.find((order) => order.voucher_total === 7000)!;
  expect([dueOf(first), first.total, first.status, !!first.paid_at]).toEqual([0, 7000, 'paid', true]);
  // The tax is due now, on the whole purchase.
  expect((await issue(first, 'invoice', null)).invoice.total).toBe(7000);
  const before = (await findVoucher(codes[0]))!.balance;
  await moveOrder(first, 'cancelled', null);
  expect((await findVoucher(codes[0]))!.balance).toBe(before + 7000);
  expect((await quoteCart({ ...lines([await idOf(card), 1]), voucher: codes[1] }, {})).voucherProblem).toContain('inną');
  await moveOrder((await findOrder(bought.id))!, 'refunded', null);
  expect((await quoteCart({ ...paying, voucher: codes[1] }, {})).voucher).toBeNull();
  expect((await makeVoucher(500, { key: 'k', days: 0 })).voucher.expires_on).toBe('');
});
it('gives points once for a finished order, and lets them be spent once', async () => {
  const id = await saveUser({ login: 'ola', email: 'ola@example.com', name: 'Ola', password: 'zielony-traktor-7', role: 'editor' });
  const item = await idOf(await product('Thing', { shop_price: '100' }));
  const order = await buy(lines([item, 2]), id);
  await moveOrder(order, 'done', null);
  await moveOrder(order, 'done', null).catch(() => undefined);
  expect(await pointsOf(id)).toBe(200);
  const data = { ...lines([item, 1]), points: true };
  const quote = await quoteCart(data, option<any>('plugin_shop', {}), id);
  expect([quote.pointsUsed, quote.pointsOff, quote.total]).toEqual([200, 1000, 9000]);
  const results = await Promise.allSettled([buy(data, id), buy(data, id)]);
  const spending = results.flatMap((one) => (one.status === 'fulfilled' && one.value.points_used ? [one.value] : []));
  expect([spending.length, await pointsOf(id)]).toEqual([1, 0]);
  await moveOrder(spending[0], 'cancelled', null);
  expect(await pointsOf(id)).toBe(200);
  await moveOrder((await findOrder(order.id))!, 'refunded', null);
  expect(await pointsOf(id)).toBe(0);
  expect(Number((await get('SELECT SUM(change_by) AS s FROM {shop_loyalty_moves}'))!.s)).toBe(0);
});
