import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { itemsOf, setStock, today } from '../plugins/shop/catalog.ts';
import { fullLines, putInto, type FullLine } from '../plugins/shop/cart.ts';
import { readAnswers, rhythmsOf } from '../plugins/shop/custom.ts';
import { expireOrders, findOrder, moveOrder, placeOrder, type Order, type Shipping } from '../plugins/shop/orders.ts';
import { startPayment } from '../plugins/shop/payments.ts';
import {
  amountOf,
  changeSubscription,
  findSubscription,
  linkMark,
  nextDay,
  promiseOf,
  renewSubscriptions,
  subscribe,
  subscriptionHtml,
  subscriptionOf,
} from '../plugins/shop/subscriptions.ts';
import { all, get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, savePost, trashPost } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { account: '11', cod: true, stripe: true, stripe_key: encrypt('sk_test_1') });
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
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const SHIPPING: Shipping = {
  id: 'c',
  name: 'Kurier',
  price: 1000,
  rate: '23',
  about: '',
  cod: true,
  pickup: false,
  carrier: '',
  point: false,
  places: '',
  days: { from: 0, to: 0 },
};
let keys = 0;
async function first(payment = 'cod', every = 'm1', stock = 10): Promise<{ order: Order; lines: FullLine[]; item: number; post: number }> {
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: `Kawa ${++keys}`,
    meta: { shop_kind: 'simple', shop_price: '50', shop_every: ['w2', 'm1'], shop_every_off: 10 },
  });
  const [item] = await itemsOf(post.id);
  await setStock(item.id, stock, '', null);
  const form = new FormData();
  form.set('every', every);
  const custom = await readAnswers([], form, rhythmsOf(await meta(post.id)));
  const { lines } = await fullLines(putInto({ lines: [] }, item.id, 2, custom));
  const { order } = await placeOrder({
    key: `s-${keys}`,
    email: 'ola@example.com',
    userId: null,
    visitor: '',
    lines,
    shipping: SHIPPING,
    currency: 'PLN',
    payment: { id: payment, name: payment, about: '', text: '', fee: 0, later: payment === 'cod', hold: 60 },
    data: {
      address: { name: 'Ola', street: 'S 1', postcode: '00-001', city: 'W', country: 'PL' },
      phone: '1',
      company: '',
      nip: '',
      note: 'raz',
      language: 'pl',
      shippingName: 'Kurier',
      paymentName: payment,
      paymentText: '',
      extra: [],
      consents: [],
    },
  });
  await subscribe(order, lines, SHIPPING);
  return { order, lines, item: item.id, post: post.id };
}
const due = (day = today()): Promise<unknown> => run('UPDATE {shop_subscriptions} SET next_on = ?', day);
const later = async (): Promise<Order[]> =>
  Promise.all(
    (await all<{ id: number }>('SELECT id FROM {shop_orders} ORDER BY id')).slice(1).map(async (row) => (await findOrder(row.id))!),
  );

