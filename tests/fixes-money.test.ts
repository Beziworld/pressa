import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { presta } from '../plugins/import-shop/presta.ts';
import { bringOne } from '../plugins/import-shop/plugin.ts';
import { emptyTally, type Source, type Tally } from '../plugins/import-shop/model.ts';
import { woo, type Ask } from '../plugins/import-shop/woo.ts';
import { findAccess, type Access } from '../plugins/members/model.ts';
import { after, renewAccess } from '../plugins/members/money.ts';
import { draftCase } from '../plugins/shop/cases.ts';
import { itemsOf, priceOf, setStock, today } from '../plugins/shop/catalog.ts';
import { correctOrder, differenceOf } from '../plugins/shop/hand.ts';
import { findOrder, linesOf, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { paymentsOf, refundPayment, refundsOf, settle } from '../plugins/shop/payments.ts';
import { findVoucher, makeVoucher } from '../plugins/shop/vouchers.ts';
import * as allegro from '../plugins/shop-markets/allegro.ts';
import { saveKeys } from '../plugins/shop-markets/market.ts';
import { sendOrders } from '../plugins/shop-office/base.ts';
import { all, get, insert, now, run } from '../src/core/db.ts';
import { addAction, addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { noticesFor } from '../src/core/notices.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost, type Post } from '../src/core/posts.ts';
import { sign } from '../src/core/render.ts';
import { runNow } from '../src/core/schedule.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

const sent: Message[] = [];
const DAY = 864e5;
let answer: (url: URL, body: any, method: string) => unknown = () => ({});
const asked: { path: string; method: string; body: any }[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  asked.length = 0;
  for (const name of ['shop', 'members', 'shop-office', 'shop-markets']) stopPlugin(name);
  await setOption('admin_email', 'office@example.com');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { stripe: true, stripe_key: encrypt('sk_live_x'), account: '11', transfer: true });
  await setOption('plugin_members', {});
  await setOption('plugin_shop-office', {});
  await setOption('shop_ksef_token', '');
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
  await togglePlugin('shop', true);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
    const request = new Request(input, init);
    const text = await request.text();
    const url = new URL(request.url);
    const body = request.headers.get('content-type')?.includes('json') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
    asked.push({ path: url.pathname, method: request.method, body });
    const said = await answer(url, body, request.method);
    if (said === null) throw new TypeError('broken');
    return Response.json(said);
  });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

