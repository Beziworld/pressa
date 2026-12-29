import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { itemsOf, priceOf, setStock } from '../plugins/shop/catalog.ts';
import { p24Sign, payuSigned, stripeSigned } from '../plugins/shop/gateways.ts';
import { findOrder, fits, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import {
  expireUnpaid,
  finishPaid,
  onlinePayments,
  paymentsOf,
  refreshRefunds,
  refreshWays,
  refundPayment,
  refundsOf,
  sendRefund,
  startPayment,
} from '../plugins/shop/payments.ts';
import { bringPayouts, missingPayouts, readStatement } from '../plugins/shop/payouts.ts';
import { all, count, insert, run } from '../src/core/db.ts';
import { addAction, addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { isForeignRoute, pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

/** Pretended operators that check what they get as the real ones do, and remember it. */
const seen: { url: string; method: string; body: any; headers: Headers }[] = [];
let answer: (url: URL, body: any) => Response | Promise<Response>;
const sent: Message[] = [];
const json = (data: unknown, status = 200): Response => Response.json(data, { status });
const KEYS = {
  p24: true,
  p24_merchant: '1234',
  p24_crc: encrypt('crc-key'),
  p24_reports: encrypt('reports'),
  payu: true,
  payu_pos: '300746',
  payu_client: '300746',
  payu_secret: encrypt('client-secret'),
  payu_second: encrypt('second'),
  tpay: true,
  tpay_client: 'client-1',
  tpay_secret: encrypt('tpay-secret'),
  tpay_code: encrypt('code'),
  stripe: true,
  stripe_key: encrypt('sk_live_x'),
  stripe_hook: encrypt('whsec_x'),
  account: 'PL00',
};
beforeEach(async () => {
  await freshSite();
  seen.length = 0;
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', KEYS);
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
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const text = String(init.body ?? '');
    const body =
      init.body instanceof URLSearchParams || init.body instanceof FormData
        ? Object.fromEntries(init.body as any)
        : text
          ? JSON.parse(text)
          : null;
    seen.push({ url: input, method: init.method ?? 'GET', body, headers: new Headers(init.headers) });
    return answer(url, body);
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

let keys = 0;
async function order(payment: string): Promise<Order> {
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: `Mug ${++keys}`,
    meta: { shop_kind: 'simple', shop_price: '50' },
  });
  const [item] = await itemsOf(post.id);
  await setStock(item.id, 3, '', null);
  const line = {
    item: (await itemsOf(post.id))[0],
    post,
    fields: {},
    price: priceOf(item),
    quantity: 1,
    total: 5000,
    problem: '' as const,
  };
  return (
    await placeOrder({
      key: `pay-${keys}`,
      email: 'ola@example.com',
      userId: null,
      visitor: '',
      lines: [line],
      shipping: null,
      currency: 'PLN',
      payment: { id: payment, name: payment, about: '', text: '', fee: 0, later: false, hold: 60 },
      data: {
        address: { name: 'Ola Nowak', street: '', postcode: '', city: '', country: 'PL' },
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
const stock = async (one: Order): Promise<number> =>
  Number((await all('SELECT i.stock FROM {shop_items} i JOIN {shop_lines} l ON l.item_id = i.id WHERE l.order_id = ?', one.id))[0].stock);
const status = async (one: Order): Promise<string> => (await findOrder(one.id))!.status;
async function report(by: string, body: string, headers: Record<string, string> = {}): Promise<number> {
  const url = new URL(`http://localhost:4321/pressa/shop/notify?by=${by}`);
  return (
    await pluginRoute('shop/notify')!({
      request: new Request(url, { method: 'POST', body, headers }),
      url,
      user: null,
      address: '',
      sure: false,
    })
  ).status;
}
const p24Fields = (reference: string, more = {}) => {
  const fields = {
    merchantId: 1234,
    posId: 1234,
    sessionId: reference,
    amount: 5000,
    originAmount: 5000,
    currency: 'PLN',
    orderId: 777,
    methodId: 154,
    statement: 'p24-A-B/1',
    ...more,
  };
  return JSON.stringify({ ...fields, sign: p24Sign(fields, 'crc-key') });
};
const p24 = (url: URL): Response =>
  url.pathname.endsWith('/register')
    ? json({ data: { token: 'TOK-1' }, responseCode: 0 })
    : url.pathname.endsWith('/verify')
      ? json({ data: { status: 'success' }, responseCode: 0 })
      : url.pathname.includes('/by/sessionId/')
        ? json({ data: { orderId: 777, amount: 5000 } })
        : json({ data: [] }, 201);
const stripeReport = (reference: string, more = {}, type = 'checkout.session.completed'): [string, Record<string, string>] => {
  const body = JSON.stringify({
    type,
    data: {
      object: {
        id: 'cs_1',
        client_reference_id: reference,
        payment_intent: 'pi_1',
        payment_status: 'paid',
        status: 'complete',
        amount_total: 5000,
        currency: 'pln',
        ...more,
      },
    },
  });
  const time = Math.floor(Date.now() / 1000);
  return [body, { 'stripe-signature': `t=${time},v0=zz,v1=${createHmac('sha256', 'whsec_x').update(`${time}.${body}`).digest('hex')}` }];
};

it('checks the signatures of all three operators', () => {
  // The order of fields and plain slashes belong to the signature.
  expect(p24Sign({ sessionId: 'a/ż', merchantId: 1 }, 'k')).toBe(
    createHash('sha384').update('{"sessionId":"a/ż","merchantId":1,"crc":"k"}').digest('hex'),
  );
  const md5 = createHash('md5').update('{"a":1}second').digest('hex');
  expect(payuSigned('{"a":1}', `sender=checkout;signature=${md5};algorithm=MD5;content=DOCUMENT`, 'second')).toBe(true);
  for (const [body, header, key] of [
    ['{"a":2}', `signature=${md5};algorithm=MD5`, 'second'],
    ['{"a":1}', `signature=${md5};algorithm=SHA`, 'second'],
    ['{"a":1}', '', 'second'],
    ['{"a":1}', `signature=${md5};algorithm=MD5`, ''],
  ])
    expect(payuSigned(body, header, key)).toBe(false);
  const sign = (time: number) => `t=${time},v1=${createHmac('sha256', 'k').update(`${time}.x`).digest('hex')}`;
  expect([
    stripeSigned('x', sign(1000), 'k', 1_000_000),
    stripeSigned('x', sign(1000), 'k', 1_301_000),
    stripeSigned('y', sign(1000), 'k', 1_000_000),
    stripeSigned('x', sign(1000), '', 1_000_000),
  ]).toEqual([true, false, false, false]);
});
it('takes a payment through Przelewy24, once, however often it is reported', async () => {
  answer = p24;
  const one = await order('p24');
  expect(await startPayment(one, 'http://localhost/back')).toBe('https://secure.przelewy24.pl/trnRequest/TOK-1');
  const [register] = seen;
  const [{ reference }] = await paymentsOf(one.id);
  expect(register.body).toMatchObject({
    merchantId: 1234,
    posId: 1234,
    sessionId: reference,
    amount: 5000,
    sign: p24Sign({ sessionId: reference, merchantId: 1234, amount: 5000, currency: 'PLN' }, 'crc-key'),
  });
  expect(register.headers.get('authorization')).toBe(`Basic ${Buffer.from('1234:reports').toString('base64')}`);
  expect(await report('p24', p24Fields(reference).replace('"orderId":777', '"orderId":778'))).toBe(400);
  expect(await status(one)).toBe('new');
  expect(await Promise.all([1, 2, 3].map(() => report('p24', p24Fields(reference))))).toEqual([200, 200, 200]);
  expect(await status(one)).toBe('paid');
  expect(await count("SELECT COUNT(*) FROM {shop_events} WHERE order_id = ? AND text = 'paid'", one.id)).toBe(1);
  expect(seen.find((call) => call.method === 'PUT')!.body.sign).toBe(
    p24Sign({ sessionId: reference, orderId: 777, amount: 5000, currency: 'PLN' }, 'crc-key'),
  );
});
it('believes PayU only after asking it, and reads its redirect without following it', async () => {
  let state = 'PENDING';
  answer = (url, body) =>
    url.pathname.endsWith('/authorize')
      ? json({ access_token: 'T', expires_in: 43199 })
      : url.pathname.endsWith('/orders')
        ? new Response(JSON.stringify({ redirectUri: 'https://secure.payu.com/pay/1', orderId: 'PU1', extOrderId: body.extOrderId }), {
            status: 302,
            headers: { location: 'https://secure.payu.com/pay/1' },
          })
        : json({ orders: [{ orderId: 'PU1', extOrderId: 'x', status: state, totalAmount: '5000', currencyCode: 'PLN' }] });
  const one = await order('payu');
  expect(await startPayment(one, 'http://localhost/back')).toBe('https://secure.payu.com/pay/1');
  expect(seen[1].body).toMatchObject({
    merchantPosId: '300746',
    totalAmount: '5000',
    currencyCode: 'PLN',
    products: [{ unitPrice: '5000', quantity: '1' }],
  });
  const [{ reference }] = await paymentsOf(one.id);
  const body = JSON.stringify({
    order: { orderId: 'PU1', extOrderId: reference, status: 'COMPLETED', totalAmount: '5000', currencyCode: 'PLN' },
  });
  const headers = {
    'openpayu-signature': `sender=checkout;signature=${createHash('md5').update(`${body}second`).digest('hex')};algorithm=MD5;content=DOCUMENT`,
  };
  await report('payu', body, headers);
  expect(await status(one)).toBe('new');
  state = 'COMPLETED';
  answer = (url) =>
    url.pathname.endsWith('/authorize')
      ? json({ access_token: 'T', expires_in: 43199 })
      : json({ orders: [{ orderId: 'PU1', extOrderId: reference, status: state, totalAmount: '5000', currencyCode: 'PLN' }] });
  expect(await report('payu', body, headers)).toBe(200);
  expect(await status(one)).toBe('paid');
  expect(await report('payu', body, {})).toBe(400);
});
it('waits with Stripe until the money is really there', async () => {
  answer = () => json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1' });
  const one = await order('stripe');
  await startPayment(one, 'http://localhost/back');
  const [{ reference }] = await paymentsOf(one.id);
  expect(seen[0].body).toMatchObject({
    mode: 'payment',
    client_reference_id: reference,
    'line_items[0][price_data][unit_amount]': '5000',
    'line_items[0][price_data][currency]': 'pln',
  });
  expect(seen[0].headers.get('idempotency-key')).toBe(reference);
  await report('stripe', ...stripeReport(reference, { payment_status: 'unpaid' }));
  expect(await status(one)).toBe('new');
  await report('stripe', ...stripeReport(reference, { amount_total: 1 }));
  expect(await status(one)).toBe('new');
  expect(sent.at(-1)!.html).toContain('inną kwotę');
  await report('stripe', ...stripeReport(reference, {}, 'checkout.session.async_payment_succeeded'));
  expect(await status(one)).toBe('paid');
});
it('lets people try again after a failure and takes no order twice', async () => {
  answer = () => {
    throw new Error('down');
  };
  const one = await order('p24');
  await expect(startPayment(one, 'x')).rejects.toThrow('nie odpowiada');
  expect([await status(one), await stock(one)]).toEqual(['new', 2]);
  answer = p24;
  await startPayment(one, 'x');
  await startPayment(one, 'x');
  const rows = await paymentsOf(one.id);
  await report('p24', p24Fields(rows[1].reference));
  await report('p24', p24Fields(rows[2].reference, { orderId: 888 }));
  expect(await status(one)).toBe('paid');
  expect(sent.at(-1)!.html).toContain('drugi raz');
  await expect(startPayment((await findOrder(one.id))!, 'x')).rejects.toThrow();
  const two = await order('p24');
  for (let round = 0; round < 8; round++) await startPayment(two, 'x');
  await expect(startPayment(two, 'x')).rejects.toThrow('Za dużo prób');
});
it('asks once more before the pieces are let go, and warns about money that came too late', async () => {
  answer = p24;
  const [paid, late] = [await order('p24'), await order('p24')];
  await startPayment(paid, 'x');
  await startPayment(late, 'x');
  await run("UPDATE {shop_orders} SET expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", paid.id);
  await expireUnpaid();
  expect([await status(paid), await stock(paid)]).toEqual(['paid', 2]);
  await moveOrder((await findOrder(late.id))!, 'cancelled', null);
  await report('p24', p24Fields((await paymentsOf(late.id))[0].reference));
  expect([await status(late), await stock(late)]).toEqual(['cancelled', 3]);
  expect(sent.at(-1)!.html).toContain('po anulowaniu');
});
it('never gives back more than was paid, and repeats a refund whose answer got lost', async () => {
  answer = () => json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1' });
  const one = await order('stripe');
  await startPayment(one, 'x');
  const [payment] = await paymentsOf(one.id);
  await report('stripe', ...stripeReport(payment.reference));
  answer = () => json({ id: 're_1', status: 'succeeded' });
  const results = await Promise.allSettled([3000, 3000, 3000].map((amount) => refundPayment(payment.id, amount, null)));
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(await status(one)).toBe('paid');
  answer = () => {
    throw new Error('timeout');
  };
  await expect(refundPayment(payment.id, 2000, null)).rejects.toThrow('nie wiadomo');
  await expect(refundPayment(payment.id, 1, null)).rejects.toThrow('Tyle nie da się');
  const lost = (await refundsOf(one.id)).at(-1)!;
  const name = seen.at(-1)!.headers.get('idempotency-key');
  answer = () => json({ id: 're_2', status: 'succeeded' });
  expect(await sendRefund(lost.id)).toBe('done');
  expect(seen.at(-1)!.headers.get('idempotency-key')).toBe(name);
  expect(await status(one)).toBe('refunded');
  await expect(sendRefund(lost.id)).rejects.toThrow();
});
it('frees the amount again when the operator refuses a refund', async () => {
  answer = () => json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1' });
  const one = await order('stripe');
  await startPayment(one, 'x');
  const [payment] = await paymentsOf(one.id);
  await report('stripe', ...stripeReport(payment.reference));
  answer = () => json({ error: { message: 'No balance' } }, 400);
  await expect(refundPayment(payment.id, 5000, null)).rejects.toThrow('No balance');
  answer = () => json({ id: 're_9', status: 'pending' });
  expect(await refundPayment(payment.id, 5000, null)).toBe('waiting');
  expect(await status(one)).toBe('paid');
  const body = JSON.stringify({
    type: 'refund.updated',
    data: { object: { id: 're_9', status: 'succeeded', metadata: { reference: (await refundsOf(one.id)).at(-1)!.reference } } },
  });
  const time = Math.floor(Date.now() / 1000);
  expect(
    await report('stripe', body, {
      'stripe-signature': `t=${time},v1=${createHmac('sha256', 'whsec_x').update(`${time}.${body}`).digest('hex')}`,
    }),
  ).toBe(200);
  expect(await status(one)).toBe('refunded');
});
it('takes no real money in a test copy and lets only the reports in from outside', async () => {
  const one = await order('p24');
  await setOption('environment', 'test');
  await expect(startPayment(one, 'x')).rejects.toThrow('wyłączona');
  await setOption('plugin_shop', { ...KEYS, p24_sandbox: true });
  answer = p24;
  expect(await startPayment(one, 'x')).toContain('sandbox');
  expect([isForeignRoute('/pressa/shop/notify'), isForeignRoute('/pressa/shop/order'), isForeignRoute('/admin')]).toEqual([
    true,
    false,
    false,
  ]);
});
it('offers instalments of the operator only for amounts it takes, and leads straight to them', async () => {
  await setOption('plugin_shop', { ...KEYS, stripe: false, pay_later: true });
  answer = (url) =>
    url.host.includes('payu')
      ? url.pathname.endsWith('/authorize')
        ? json({ access_token: 'T', expires_in: 40000 })
        : url.pathname.endsWith('/paymethods')
          ? json({
              payByLinks: [
                { value: 'ai', name: 'Raty PayU', status: 'ENABLED', minAmount: 30000, maxAmount: 2000000 },
                { value: 'dpt', name: 'Twisto', status: 'DISABLED' },
                { value: 'm', name: 'mTransfer', status: 'ENABLED' },
              ],
            })
          : json({ orderId: 'P1', redirectUri: 'https://secure.payu.com/pay' })
      : url.pathname.includes('/payment/methods/')
        ? json({
            data: [
              { id: 303, name: 'Alior Raty', group: 'Installments', status: true },
              { id: 227, name: 'PayPo', group: 'Another', status: true },
              { id: 154, name: 'BLIK', group: 'Blik', status: true },
            ],
          })
        : p24(url);
  expect(await refreshWays()).toBe(3);
  const ways = onlinePayments(option<any>('plugin_shop', {}), async () => '/');
  expect(ways.map((way) => [way.id, fits(way, 5000), fits(way, 50000)])).toEqual([
    ['p24', true, true],
    ['p24.303', true, true],
    ['p24.227', true, true],
    ['payu', true, true],
    ['payu.ai', false, true],
    ['tpay', true, true],
  ]);
  await startPayment(await order('payu.ai'), 'https://x.pl/');
  expect(seen.at(-1)!.body.payMethods).toEqual({ payMethod: { type: 'PBL', value: 'ai' } });
  const one = await order('p24.303');
  await startPayment(one, 'https://x.pl/');
  expect([seen.at(-1)!.body.method, (await paymentsOf(one.id))[0].operator]).toEqual([303, 'p24']);
});
it('compares payouts with the shop once and says what does not agree', async () => {
  const [good, wrong] = [await order('stripe'), await order('stripe')];
  for (const [one, outside, amount] of [
    [good, 'pi_1', 5000],
    [wrong, 'pi_2', 5000],
  ] as const)
    await insert('shop_payments', {
      order_id: one.id,
      operator: 'stripe',
      reference: `${one.id}-x`,
      outside_id: outside,
      status: 'paid',
      amount,
      currency: 'PLN',
      refunded: 0,
      checked_at: null,
      created_at: '2026-01-05T00:00:00.000Z',
    });
  await setOption('plugin_shop', { ...KEYS, p24: false, payu: false });
  const charge = (id: string, intent: string, amount: number): object => ({
    id,
    type: 'charge',
    amount,
    fee: 100,
    net: amount - 100,
    source: { payment_intent: intent },
  });
  answer = (url) =>
    url.pathname.endsWith('/payouts')
      ? json({
          data: [
            { id: 'po_1', automatic: true, amount: 13650, arrival_date: 1767744000, currency: 'pln' },
            { id: 'po_2', automatic: false, amount: 1 },
          ],
        })
      : url.searchParams.get('starting_after')
        ? json({
            data: [
              charge('b3', 'pi_9', 5000),
              { id: 'b4', type: 'stripe_fee', amount: -50, fee: 0, net: -50 },
              { id: 'b5', type: 'payout', net: -13650 },
            ],
            has_more: false,
          })
        : json({ data: [charge('b1', 'pi_1', 5000), charge('b2', 'pi_2', 4000)], has_more: true });
  expect([await bringPayouts(), await bringPayouts()]).toEqual([1, 0]);
  const [row] = await all('SELECT * FROM {shop_payouts}');
  expect([row.fee, row.arrived_on, JSON.parse(row.problems).map((one: string) => one.replace(/\s/g, ' '))]).toEqual([
    350,
    '2026-01-07',
    [`Zamówienie ${wrong.number}: u operatora 40,00 zł, w sklepie 50,00 zł.`, 'Wpłaty pi_9 na 50,00 zł nie ma w sklepie.'],
  ]);
  expect([(await paymentsOf(good.id))[0].payout_id, sent.length]).toEqual([row.id, 1]);
  await insert('shop_payments', {
    order_id: good.id,
    operator: 'stripe',
    reference: 'late',
    outside_id: 'pi_5',
    status: 'paid',
    amount: 1,
    currency: 'PLN',
    refunded: 0,
    checked_at: null,
    created_at: '2026-01-08T00:00:00.000Z',
  });
  expect((await missingPayouts()).map((one) => one.outside_id)).toEqual(['pi_5']);
  const mark = 'a'.repeat(24);
  expect(
    readStatement(
      `"Sklep","X"\n"Typ";"Identyfikator";"Kwota transakcji";"Prowizja"\n"wpłata";"12-${mark}";"1 234,50 zł";"-12,34"\n"zwrot";"r3-${mark}";"-10,00";""\n"wypłata";"";"-1212,16";""`,
    ),
  ).toEqual({
    rows: [
      { kind: 'payment', reference: `12-${mark}`, outside: '', amount: 123450 },
      { kind: 'refund', reference: `r3-${mark}`, outside: '', amount: 1000 },
    ],
    fee: 1234,
  });
});
it('reads payouts of Przelewy24 page by page', async () => {
  const one = await order('p24');
  await insert('shop_payments', {
    order_id: one.id,
    operator: 'p24',
    reference: 'S1',
    outside_id: '777',
    status: 'paid',
    amount: 5000,
    currency: 'PLN',
    refunded: 0,
    checked_at: null,
    created_at: '2026-01-05T00:00:00.000Z',
  });
  await setOption('plugin_shop', { ...KEYS, stripe: false, payu: false });
  answer = (url) =>
    url.pathname.endsWith('/report/history')
      ? json({
          data: [
            {
              type: 'batch',
              amount: 4900,
              currency: 'PLN',
              details: [{ batchId: 5, dateOut: '2026-01-07 10:00:00', commision: 100, charge: 0 }],
            },
          ],
          responseCode: 0,
        })
      : url.pathname.endsWith('/batch/details')
        ? json({ data: { transactions: [{ amount: 5000, details: [{ sessionId: 'S1', orderId: 777 }] }] }, responseCode: 0 })
        : p24(url);
  expect([await bringPayouts(), (await all('SELECT problems FROM {shop_payouts}'))[0].problems]).toEqual([1, '[]']);
});
it('never lets go of an order whose money has come, also when the server stops at that very moment', async () => {
  answer = p24;
  const one = await order('p24');
  await startPayment(one, 'http://localhost:4321/x');
  // The payment is written down, and the process ends before the order hears about it.
  await run("UPDATE {shop_payments} SET status = 'paid', checked_at = ? WHERE order_id = ?", new Date().toISOString(), one.id);
  await run('UPDATE {shop_orders} SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), one.id);
  await expireUnpaid();
  expect([await status(one), await stock(one)]).toEqual(['new', 2]);
  expect(await finishPaid(Date.now() + 3 * 6e4)).toBe(1);
  expect([await status(one), await stock(one)]).toEqual(['paid', 2]);
  expect(await finishPaid(Date.now() + 3 * 6e4)).toBe(0);
});
it('takes the same report ten times at once and changes the order once', async () => {
  answer = p24;
  const one = await order('p24');
  await startPayment(one, 'http://localhost:4321/x');
  const [{ reference }] = await paymentsOf(one.id);
  const body = p24Fields(reference);
  await Promise.all(Array.from({ length: 10 }, () => report('p24', body)));
  expect(await status(one)).toBe('paid');
  expect(await count("SELECT COUNT(*) FROM {shop_events} WHERE order_id = ? AND kind = 'status' AND text = 'paid'", one.id)).toBe(1);
  expect(sent.filter((message) => message.to === 'office@example.com' && message.subject.startsWith('Sprawdź płatność'))).toEqual([]);
});
it('leaves the other ways to pay when one operator is down', async () => {
  answer = (url) => {
    if (url.hostname.includes('przelewy24')) throw new Error('down');
    return json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1' });
  };
  const one = await order('p24');
  await expect(startPayment(one, 'http://localhost:4321/x')).rejects.toThrow();
  expect(await status(one)).toBe('new');
  expect(await startPayment({ ...one, payment: 'stripe' }, 'http://localhost:4321/x')).toContain('stripe.com');
});

const tpayReport = (reference: string, more: Record<string, string> = {}, code = 'code'): string => {
  const fields: Record<string, string> = {
    id: '1010',
    tr_id: 'TR-1',
    tr_amount: '50.00',
    tr_crc: reference,
    tr_status: 'TRUE',
    ...more,
  };
  const sum = createHash('md5').update(`${fields.id}${fields.tr_id}${fields.tr_amount}${fields.tr_crc}${code}`).digest('hex');
  return new URLSearchParams({ ...fields, md5sum: sum }).toString();
};
it('takes money through Tpay only after Tpay itself confirms it, and gives it back once', async () => {
  let state = 'pending';
  let refunds: { refundId: string; status: string; amount: number }[] = [];
  let lose = false;
  answer = (url, body) => {
    if (url.pathname === '/oauth/auth')
      return body.client_secret === 'tpay-secret' ? json({ access_token: 'T', expires_in: 7200 }) : json({}, 401);
    if (url.pathname.endsWith('/refunds')) {
      if (body) {
        refunds.push({ refundId: `rf_${refunds.length + 1}`, status: 'new', amount: body.amount });
        if (lose) throw new Error('lost');
      }
      return json({ result: 'success', refundsList: refunds });
    }
    const paid = { result: 'success', transactionId: 'ta_1', status: state, amount: 50, currency: 'PLN' };
    return json(body ? { ...paid, transactionPaymentUrl: 'https://secure.tpay.com/?t=1' } : paid);
  };
  const told: any[] = [];
  addAction('shop:refund', (_order: Order, what: any) => void told.push(what), 10, 'test');
  const one = await order('tpay');
  expect(await startPayment(one, 'https://shop.example/back')).toBe('https://secure.tpay.com/?t=1');
  const [payment] = await paymentsOf(one.id);
  const asked = seen.find((call) => call.url === 'https://api.tpay.com/transactions')!;
  expect([
    asked.body.amount,
    asked.body.hiddenDescription,
    asked.body.callbacks.notification.url,
    asked.headers.get('authorization'),
  ]).toEqual([50, payment.reference, expect.stringContaining('/pressa/shop/notify?by=tpay'), 'Bearer T']);
  expect(await report('tpay', tpayReport(payment.reference, {}, 'other'))).toBe(400);
  // A good sum is not enough while Tpay says that the money is not there.
  expect(await report('tpay', tpayReport(payment.reference))).toBe(200);
  expect(await status(one)).toBe('new');
  state = 'correct';
  const url = new URL('http://localhost:4321/pressa/shop/notify?by=tpay');
  const reply = await pluginRoute('shop/notify')!({
    request: new Request(url, { method: 'POST', body: tpayReport(payment.reference) }),
    url,
    user: null,
    address: '',
    sure: false,
  });
  expect(await reply.text()).toBe('TRUE');
  expect(await status(one)).toBe('paid');

  // The answer about a part gets lost, and asking again finds that refund instead of making another.
  lose = true;
  await expect(refundPayment(payment.id, 2000, null)).rejects.toThrow('nie wykona się dwa razy');
  lose = false;
  const [part] = await refundsOf(one.id);
  expect(await sendRefund(part.id)).toBe('waiting');
  expect(refunds).toHaveLength(1);
  expect(told).toEqual([]);
  refunds = refunds.map((refund) => ({ ...refund, status: 'done' }));
  await refreshRefunds();
  await refreshRefunds();
  expect(told).toEqual([{ amount: 2000, currency: 'PLN', operator: 'tpay', reference: part.reference, whole: false }]);
  expect(await status(one)).toBe('paid');
  expect(await refundPayment(payment.id, 3000, null)).toBe('waiting');
  refunds = refunds.map((refund) => ({ ...refund, status: 'done' }));
  await refreshRefunds();
  expect(told.at(-1)).toMatchObject({ amount: 3000, whole: true });
  expect(await status(one)).toBe('refunded');
});