it('finds the next day, also at the end of a month', () => {
  expect([
    nextDay('2026-01-31', 'm1'),
    nextDay('2026-02-28', 'm1', 31),
    nextDay('2026-12-15', 'm2'),
    nextDay('2026-12-28', 'w1'),
    nextDay('2028-02-29', 'y1'),
    nextDay('2026-08-31', 'm6'),
  ]).toEqual(['2026-02-28', '2026-03-31', '2027-02-15', '2027-01-04', '2029-02-28', '2027-02-28']);
});
it('gives a lower price for coming back and only in rhythms of the product', async () => {
  const { lines, item, post } = await first();
  expect([lines[0].price.now, lines[0].custom, promiseOf(lines, 1000).map((text) => text.replace(/\s/g, ' '))]).toEqual([
    4500,
    [{ label: 'Dostawa cykliczna', value: 'Co miesiąc', price: 0, key: 'every', code: 'm1' }],
    ['Co miesiąc: 100,00 zł z dostawą'],
  ]);
  const form = new FormData();
  form.set('every', 'y1');
  await expect(readAnswers([], form, rhythmsOf(await meta(post)))).rejects.toThrow('Popraw');
  await savePost({ meta: { ...(await meta(post)), shop_every: ['w2'] } }, post);
  const { lines: now } = await fullLines({ lines: [{ item, quantity: 1, custom: lines[0].custom }] });
  expect([now[0].price.now, now[0].custom ?? []]).toEqual([5000, []]);
});
it('makes one order for a day at the agreed price, however many times it runs', async () => {
  const { order, post } = await first();
  const one = (await findSubscription(1))!;
  expect([one.status, one.next_on, amountOf(one.data)]).toEqual(['active', nextDay(today(), 'm1'), 10000]);
  await savePost({ meta: { ...(await meta(post)), shop_price: '80' } }, post);
  await due();
  expect((await Promise.all([renewSubscriptions(), renewSubscriptions()])).reduce((sum, value) => sum + value, 0)).toBe(1);
  expect(await renewSubscriptions()).toBe(0);
  const [next] = await later();
  expect([(await later()).length, next.status, next.total, next.data.subscription, next.data.note, next.email]).toEqual([
    1,
    'paid',
    10000,
    1,
    '',
    order.email,
  ]);
  expect((await findSubscription(1))!.next_on).toBe(nextDay(today(), 'm1'));
});
it('tells before a delivery once, and lets the customer skip, change, pause and end it', async () => {
  await first();
  await due(today(new Date(Date.now() + 2 * 864e5)));
  await renewSubscriptions();
  await renewSubscriptions();
  expect(sent.filter((message) => message.subject === 'Wkrótce kolejna dostawa').map((message) => message.to)).toEqual(['ola@example.com']);
  const mark = linkMark(1);
  expect([(await subscriptionOf(mark))!.id, await subscriptionOf('1.wrong')]).toEqual([1, null]);
  const read = async () => (await findSubscription(1))!;
  const before = (await read()).next_on;
  await changeSubscription(await read(), 'skip');
  expect((await read()).next_on > before).toBe(true);
  await changeSubscription(await read(), 'pieces', new Map([[0, 5]]));
  expect(amountOf((await read()).data)).toBe(23500);
  await expect(changeSubscription(await read(), 'pieces', new Map([[0, 0]]))).rejects.toThrow('jedną sztukę');
  await changeSubscription(await read(), 'pause');
  await due();
  expect(await renewSubscriptions()).toBe(0);
  expect(await subscriptionHtml(mark, '')).toContain('Wznów');
  await changeSubscription(await read(), 'resume');
  expect((await read()).next_on > today()).toBe(true);
  await changeSubscription(await read(), 'end');
  await expect(changeSubscription(await read(), 'resume')).rejects.toThrow('zakończone');
});
it('begins with the first payment and stops after two unpaid deliveries', async () => {
  const { order } = await first('transfer');
  expect((await findSubscription(1))!.status).toBe('waiting');
  await moveOrder(order, 'paid', null);
  expect((await findSubscription(1))!.status).toBe('active');
  for (let turn = 0; turn < 2; turn++) {
    // Every delivery has a day of its own.
    await due(today(new Date(Date.now() - turn * 864e5)));
    expect(await renewSubscriptions()).toBe(1);
    expect(sent.at(-1)!.subject).toContain('czeka na płatność');
    await run("UPDATE {shop_orders} SET expires_at = '2020-01-01' WHERE status = 'new'");
    await expireOrders();
  }
  expect([(await findSubscription(1))!.status, (await findSubscription(1))!.tries]).toEqual(['paused', 2]);
  const other = await first('transfer');
  await moveOrder(other.order, 'cancelled', null);
  expect((await findSubscription(2))!.status).toBe('ended');
});
it('waits a week for goods and ends when they are no longer sold', async () => {
  const { item, post } = await first('cod', 'm1', 3);
  await due();
  expect([
    await renewSubscriptions(),
    (await later()).length,
    (await get('SELECT stock FROM {shop_items} WHERE id = ?', item))!.stock,
  ]).toEqual([0, 0, 1]);
  await setStock(item, 5, '', null);
  expect(await renewSubscriptions()).toBe(1);
  await trashPost(post);
  await due();
  expect([await renewSubscriptions(), (await findSubscription(1))!.status, sent.at(-1)!.subject]).toEqual([
    0,
    'ended',
    'Dostawy cykliczne zakończone',
  ]);
});
it('takes the money with the card kept by the operator, or asks the customer to pay', async () => {
  const calls: { path: string; body: Record<string, string>; key: string }[] = [];
  let intent: object | number = { id: 'pi_2', status: 'succeeded', amount: 10000, amount_received: 10000, currency: 'pln' };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  let lost = true;
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input);
    calls.push({
      path: `${init.method} ${pathname}`,
      body: Object.fromEntries((init.body as URLSearchParams | undefined) ?? []),
      key: new Headers(init.headers).get('idempotency-key') ?? '',
    });
    if (pathname.endsWith('/sessions')) return Response.json({ id: 'cs_1', url: 'https://checkout.stripe.com/x' });
    if (pathname.endsWith('/pi_1')) return Response.json({ id: 'pi_1', customer: 'cus_1', payment_method: 'pm_1' });
    if (lost) {
      lost = false;
      throw new TypeError('broken');
    }
    return typeof intent === 'number' ? Response.json({ error: { message: 'declined' } }, { status: intent }) : Response.json(intent);
  });
  const { order } = await first('stripe');
  await startPayment(order, 'https://x.pl/');
  expect(calls[0].body['payment_intent_data[setup_future_usage]']).toBe('off_session');
  await run("UPDATE {shop_payments} SET status = 'paid', outside_id = 'pi_1'");
  await moveOrder(order, 'paid', null);
  await due();
  expect(await renewSubscriptions()).toBe(1);
  const charges = calls.filter((call) => call.path === 'POST /v1/payment_intents');
  // The answer got lost once, so the same question went twice under one name.
  expect([charges.length, charges[0].key === charges[1].key, charges[1].body.customer, charges[1].body.amount]).toEqual([
    2,
    true,
    'cus_1',
    '10000',
  ]);
  expect([(await later())[0].status, sent.some((message) => message.subject.includes('czeka na płatność'))]).toEqual(['paid', false]);
  intent = 402;
  await due(today(new Date(Date.now() - 864e5)));
  await renewSubscriptions();
  expect([(await later())[1].status, sent.at(-1)!.subject.includes('czeka na płatność')]).toEqual(['new', true]);
});
const post = async (fields: Record<string, string>): Promise<string> => {
  const url = new URL('http://localhost:4321/pressa/shop/subscription');
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  const response = await pluginRoute('shop/subscription')!({
    request: new Request(url, { method: 'POST', body }),
    url,
    user: null,
    address: '10.0.0.5',
    sure: false,
  });
  return response.headers.get('location')!;
};
it('lets the customer change the address and the rhythm', async () => {
  await first('cod', 'w2');
  const mark = linkMark(1);
  const address = {
    subscription: mark,
    wish: 'address',
    name: 'Jan Nowak',
    street: 'Nowa 5',
    postcode: '30-001',
    city: 'Kraków',
    phone: '600 100 200',
  };
  expect(await post({ ...address, postcode: '3' })).toContain('said=data');
  expect(await post({ ...address, city: '' })).toContain('said=data');
  expect(await post({ ...address, subscription: mark.replace('1.', '2.') })).toBe('/');
  expect((await findSubscription(1))!.data.order.address.city).toBe('W');
  expect(await post(address)).toContain('said=ok');
  expect(await post({ subscription: mark, wish: 'every', every: 'y1' })).toContain('said=no');
  expect(await post({ subscription: mark, wish: 'every', every: 'm1' })).toContain('said=ok');
  const one = (await findSubscription(1))!;
  expect([one.every, one.next_on, one.told_on, one.data.lines[0].custom![0]]).toEqual([
    'm1',
    nextDay(today(), 'm1'),
    '',
    { label: 'Dostawa cykliczna', value: 'Co miesiąc', price: 0, key: 'every', code: 'm1' },
  ]);
  const page = await subscriptionHtml(mark, '');
  expect(page).toContain('value="Nowa 5"');
  await due();
  expect(await renewSubscriptions()).toBe(1);
  expect((await later())[0].data.address).toEqual({
    name: 'Jan Nowak',
    street: 'Nowa 5',
    postcode: '30-001',
    city: 'Kraków',
    country: 'PL',
  });
});
it('takes a new card for the next deliveries and pays with it', async () => {
  const calls: { path: string; body: Record<string, string> }[] = [];
  let session: object = { id: 'cs_9', status: 'open' };
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input);
    calls.push({ path: `${init.method} ${pathname}`, body: Object.fromEntries((init.body as URLSearchParams | undefined) ?? []) });
    if (pathname.endsWith('/sessions')) return Response.json({ id: 'cs_9', url: 'https://checkout.stripe.com/c' });
    if (pathname.endsWith('/cs_9')) return Response.json(session);
    if (pathname.endsWith('/seti_1')) return Response.json({ id: 'seti_1', status: 'succeeded', payment_method: 'pm_new' });
    return Response.json({ id: 'pi_3', status: 'succeeded', amount: 10000, amount_received: 10000, currency: 'pln' });
  });
  // The first order was paid at the door, so no card is known yet.
  await first('cod');
  const mark = linkMark(1);
  expect(await post({ subscription: mark, wish: 'card' })).toBe('https://checkout.stripe.com/c');
  expect(calls[0].body).toMatchObject({ mode: 'setup', customer_creation: 'always', customer_email: 'ola@example.com' });
  expect(calls[0].body.success_url).toContain('said=card');
  expect(await subscriptionHtml(mark, 'card')).toContain('nie jest jeszcze potwierdzona');
  expect((await findSubscription(1))!.data.payment).toBe('cod');
  session = { id: 'cs_9', status: 'complete', setup_intent: 'seti_1', customer: 'cus_9' };
  // The customer closed the browser too early; the card is found when the next delivery comes.
  await due();
  expect(await renewSubscriptions()).toBe(1);
  const { data } = (await findSubscription(1))!;
  expect([data.card, data.payment, data.asking]).toEqual([{ customer: 'cus_9', method: 'pm_new' }, 'stripe', undefined]);
  expect(calls.at(-1)).toMatchObject({
    path: 'POST /v1/payment_intents',
    body: { customer: 'cus_9', payment_method: 'pm_new', amount: '10000' },
  });
  expect((await later())[0].status).toBe('paid');
  await changeSubscription((await findSubscription(1))!, 'end');
  expect(await post({ subscription: mark, wish: 'card' })).toContain('said=no');
});