let keys = 0;
/** An order for pieces at 50 zł each, of which a gift card pays a part. */
async function order({
  pieces = 2,
  card = 0,
  payment = 'stripe',
  later = false,
}: { pieces?: number; card?: number; payment?: string; later?: boolean } = {}): Promise<{ order: Order; code: string }> {
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: `Mug ${++keys}`,
    meta: { shop_kind: 'simple', shop_price: '50', shop_sku: `M-${keys}` },
  });
  const [item] = await itemsOf(post.id);
  await setStock(item.id, 9, '', null);
  const { voucher } = await makeVoucher(card || 100, { key: `card-${keys}` });
  const made = await placeOrder({
    key: `money-${keys}`,
    email: 'ola@example.com',
    userId: null,
    visitor: '',
    lines: [
      { item: (await itemsOf(post.id))[0], post, fields: {}, price: priceOf(item), quantity: pieces, total: 5000 * pieces, problem: '' },
    ],
    shipping: null,
    currency: 'PLN',
    ...(card ? { voucher } : {}),
    payment: { id: payment, name: payment, about: '', text: '', fee: 0, later, hold: 60 },
    data: {
      address: { name: 'Ola Nowak', street: 'S 1', postcode: '00-001', city: 'W', country: 'PL' },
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
  return { order: made.order, code: voucher.code };
}
/** Pays online for what the card has not covered. */
async function paid(one: Order): Promise<number> {
  const id = await insert('shop_payments', {
    order_id: one.id,
    operator: 'stripe',
    reference: `ref-${one.id}`,
    outside_id: 'pi_1',
    amount: one.total - one.voucher_total,
    refunded: 0,
    currency: 'PLN',
    status: 'paid',
    created_at: now(),
  });
  await moveOrder(one, 'paid', null);
  return id;
}
const fresh = async (one: Order): Promise<Order> => (await findOrder(one.id))!;
const balance = async (code: string): Promise<number> => Number((await findVoucher(code))!.balance);
const good = (): object => ({ id: `re_${++keys}`, status: 'succeeded' });
async function press(action: string, fields: Record<string, string>): Promise<unknown> {
  const boss =
    (await findUser(Number((await get('SELECT id FROM {users} ORDER BY id'))?.id ?? 0))) ?? (await account('boss', 'administrator'));
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const screen = screens().find((one) => one.plugin === 'shop' && one.slug === 'orders')!;
  return screen.actions![action](form, { user: boss, url: new URL('http://localhost/admin/x/shop/orders') } as any);
}

it('gives the gift card back with the whole order and not with the part paid online', async () => {
  answer = good;
  const { order: one, code } = await order({ card: 6000 });
  const payment = await paid(one);
  const told: boolean[] = [];
  addAction('shop:refund' as `${string}:${string}`, (_order: Order, back: { whole: boolean }) => void told.push(back.whole), 10, 'test');
  await refundPayment(payment, 1000, null);
  await refundPayment(payment, 3000, null);
  expect([(await fresh(one)).status, await balance(code), told]).toEqual(['paid', 0, [false, false]]);
  const notes = (await all("SELECT text FROM {shop_events} WHERE kind = 'note' ORDER BY id")).map((row) => row.text);
  expect(notes.filter((text) => text.includes('kart'))).toHaveLength(1);
  // The person who runs the shop says that everything came back.
  await moveOrder(await fresh(one), 'refunded', null);
  expect([(await fresh(one)).status, await balance(code)]).toEqual(['refunded', 6000]);
});
it('gives the gift card back once when every piece was returned and the online part went back', async () => {
  answer = good;
  const { order: one, code } = await order({ card: 6000 });
  const payment = await paid(one);
  await moveOrder(await fresh(one), 'sent', null);
  const [line] = await linesOf(one.id);
  const back = async (pieces: number): Promise<void> => {
    const id = await draftCase(
      await fresh(one),
      'return',
      { name: 'Ola', email: 'ola@example.com', reason: '', wants: '', language: 'pl', pieces: new Map([[Number(line.id), pieces]]) },
      14,
    );
    await run("UPDATE {shop_cases} SET status = 'open', sent_at = ? WHERE id = ?", now(), id);
  };
  await back(1);
  await refundPayment(payment, 2000, null);
  expect([(await fresh(one)).status, await balance(code)]).toEqual(['sent', 0]);
  await back(1);
  await refundPayment(payment, 2000, null);
  expect([(await fresh(one)).status, await balance(code)]).toEqual(['refunded', 6000]);
});
const correction = async (one: Order, pieces: number): Promise<Order> => {
  const before = await fresh(one);
  const [line] = await linesOf(one.id);
  return correctOrder(
    before,
    {
      seen: before.updated_at,
      email: before.email,
      phone: '',
      address: before.data.address,
      company: '',
      nip: '',
      lines: new Map([[Number(line.id), { quantity: pieces, price: 5000 }]]),
      add: [],
      loose: [],
      shipping: null,
    },
    (await account(`clerk${++keys}`, 'administrator')).id,
  );
};
it('stops asking for money that a repeated refund has given back', async () => {
  const { order: one } = await order();
  const payment = await paid(one);
  expect(differenceOf(await correction(one, 1))).toBe(-5000);
  answer = () => null;
  await expect(press('refund', { payment: String(payment), amount: '50' })).rejects.toThrow('nie wiadomo');
  expect(differenceOf(await fresh(one))).toBe(-5000);
  answer = good;
  await press('again', { refund: String((await refundsOf(one.id))[0].id) });
  expect(differenceOf(await fresh(one))).toBe(0);
});
it('counts a refund once when the operator confirms it after its answer was lost', async () => {
  const { order: one } = await order({ pieces: 3 });
  const payment = await paid(one);
  await correction(one, 1);
  answer = () => null;
  await expect(press('refund', { payment: String(payment), amount: '50' })).rejects.toThrow('nie wiadomo');
  const [{ reference }] = await refundsOf(one.id);
  const report = { reference: '', outside: 're_1', state: 'paid' as const, refund: reference };
  await settle('stripe', report as any);
  await settle('stripe', report as any);
  expect(differenceOf(await fresh(one))).toBe(-5000);
  answer = good;
  await press('refund', { payment: String(payment), amount: '20' });
  expect(differenceOf(await fresh(one))).toBe(-3000);
});
it('knows about older refunds when an order is corrected', async () => {
  answer = good;
  const { order: one } = await order({ pieces: 3 });
  const payment = await paid(one);
  await refundPayment(payment, 5000, null);
  expect(differenceOf(await correction(one, 2))).toBe(0);
  // Everything is even now, so the next correction counts from here.
  const next = await correction(one, 1);
  expect(differenceOf(next)).toBe(-5000);
  await press('refund', { payment: String(payment), amount: '50' });
  expect(differenceOf(await fresh(one))).toBe(0);
  expect(differenceOf(await correction(one, 2))).toBe(5000);
  // The money came in cash, which no payment online shows.
  await press('squared', { id: String(one.id) });
  expect(differenceOf(await correction(one, 1))).toBe(-5000);
  expect((await paymentsOf(one.id)).map((row) => row.refunded)).toEqual([10000]);
});

it('starts an offer on Allegro again only when it had ended without pieces', async () => {
  await togglePlugin('shop-markets', true);
  await saveKeys('allegro', { access: 'a', refresh: 'r', until: Date.now() + 1e7, event: '1' });
  const reasons: Record<string, object> = {
    1: { status: 'ENDED', endedBy: 'USER' },
    2: { status: 'ENDED', endedBy: 'EMPTY_STOCK' },
    3: { status: 'ENDED' },
    4: { status: 'ENDED', endedBy: 'ADMIN' },
    5: { status: 'ACTIVE' },
  };
  const { order: one } = await order();
  const [line] = await linesOf(one.id);
  const [item] = await all('SELECT sku FROM {shop_items} WHERE id = ?', line.item_id);
  answer = (url, _body, method) =>
    url.pathname === '/sale/offers'
      ? {
          offers: Object.keys(reasons).map((id) => ({
            id,
            external: { id: item.sku },
            stock: { available: 0 },
            publication: { status: 'ENDED' },
          })),
        }
      : method === 'GET'
        ? { id: url.pathname.split('/').at(-1), publication: reasons[url.pathname.split('/').at(-1)!] }
        : {};
  const settings = { allegro: true, allegro_renew: true };
  await allegro.bringOffers(settings);
  await allegro.sendStock(settings);
  const told = (): unknown[] => asked.filter((call) => call.method === 'PATCH').map((call) => [call.path.split('/').at(-1), call.body]);
  expect(told()).toEqual([
    ['2', { stock: { available: 7 }, publication: { status: 'ACTIVE' } }],
    ['5', { stock: { available: 7 } }],
  ]);
  const count = asked.length;
  await allegro.sendStock(settings);
  expect(asked.length).toBe(count);
});

it('tells BaseLinker to collect only what the gift card has not paid', async () => {
  const orders: any[] = [];
  answer = (_url, body) => {
    if (body.method === 'addOrder') orders.push(JSON.parse(body.parameters));
    return { status: 'SUCCESS', order_id: orders.length };
  };
  const collect = (one: any): number =>
    Math.round((one.delivery_price + one.products.reduce((sum: number, row: any) => sum + row.price_brutto * row.quantity, 0)) * 100);
  await order({ card: 3333, payment: 'cod', later: true, pieces: 3 });
  await order({ payment: 'cod', later: true });
  await sendOrders({ base_token: encrypt('t') }, '2000');
  expect(orders.map((one) => [one.payment_method_cod, one.paid, collect(one)])).toEqual([
    [true, false, 11667],
    [true, false, 10000],
  ]);
  expect(orders[0].products.every((row: any) => row.price_brutto > 0) && orders[0].delivery_price >= 0).toBe(true);
  expect(orders[1]).toMatchObject({ delivery_price: 0, products: [{ price_brutto: 50 }] });
});

const plan = (price: string, title: string): Promise<Post> =>
  savePost({ type: 'plan', status: 'publish', title, meta: { mb_price: price, mb_every: 'm1' } });
async function send(route: string, fields: Record<string, string>, user: User): Promise<void> {
  const stamp = String(Date.now() - 60_000);
  const body = new FormData();
  for (const [name, value] of Object.entries({
    stamp,
    check: sign(`members:${stamp}`),
    key: `key-of-the-form-number-${++keys}`,
    ...fields,
  }))
    body.set(name, value);
  const url = new URL(`http://localhost:4321/pressa/members/${route}`);
  const request = new Request(url, { method: 'POST', body });
  const visit = { request, url, user, address: '1.1.1.1', sure: false };
  await duringVisit(visit, () => pluginRoute(`members/${route}`)!(visit));
}
const mine = async (): Promise<Access> => (await findAccess(1))!;
const pay = async (id: number): Promise<Access> => {
  await moveOrder((await findOrder(id))!, 'paid', null);
  return mine();
};
/** Somebody with the basic plan, whose next period waits for payment. */
async function member(): Promise<{ ola: User; plans: Record<'cheap' | 'basic' | 'gold', Post>; renewal: number; end: string }> {
  await togglePlugin('members', true);
  const plans = { cheap: await plan('20', 'Mały'), basic: await plan('40', 'Podstawowy'), gold: await plan('100', 'Złoty') };
  const ola = (await findUser(
    await saveUser({
      login: `ola${++keys}`,
      email: `ola${keys}@example.com`,
      name: 'Ola',
      role: 'subscriber',
      password: 'something-long-55',
    }),
  ))!;
  await send('buy', { kind: 'plan', id: String(plans.basic.id), payment: 'transfer' }, ola);
  await pay((await mine()).last_order_id!);
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + DAY / 2).toISOString());
  await renewAccess();
  const { last_order_id: renewal, until } = await mine();
  return { ola, plans, renewal: renewal!, end: after(Date.parse(until!), 'm1').slice(0, 10) };
}
const change = (post: Post, user: User): Promise<void> =>
  send('change', { access: '1', do: 'plan', plan: String(post.id), payment: 'transfer' }, user);

