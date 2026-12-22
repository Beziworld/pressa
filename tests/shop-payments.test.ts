import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { itemsOf, priceOf, setStock } from '../plugins/shop/catalog.ts';
import { p24Sign, payuSigned, stripeSigned } from '../plugins/shop/gateways.ts';
import { findOrder, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { expireUnpaid, paymentsOf, refundPayment, refundsOf, sendRefund, startPayment } from '../plugins/shop/payments.ts';
import { all, count, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { isForeignRoute, pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

/** Pretended operators that check what they get as the real ones do, and remember it. */
const seen: { url: string; method: string; body: any; headers: Headers }[] = [];
let answer: (url: URL, body: any) => Response | Promise<Response>;
const sent: Message[] = [];
const json = (data: unknown, status = 200): Response => Response.json(data, { status });
const KEYS = { p24: true, p24_merchant: '1234', p24_crc: encrypt('crc-key'), p24_reports: encrypt('reports'), payu: true, payu_pos: '300746', payu_client: '300746', payu_secret: encrypt('client-secret'), payu_second: encrypt('second'), stripe: true, stripe_key: encrypt('sk_live_x'), stripe_hook: encrypt('whsec_x'), account: 'PL00' };
beforeEach(async () => {
  await freshSite();
  seen.length = 0;
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', KEYS);
  await togglePlugin('shop', true);
  addFilter('mail.transport', () => ({ name: 'test', send: async (message) => { sent.push(message); } }), 10, 'test');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const text = String(init.body ?? '');
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : text ? JSON.parse(text) : null;
    seen.push({ url: input, method: init.method ?? 'GET', body, headers: new Headers(init.headers) });
    return answer(url, body);
  });
});
afterEach(async () => { vi.unstubAllGlobals(); vi.restoreAllMocks(); removeOwner('test'); await setOption('active_plugins', []); syncPlugins(); });

let keys = 0;
async function order(payment: string): Promise<Order> {
  const post = await savePost({ type: 'product', status: 'publish', title: `Mug ${++keys}`, meta: { shop_kind: 'simple', shop_price: '50' } });
  const [item] = await itemsOf(post.id);
  await setStock(item.id, 3, '', null);
  const line = { item: (await itemsOf(post.id))[0], post, fields: {}, price: priceOf(item), quantity: 1, total: 5000, problem: '' as const };
  return (await placeOrder({ key: `pay-${keys}`, email: 'ola@example.com', userId: null, visitor: '', lines: [line], shipping: null, currency: 'PLN', payment: { id: payment, name: payment, about: '', text: '', fee: 0, later: false, hold: 60 }, data: { address: { name: 'Ola Nowak', street: '', postcode: '', city: '', country: 'PL' }, phone: '', company: '', nip: '', note: '', language: 'pl', shippingName: '', paymentName: '', paymentText: '', extra: [], consents: [] } })).order;
}
const stock = async (one: Order): Promise<number> => Number((await all('SELECT i.stock FROM {shop_items} i JOIN {shop_lines} l ON l.item_id = i.id WHERE l.order_id = ?', one.id))[0].stock);
const status = async (one: Order): Promise<string> => (await findOrder(one.id))!.status;
async function report(by: string, body: string, headers: Record<string, string> = {}): Promise<number> {
  const url = new URL(`http://localhost:4321/pressa/shop/notify?by=${by}`);
  return (await pluginRoute('shop/notify')!({ request: new Request(url, { method: 'POST', body, headers }), url, user: null, address: '', sure: false })).status;
}
const p24Fields = (reference: string, more = {}) => { const fields = { merchantId: 1234, posId: 1234, sessionId: reference, amount: 5000, originAmount: 5000, currency: 'PLN', orderId: 777, methodId: 154, statement: 'p24-A-B/1' , ...more }; return JSON.stringify({ ...fields, sign: p24Sign(fields, 'crc-key') }); };
const p24 = (url: URL): Response => (url.pathname.endsWith('/register') ? json({ data: { token: 'TOK-1' }, responseCode: 0 }) : url.pathname.endsWith('/verify') ? json({ data: { status: 'success' }, responseCode: 0 }) : url.pathname.includes('/by/sessionId/') ? json({ data: { orderId: 777, amount: 5000 } }) : json({ data: [] }, 201));
const stripeReport = (reference: string, more = {}, type = 'checkout.session.completed'): [string, Record<string, string>] => {
  const body = JSON.stringify({ type, data: { object: { id: 'cs_1', client_reference_id: reference, payment_intent: 'pi_1', payment_status: 'paid', status: 'complete', amount_total: 5000, currency: 'pln', ...more } } });
  const time = Math.floor(Date.now() / 1000);
  return [body, { 'stripe-signature': `t=${time},v0=zz,v1=${createHmac('sha256', 'whsec_x').update(`${time}.${body}`).digest('hex')}` }];
};

it('checks the signatures of all three operators', () => {
  // The order of fields and plain slashes belong to the signature.
  expect(p24Sign({ sessionId: 'a/ż', merchantId: 1 }, 'k')).toBe(createHash('sha384').update('{"sessionId":"a/ż","merchantId":1,"crc":"k"}').digest('hex'));
  const md5 = createHash('md5').update('{"a":1}second').digest('hex');
  expect(payuSigned('{"a":1}', `sender=checkout;signature=${md5};algorithm=MD5;content=DOCUMENT`, 'second')).toBe(true);
  for (const [body, header, key] of [['{"a":2}', `signature=${md5};algorithm=MD5`, 'second'], ['{"a":1}', `signature=${md5};algorithm=SHA`, 'second'], ['{"a":1}', '', 'second'], ['{"a":1}', `signature=${md5};algorithm=MD5`, '']]) expect(payuSigned(body, header, key)).toBe(false);
  const sign = (time: number) => `t=${time},v1=${createHmac('sha256', 'k').update(`${time}.x`).digest('hex')}`;
  expect([stripeSigned('x', sign(1000), 'k', 1_000_000), stripeSigned('x', sign(1000), 'k', 1_301_000), stripeSigned('y', sign(1000), 'k', 1_000_000), stripeSigned('x', sign(1000), '', 1_000_000)]).toEqual([true, false, false, false]);
});
it('takes a payment through Przelewy24, once, however often it is reported', async () => {
  answer = p24;
  const one = await order('p24');
  expect(await startPayment(one, 'http://localhost/back')).toBe('https://secure.przelewy24.pl/trnRequest/TOK-1');
  const [register] = seen;
  const [{ reference }] = await paymentsOf(one.id);
  expect(register.body).toMatchObject({ merchantId: 1234, posId: 1234, sessionId: reference, amount: 5000, sign: p24Sign({ sessionId: reference, merchantId: 1234, amount: 5000, currency: 'PLN' }, 'crc-key') });
  expect(register.headers.get('authorization')).toBe(`Basic ${Buffer.from('1234:reports').toString('base64')}`);
  expect(await report('p24', p24Fields(reference).replace('"orderId":777', '"orderId":778'))).toBe(400);
  expect(await status(one)).toBe('new');
  expect(await Promise.all([1, 2, 3].map(() => report('p24', p24Fields(reference))))).toEqual([200, 200, 200]);
  expect(await status(one)).toBe('paid');
  expect(await count("SELECT COUNT(*) FROM {shop_events} WHERE order_id = ? AND text = 'paid'", one.id)).toBe(1);
  expect(seen.find((call) => call.method === 'PUT')!.body.sign).toBe(p24Sign({ sessionId: reference, orderId: 777, amount: 5000, currency: 'PLN' }, 'crc-key'));
});
it('believes PayU only after asking it, and reads its redirect without following it', async () => {
  let state = 'PENDING';
  answer = (url, body) => (url.pathname.endsWith('/authorize') ? json({ access_token: 'T', expires_in: 43199 }) : url.pathname.endsWith('/orders') ? new Response(JSON.stringify({ redirectUri: 'https://secure.payu.com/pay/1', orderId: 'PU1', extOrderId: body.extOrderId }), { status: 302, headers: { location: 'https://secure.payu.com/pay/1' } }) : json({ orders: [{ orderId: 'PU1', extOrderId: 'x', status: state, totalAmount: '5000', currencyCode: 'PLN' }] }));
  const one = await order('payu');
  expect(await startPayment(one, 'http://localhost/back')).toBe('https://secure.payu.com/pay/1');
  expect(seen[1].body).toMatchObject({ merchantPosId: '300746', totalAmount: '5000', currencyCode: 'PLN', products: [{ unitPrice: '5000', quantity: '1' }] });
  const [{ reference }] = await paymentsOf(one.id);
  const body = JSON.stringify({ order: { orderId: 'PU1', extOrderId: reference, status: 'COMPLETED', totalAmount: '5000', currencyCode: 'PLN' } });
  const headers = { 'openpayu-signature': `sender=checkout;signature=${createHash('md5').update(`${body}second`).digest('hex')};algorithm=MD5;content=DOCUMENT` };
  await report('payu', body, headers);
  expect(await status(one)).toBe('new');
  state = 'COMPLETED';
  answer = (url) => (url.pathname.endsWith('/authorize') ? json({ access_token: 'T', expires_in: 43199 }) : json({ orders: [{ orderId: 'PU1', extOrderId: reference, status: state, totalAmount: '5000', currencyCode: 'PLN' }] }));
  expect(await report('payu', body, headers)).toBe(200);
  expect(await status(one)).toBe('paid');
  expect(await report('payu', body, {})).toBe(400);
});
it('waits with Stripe until the money is really there', async () => {
  answer = () => json({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1' });
  const one = await order('stripe');
  await startPayment(one, 'http://localhost/back');
  const [{ reference }] = await paymentsOf(one.id);
  expect(seen[0].body).toMatchObject({ mode: 'payment', client_reference_id: reference, 'line_items[0][price_data][unit_amount]': '5000', 'line_items[0][price_data][currency]': 'pln' });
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
  answer = () => { throw new Error('down'); };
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
  answer = () => { throw new Error('timeout'); };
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
  const body = JSON.stringify({ type: 'refund.updated', data: { object: { id: 're_9', status: 'succeeded', metadata: { reference: (await refundsOf(one.id)).at(-1)!.reference } } } });
  const time = Math.floor(Date.now() / 1000);
  expect(await report('stripe', body, { 'stripe-signature': `t=${time},v1=${createHmac('sha256', 'whsec_x').update(`${time}.${body}`).digest('hex')}` })).toBe(200);
  expect(await status(one)).toBe('refunded');
});
it('takes no real money in a test copy and lets only the reports in from outside', async () => {
  const one = await order('p24');
  await setOption('environment', 'test');
  await expect(startPayment(one, 'x')).rejects.toThrow('wyłączona');
  await setOption('plugin_shop', { ...KEYS, p24_sandbox: true });
  answer = p24;
  expect(await startPayment(one, 'x')).toContain('sandbox');
  expect([isForeignRoute('/pressa/shop/notify'), isForeignRoute('/pressa/shop/order'), isForeignRoute('/admin')]).toEqual([true, false, false]);
});