it('prolongs the plan that was paid for and keeps the cheaper one for the period after it', async () => {
  const { ola, plans, renewal, end } = await member();
  await change(plans.cheap, ola);
  let access = await pay(renewal);
  expect([access.ref, access.price, access.next_ref, access.until!.slice(0, 10)]).toEqual([plans.basic.id, 4000, plans.cheap.id, end]);
  await run('UPDATE {mb_access} SET until = ?', new Date(Date.now() + DAY / 2).toISOString());
  await renewAccess();
  access = await pay((await mine()).last_order_id!);
  expect([access.ref, access.price, access.next_ref]).toEqual([plans.cheap.id, 2000, null]);
});
it('counts a renewal paid while a dearer plan waits for payment, and then the dearer plan', async () => {
  const { ola, plans, renewal, end } = await member();
  await change(plans.gold, ola);
  const upgrade = (await mine()).last_order_id!;
  let access = await pay(renewal);
  expect([access.ref, access.until!.slice(0, 10), access.next_ref, access.last_order_id]).toEqual([
    plans.basic.id,
    end,
    plans.gold.id,
    upgrade,
  ]);
  // Later states of the same order change nothing.
  await run("UPDATE {shop_orders} SET status = 'packing' WHERE id = ?", renewal);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await moveOrder((await findOrder(renewal))!, 'paid', null);
  expect((await mine()).until!.slice(0, 10)).toBe(end);
  access = await pay(upgrade);
  expect([access.ref, access.price, access.next_ref, access.last_order_id]).toEqual([plans.gold.id, 10000, null, null]);
});
it('tells the owner about a payment for a plan that a newer one has replaced', async () => {
  const { ola, plans, renewal } = await member();
  await change(plans.gold, ola);
  const { until } = await pay((await mine()).last_order_id!);
  sent.length = 0;
  const access = await pay(renewal);
  expect([access.ref, access.until, sent.filter((message) => message.to === 'office@example.com').length]).toEqual([
    plans.gold.id,
    until,
    1,
  ]);
});
it('follows orders of members made before they carried their plan', async () => {
  const { ola, plans, renewal, end } = await member();
  const { data } = (await findOrder(renewal))!;
  await run('UPDATE {shop_orders} SET data = ? WHERE id = ?', JSON.stringify({ ...data, plan: undefined }), renewal);
  await change(plans.cheap, ola);
  const access = await pay(renewal);
  expect([access.ref, access.next_ref, access.until!.slice(0, 10)]).toEqual([plans.basic.id, plans.cheap.id, end]);
});

const answers =
  (map: Record<string, unknown>): Ask =>
  async (path) => {
    const key = Object.keys(map).find((one) => path.startsWith(one));
    if (!key) throw new Error(`no answer for ${path}`);
    return { data: map[key], headers: {} };
  };
async function bring(source: Source, update = false): Promise<Tally> {
  const tally = emptyTally();
  const author = (await account(`importer${++keys}`, 'administrator')).id;
  for (const item of (await source.products!(1)).items) await bringOne('products', item, author, tally, { products: true, update });
  return tally;
}
it('leaves promotions set here when prices come from PrestaShop, which does not tell about its own', async () => {
  const text = (value: string): object[] => [{ id: '1', value }];
  const source = (price: string): Source =>
    presta(
      answers({
        'products?': {
          products: [
            {
              id: 3,
              name: text('Lampa'),
              link_rewrite: text('lampa'),
              active: '1',
              price,
              id_tax_rules_group: '1',
              reference: 'L',
              associations: { combinations: [{ id: 9 }] },
            },
            { id: 4, name: text('Kosz'), link_rewrite: text('kosz'), active: '1', price, id_tax_rules_group: '1', reference: 'K' },
          ],
        },
        'manufacturers?': { manufacturers: [] },
        'combinations?': { combinations: [{ id: 9, reference: 'L-C', price: '0', associations: {} }] },
        'stock_availables?': { stock_availables: [{ id_product_attribute: '9', quantity: '3' }] },
      }),
      'https://old.example',
      { rates: { 1: 0 } },
    );
  await bring(source('100'));
  const [lamp, basket] = await all<{ id: number }>("SELECT id FROM {posts} WHERE type = 'product' ORDER BY id");
  await savePost({ meta: { shop_variants: [{ name: '9', sku: 'L-C', price: '100', sale_price: '80' }] } }, lamp.id);
  await savePost({ meta: { shop_sale_price: '70', shop_sale_from: '2027-01-01', shop_sale_to: '2999-01-31' } }, basket.id);
  await bring(source('110'), true);
  expect((await itemsOf(lamp.id)).map((item) => [item.price, item.sale_price])).toEqual([[11000, 8000]]);
  expect((await itemsOf(basket.id)).map((item) => [item.price, item.sale_price, item.sale_from, item.sale_to])).toEqual([
    [11000, 7000, '2027-01-01', '2999-01-31'],
  ]);
});
it('keeps the days of promotions on variants from WooCommerce', async () => {
  const source = (windows: [string | null, string | null][]): Source =>
    woo(
      answers({
        'products/categories': [],
        'products?': [{ id: 11, name: 'Kubek', type: 'variable', status: 'publish', slug: 'kubek', attributes: [] }],
        'products/11/variations': windows.map(([from, to], index) => ({
          id: 20 + index,
          sku: `V-${index}`,
          regular_price: '20',
          sale_price: '15',
          date_on_sale_from: from,
          date_on_sale_to: to,
          attributes: [{ name: 'Rozmiar', option: `R${index}` }],
        })),
      }),
      { gross: true },
    );
  const nowOf = async (): Promise<number[]> => {
    const [post] = await all<{ id: number }>("SELECT id FROM {posts} WHERE type = 'product'");
    return (await itemsOf(post.id)).map((item) => priceOf(item).now);
  };
  const same: [string, string] = ['2998-01-01T00:00:00', '2999-01-31T23:59:59'];
  expect((await bring(source([same, same]))).problems).toEqual([]);
  expect(await nowOf()).toEqual([2000, 2000]);
  const [{ id }] = await all<{ id: number }>("SELECT id FROM {posts} WHERE type = 'product'");
  expect((await itemsOf(id)).map((item) => [item.sale_price, item.sale_from, item.sale_to])).toEqual([
    [1500, '2998-01-01', '2999-01-31'],
    [1500, '2998-01-01', '2999-01-31'],
  ]);
  // Different days do not fit into one product, so only what runs now is taken, and somebody hears about it.
  const tally = await bring(source([[null, '2999-01-31T23:59:59'], same]), true);
  expect([await nowOf(), tally.problems.length]).toEqual([[1500, 2000], 1]);
  expect((await itemsOf(id)).map((item) => item.sale_to)).toEqual(['2999-01-31', '2999-01-31']);
});

const SELLER = { seller_name: 'Sklep', seller_nip: '1111111111', seller_street: 'Długa 1', seller_city: '00-001 Warszawa' };
const configure = async (more: object): Promise<void> => setOption('plugin_shop', { ...option<object>('plugin_shop', {}), ...more });
it('warns that invoices for companies do not reach KSeF until somebody says another program sends them', async () => {
  const boss = await account('boss', 'administrator');
  const notice = async (): Promise<string> => {
    await runNow('shop/certificates');
    return noticesFor(boss).find((one) => one.plugin === 'shop')?.text ?? '';
  };
  expect(await notice()).toBe('');
  await configure(SELLER);
  expect(await notice()).toBe('');
  await configure({ invoices: 'companies' });
  expect(await notice()).toContain('1 stycznia 2027');
  await configure({ ksef_outside: true });
  expect(await notice()).toBe('');
  await configure({ ksef_outside: false });
  expect(await notice()).not.toBe('');
  await togglePlugin('shop-office', true);
  await setOption('plugin_shop-office', { books: 'fakturownia' });
  expect(await notice()).toBe('');
  await setOption('plugin_shop-office', {});
  await configure({ ksef: 'prod', ksef_token: encrypt('t') });
  expect(await notice()).toBe('');
});
it('warns before a token of KSeF may stop working', async () => {
  const boss = await account('boss', 'administrator');
  const at = async (day: string): Promise<string> => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(`${day}T10:00:00Z`) });
    await runNow('shop/certificates');
    return noticesFor(boss).find((one) => one.plugin === 'shop')?.text ?? '';
  };
  await configure({ ...SELLER, ksef: 'prod', ksef_token: encrypt('old') });
  await setOption('shop_ksef_token', '');
  expect([await at('2027-10-20'), (await at('2027-11-16')).includes('za 14 dni')]).toEqual(['', true]);
  expect(sent.map((message) => message.subject)).toEqual(['Sprawdź ważność tokena KSeF']);
  // Saving other settings changes nothing, although the token is encrypted anew.
  vi.setSystemTime(Date.parse('2027-02-01T10:00:00Z'));
  await configure({ ksef_token: encrypt('old'), invoice_note: 'x' });
  expect(await at('2027-05-01')).toBe('');
  vi.setSystemTime(Date.parse('2027-02-01T10:00:00Z'));
  await configure({ ksef_token: encrypt('new') });
  expect([await at('2027-03-01'), (await at('2027-04-25')).includes('za 7 dni')]).toEqual(['', true]);
  vi.setSystemTime(Date.parse('2027-10-05T10:00:00Z'));
  await configure({ ksef_token: encrypt('newest') });
  expect([await at('2028-01-05'), (await at('2028-09-20')).includes('za 14 dni')]).toEqual(['', true]);
  expect((await at('2028-10-06')).includes('mógł stracić')).toBe(true);
  await configure({ ksef_by: 'certificate' });
  expect(await at('2028-10-06')).toBe('');
});
