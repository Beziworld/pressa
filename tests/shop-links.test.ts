import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { itemsOf, setStock, today } from '../plugins/shop/catalog.ts';
import { correct, issue, sellerOf } from '../plugins/shop/invoices.ts';
import { linkOf, linksOf, retryLinks } from '../plugins/shop/links.ts';
import { findOrder, linesOf, moveOrder, setTracking, type Order } from '../plugins/shop/orders.ts';
import { accountOf, BOOKS } from '../plugins/shop-office/books.ts';
import { bringParcels, bringStock, matchItems, sendCancels, sendOrders, sendStock as sendBaseStock } from '../plugins/shop-office/base.ts';
import { epp, inPolish } from '../plugins/shop-office/epp.ts';
import * as allegro from '../plugins/shop-markets/allegro.ts';
import * as amazon from '../plugins/shop-markets/amazon.ts';
import { readKeys, saveKeys, takeOrder, tieByHand, type Sold } from '../plugins/shop-markets/market.ts';
import { bringReturns, refundReturn, sendBills, sendRefusals } from '../plugins/shop-markets/returns.ts';
import { answerCase, casesOf } from '../plugins/shop/cases.ts';
import { all, get, run } from '../src/core/db.ts';
import { addAction, addFilter, removeOwner } from '../src/core/hooks.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { savePluginSettings, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { runNow } from '../src/core/schedule.ts';
import { account, freshSite } from './setup.ts';

interface Call {
  method: string;
  url: URL;
  headers: Headers;
  body: any;
  text: string;
}
let calls: Call[] = [];
let mails = 0;
type Answer = (call: Call) => unknown;
/** Stands in for a service. A number is a status, `null` a connection that breaks. */
function serve(answers: Record<string, Answer>): void {
  vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
    const request = new Request(input, init);
    const text = await request.text();
    const url = new URL(request.url);
    const type = request.headers.get('content-type') ?? '';
    const call = {
      method: request.method,
      url,
      headers: request.headers,
      text,
      body: type.includes('json') ? JSON.parse(text) : text ? Object.fromEntries(new URLSearchParams(text)) : null,
    };
    calls.push(call);
    const key = Object.keys(answers)
      .filter((one) => `${call.method} ${url.host}${url.pathname}`.includes(one))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) throw new Error(`no answer: ${call.method} ${url}`);
    const answer = await answers[key](call);
    if (answer === null) throw new TypeError('broken');
    return typeof answer === 'number' ? new Response('{"message":"nope"}', { status: answer }) : Response.json(answer);
  });
}
const again = (): Promise<unknown> => run("UPDATE {shop_links} SET next_at = '2000-01-01T00:00:00.000Z'");
beforeEach(async () => {
  await freshSite();
  for (const name of ['shop', 'shop-office', 'shop-markets']) stopPlugin(name);
  calls = [];
  mails = 0;
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { seller_name: 'Żółw', seller_nip: '1111111111', seller_street: 'A 1', seller_city: '00-002 W' });
  for (const name of [
    'shop_markets_allegro',
    'shop_markets_amazon',
    'shop_office_choice',
    'shop_office_since',
    'plugin_shop-office',
    'plugin_shop-markets',
  ])
    await setOption(name, null);
  await togglePlugin('shop', true);
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async () => {
        mails++;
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
async function product(sku: string, stock: number | null, price = '123'): Promise<number> {
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: `Kubek ${sku}`,
    meta: { shop_kind: 'simple', shop_price: price, shop_sku: sku },
  });
  const [item] = await itemsOf(post.id);
  if (stock !== null) await setStock(item.id, stock, '', null);
  return item.id;
}
const sold = (more: Partial<Sold> = {}): Sold => ({
  id: 'x-1',
  email: 'b@example.com',
  phone: '500',
  address: { name: 'Ola N', street: 'S 1', postcode: '00-001', city: 'W', country: 'PL' },
  company: '',
  nip: '',
  note: '',
  currency: 'PLN',
  shipping: 1000,
  shippingName: 'Kurier',
  paymentName: 'Allegro',
  cod: false,
  lines: [{ offer: '', sku: 'K-1', name: 'Kubek', quantity: 2, total: 24600 }],
  ...more,
});
const stockOf = async (id: number): Promise<number> => Number((await get('SELECT stock FROM {shop_items} WHERE id = ?', id))!.stock);

it('takes in an order sold elsewhere once, even with too few pieces, and gives back only what it took', async () => {
  const item = await product('K-1', 1);
  const orders = await Promise.all([takeOrder('allegro', sold()), takeOrder('allegro', sold())]);
  expect(new Set(orders.map((order) => order.id)).size).toBe(1);
  const [order] = orders;
  expect([order.status, order.total, !!order.paid_at, order.data.market, await stockOf(item)]).toEqual([
    'paid',
    25600,
    true,
    { name: 'Allegro', id: 'x-1' },
    0,
  ]);
  expect((await all("SELECT text FROM {shop_events} WHERE kind = 'note'")).map((row) => row.text)).toEqual([
    'W magazynie zabrakło: Kubek K-1: 1.',
  ]);
  await moveOrder(order, 'cancelled', null);
  expect([await stockOf(item), mails]).toEqual([1, 0]);
  const strange = await takeOrder(
    'allegro',
    sold({ id: 'x-2', cod: true, lines: [{ offer: '', sku: 'nobody', name: 'Coś', quantity: 3, total: 1000, rate: '8' }] }),
  );
  expect([
    strange.payment,
    strange.paid_at,
    strange.total,
    (await linesOf(strange.id)).map(({ item_id, name, price, total, rate }) => [item_id, name, price, total, rate]),
  ]).toEqual(['cod', null, 2000, [[null, 'Coś', 333, 1000, '8']]]);
});

const FORM = {
  id: 'form-1',
  messageToSeller: 'Szybko',
  status: 'READY_FOR_PROCESSING',
  buyer: { email: 'x+abc@allegromail.pl', login: 'ola', firstName: 'Ola', lastName: 'N', phoneNumber: '+48500' },
  payment: { type: 'ONLINE' },
  delivery: {
    address: {
      firstName: 'Ola',
      lastName: 'Nowak',
      street: 'Prosta 1',
      city: 'Kraków',
      zipCode: '30-001',
      countryCode: 'PL',
      phoneNumber: '500600700',
    },
    method: { name: 'Allegro Paczkomaty InPost' },
    pickupPoint: { id: 'KRA01', name: 'KRA01', address: { street: 'X 2', zipCode: '30-002', city: 'Kraków' } },
    cost: { amount: '9.99', currency: 'PLN' },
  },
  invoice: {
    required: true,
    address: { street: 'F 3', city: 'Łódź', zipCode: '90-001', countryCode: 'PL', company: { name: 'Firma', taxId: '1111111111' } },
  },
  lineItems: [
    { offer: { id: '77', name: 'Kubek z Allegro', external: { id: 'K-1' } }, quantity: 2, price: { amount: '49.90', currency: 'PLN' } },
  ],
  summary: { totalToPay: { amount: '109.79', currency: 'PLN' } },
};
it('sells on Allegro from the same stock: joins, ties offers, brings orders, tells about stock and parcels', async () => {
  await togglePlugin('shop-markets', true);
  const item = await product('K-1', 5);
  const settings = { allegro: true, allegro_id: 'app', allegro_secret: encrypt('s'), allegro_renew: true, reserve: 1 };
  let agreed = false;
  let events: any[] = [];
  let renewals = 0;
  serve({
    'POST allegro.pl/auth/oauth/device': () => ({
      device_code: 'dev',
      user_code: 'ABC',
      verification_uri_complete: 'https://allegro.pl/skojarz-aplikacje?code=ABC',
      expires_in: 600,
    }),
    'POST allegro.pl/auth/oauth/token': ({ body }) => {
      if (body.grant_type === 'refresh_token') {
        renewals++;
        return { access_token: 'new', refresh_token: 'r2', expires_in: 43199 };
      }
      return agreed ? { access_token: 'a', refresh_token: 'r', expires_in: 43199 } : new Response(null) && 400;
    },
    '/order/event-stats': () => ({ latestEvent: { id: '10' } }),
    '/order/events': ({ url }) => ({ events: events.filter((one) => Number(one.id) > Number(url.searchParams.get('from'))) }),
    '/order/checkout-forms/form-1': () => FORM,
    '/sale/offers': () => ({
      offers: [
        { id: '77', external: { id: 'k-1' }, stock: { available: 9 }, publication: { status: 'ACTIVE' } },
        { id: '78', external: { id: 'other' }, stock: { available: 1 } },
      ],
    }),
    'PATCH api.allegro.pl/sale/product-offers/77': () => ({}),
    'GET api.allegro.pl/sale/product-offers/77': () => ({ publication: { status: 'ENDED', endedBy: 'EMPTY_STOCK' } }),
    '/order/carriers': () => ({ carriers: [{ id: 'INPOST', name: 'InPost' }, { id: 'OTHER' }] }),
    '/order/checkout-forms/form-1/shipments': () => ({ shipments: [] }),
    'PUT api.allegro.pl/order/checkout-forms/form-1/fulfillment': () => ({}),
  });
  await expect(allegro.join({})).rejects.toThrow('identyfikator');
  expect(await allegro.join(settings)).toContain('https://allegro.pl/skojarz');
  await expect(allegro.finishJoin(settings)).rejects.toThrow('Allegro');
  await allegro.join(settings);
  agreed = true;
  expect([await allegro.finishJoin(settings), allegro.isJoined(), allegro.keysOf().device]).toEqual([true, true, undefined]);
  expect(option<string>('shop_markets_allegro', '')).not.toContain('access');
  expect([
    await allegro.bringOffers(settings),
    (await linksOf('allegro', 'offer')).map((link) => [link.ref, link.outside_id, link.known]),
  ]).toEqual([1, [[item, '77', 9]]]);
  const told = (): unknown[] => calls.filter((call) => call.method === 'PATCH').map((call) => call.body);
  expect([await allegro.sendStock(settings), await allegro.sendStock(settings), told()]).toEqual([1, 0, [{ stock: { available: 4 } }]]);
  // The first look only remembers the place; what comes later is taken in.
  expect(await allegro.bringOrders(settings)).toBe(0);
  events = [{ id: '11', type: 'READY_FOR_PROCESSING', order: { checkoutForm: { id: 'form-1' } } }];
  expect([await allegro.bringOrders(settings), await allegro.bringOrders(settings), await stockOf(item)]).toEqual([1, 0, 3]);
  const order = (await findOrder((await linkOf('allegro', 'in', 1))!.ref))!;
  expect([
    order.total,
    order.data.company,
    order.data.address.city,
    order.data.delivery?.name,
    order.data.point,
    order.data.market,
  ]).toEqual([
    10979,
    'Firma',
    'Łódź',
    'Ola Nowak',
    { carrier: 'inpost', code: 'KRA01', name: 'KRA01', address: 'X 2, 30-002, Kraków' },
    { name: 'Allegro', id: 'form-1', login: 'ola' },
  ]);
  await allegro.sendStock(settings);
  expect(told().at(-1)).toEqual({ stock: { available: 2 } });
  await setStock(item, 1, '', null);
  await allegro.sendStock(settings);
  await setStock(item, 8, '', null);
  await allegro.sendStock(settings);
  expect(told().slice(-2)).toEqual([{ stock: { available: 0 } }, { stock: { available: 7 }, publication: { status: 'ACTIVE' } }]);
  await setTracking(order, 'https://inpost.pl/sledzenie/?number=520000000000');
  await moveOrder((await findOrder(order.id))!, 'sent', null);
  await saveKeys('allegro', { ...allegro.keysOf(), until: 1 });
  expect([await allegro.sendParcels(settings), await allegro.sendParcels(settings), renewals, readKeys<any>('allegro').refresh]).toEqual([
    1,
    0,
    1,
    'r2',
  ]);
  expect(calls.filter((call) => /shipments|fulfillment/.test(call.url.pathname) && call.body).map((call) => call.body)).toEqual([
    { carrierId: 'OTHER', waybill: '520000000000', carrierName: 'Przewoźnik' },
    { status: 'SENT' },
  ]);
  events.push({ id: '12', type: 'BUYER_CANCELLED', order: { checkoutForm: { id: 'form-1' } } });
  await allegro.bringOrders(settings);
  expect([(await findOrder(order.id))!.status, (await all("SELECT text FROM {shop_events} WHERE kind = 'note'")).length, mails]).toEqual([
    'sent',
    1,
    0,
  ]);
});
it('withdraws an order cancelled on Allegro before it left, and tries again what broke', async () => {
  const item = await product('K-1', 5);
  await saveKeys('allegro', { access: 'a', refresh: 'r', until: Date.now() + 1e6, event: '1' });
  let down = true;
  const events = [
    { id: '2', type: 'READY_FOR_PROCESSING', order: { checkoutForm: { id: 'form-1' } } },
    { id: '3', type: 'AUTO_CANCELLED', order: { checkoutForm: { id: 'form-1' } } },
  ];
  serve({
    '/order/events': ({ url }) => ({ events: events.filter((one) => Number(one.id) > Number(url.searchParams.get('from'))) }),
    '/order/checkout-forms/form-1': () => (down ? 503 : FORM),
  });
  expect([await allegro.bringOrders({}), (await linksOf('allegro', 'in')).map((link) => [link.status, link.note])]).toEqual([
    0,
    [['waiting', 'Allegro odpowiada: 503 nope']],
  ]);
  down = false;
  await again();
  expect([await allegro.bringOrders({}), (await get('SELECT status FROM {shop_orders}'))!.status, await stockOf(item)]).toEqual([
    1,
    'cancelled',
    5,
  ]);
});

const money = (amount: string): object => ({ amount, currencyCode: 'EUR' });
it('sells on Amazon with amounts that always add up', async () => {
  await togglePlugin('shop-markets', true);
  const item = await product('K-1', 5);
  await setOption('plugin_shop', { ...option<any>('plugin_shop', {}), oss: true, oss_rates: 'DE = 19' });
  const settings = {
    amazon_id: 'i',
    amazon_secret: encrypt('s'),
    amazon_refresh: encrypt('refresh-token-long'),
    amazon_seller: 'SELLER',
    amazon_places: ['A1PA6795UKMFR9'],
  };
  const order = {
    orderId: '111-1',
    salesChannel: { marketplaceId: 'A1PA6795UKMFR9' },
    buyer: { buyerEmail: 'z@marketplace.amazon.de' },
    recipient: { deliveryAddress: { name: 'Max', addressLine1: 'Weg 1', postalCode: '10115', city: 'Berlin', countryCode: 'DE' } },
    proceeds: { grandTotal: money('30.00') },
    fulfillment: { fulfillmentStatus: 'UNSHIPPED' },
    orderItems: [
      {
        orderItemId: 'i1',
        quantityOrdered: 1,
        product: { sellerSku: 'K-1', title: 'Tasse' },
        proceeds: {
          proceedsTotal: money('30.00'),
          breakdowns: [
            { type: 'ITEM', subtotal: money('21.01') },
            { type: 'SHIPPING', subtotal: money('4.20') },
            { type: 'TAX', subtotal: money('4.79'), detailedBreakdowns: [{ subtype: 'SHIPPING', value: money('0.80') }] },
          ],
        },
      },
    ],
  };
  let status: unknown = { status: 'ACCEPTED' };
  serve({
    'POST api.amazon.com/auth/o2/token': () => ({ access_token: 'at', expires_in: 3600 }),
    'GET sellingpartnerapi-eu.amazon.com/orders/2026-01-01/orders': () => ({ orders: [order] }),
    'GET sellingpartnerapi-eu.amazon.com/orders/2026-01-01/orders/111-1': () => ({ order }),
    'GET sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items/SELLER': () => ({
      items: [
        {
          sku: 'K-1',
          summaries: [{ createdDate: '2026-01-01T00:00:00Z' }],
          fulfillmentAvailability: [{ fulfillmentChannelCode: 'DEFAULT', quantity: 5 }],
        },
        { sku: 'FBA', fulfillmentAvailability: [{ fulfillmentChannelCode: 'AMAZON_EU', quantity: 3 }] },
      ],
    }),
    'PATCH sellingpartnerapi-eu.amazon.com/listings/2021-08-01/items/SELLER/K-1': () => status,
    'POST sellingpartnerapi-eu.amazon.com/orders/v0/orders/111-1/shipmentConfirmation': () => ({}),
  });
  expect([
    await amazon.bringOffers(settings),
    await amazon.sendStock(settings),
    await amazon.bringOrders(settings),
    await amazon.bringOrders(settings),
    await stockOf(item),
  ]).toEqual([1, 0, 1, 0, 4]);
  const made = (await findOrder(1))!;
  expect([
    made.currency,
    made.items_total,
    made.shipping_total,
    made.total,
    made.data.shippingRate,
    (await linesOf(1))[0].rate,
    calls.filter((call) => call.url.pathname.includes('o2')).length,
  ]).toEqual(['EUR', 2500, 500, 3000, 'DE:19', 'DE:19', 1]);
  await expect(issue(made, 'invoice', null)).rejects.toThrow('złotych');
  status = { status: 'INVALID', issues: [{ message: 'bad sku' }] };
  expect([await amazon.sendStock(settings), (await linksOf('amazon', 'offer'))[0].note]).toEqual([0, 'Amazon odpowiada: bad sku']);
  status = { status: 'ACCEPTED' };
  await again();
  expect([await amazon.sendStock(settings), calls.at(-1)!.body.patches[0].value]).toEqual([
    1,
    [{ fulfillment_channel_code: 'DEFAULT', quantity: 4 }],
  ]);
  await moveOrder(made, 'sent', null);
  expect([await amazon.sendParcels(settings), (await linksOf('amazon', 'sent'))[0].status]).toEqual([0, 'waiting']);
  await setTracking((await findOrder(1))!, 'JJD123456');
  await again();
  expect([await amazon.sendParcels(settings), calls.at(-1)!.body.packageDetail]).toMatchObject([
    1,
    { carrierCode: 'Other', trackingNumber: 'JJD123456', orderItems: [{ orderItemId: 'i1', quantity: 1 }] },
  ]);
});

async function bought(quantity = 2, more: Partial<Sold> = {}): Promise<Order> {
  return takeOrder(
    'allegro',
    sold({ id: `b-${Math.random()}`, lines: [{ offer: '', sku: 'K-1', name: 'Kubek', quantity, total: 12300 * quantity }], ...more }),
  );
}
const back = async (invoice: any): Promise<any> =>
  (
    await correct(
      invoice,
      {
        lines: [
          { quantity: 1, total: 12300 },
          { quantity: 1, total: 1000 },
        ],
        buyer: invoice.data.buyer,
        reason: 'Zwrot',
        key: 'k',
      },
      null,
    )
  ).invoice;
it('hands invoices over to Fakturownia once, a correction after its invoice', async () => {
  await product('K-1', null);
  const { invoice } = await issue(await bought(), 'invoice', null);
  const correction = await back(invoice);
  await togglePlugin('shop-office', true);
  await savePluginSettings('shop-office', {
    books: 'fakturownia',
    fakturownia_account: 'https://moja.fakturownia.pl/',
    fakturownia_token: 'tok',
  });
  await setOption('shop_office_since', { fakturownia: '2000-01-01' });
  const kept: any[] = [];
  let breaks = true;
  serve({
    'GET moja.fakturownia.pl/invoices.json': ({ url }) => kept.filter((one) => one.number === url.searchParams.get('number')),
    'POST moja.fakturownia.pl/invoices.json': ({ body }) => {
      kept.push({ ...body.invoice, id: kept.length + 501 });
      if (breaks) {
        breaks = false;
        return null;
      }
      return kept.at(-1);
    },
  });
  // The first answer gets lost on the way, although the invoice is there already.
  await runNow('shop-office/books');
  expect((await linksOf('fakturownia', 'invoice')).map((link) => link.status)).toEqual(['waiting', 'waiting']);
  await again();
  await runNow('shop-office/books');
  expect((await linksOf('fakturownia', 'invoice')).map((link) => [link.status, link.outside_id])).toEqual([
    ['done', '501'],
    ['done', '502'],
  ]);
  expect(kept).toHaveLength(2);
  expect(kept[0]).toMatchObject({
    kind: 'vat',
    number: invoice.number,
    seller_tax_no: '1111111111',
    buyer_post_code: '00-001',
    status: 'paid',
    positions: [{ quantity: 2, total_price_gross: '246.00', tax: '23' }, { total_price_gross: '10.00' }],
  });
  expect(kept[1]).toMatchObject({
    kind: 'correction',
    number: correction.number,
    from_invoice_id: '501',
    positions: [
      {
        quantity: -1,
        total_price_gross: '-123.00',
        correction_before_attributes: { quantity: '2' },
        correction_after_attributes: { quantity: '1' },
      },
    ],
  });
  expect(['moja', 'moja.fakturownia.pl', 'https://zla.pl/x'].map(accountOf)).toEqual(['moja', 'moja', '']);
});
it('hands invoices over to wFirma and shows what it refuses', async () => {
  await product('K-1', null);
  const { invoice } = await issue(
    await bought(3, { lines: [{ offer: '', sku: 'K-1', name: 'Kubek', quantity: 3, total: 10000 }] }),
    'invoice',
    null,
  );
  await togglePlugin('shop-office', true);
  await savePluginSettings('shop-office', {
    books: 'wfirma',
    wfirma_access: 'a',
    wfirma_secret: 'b',
    wfirma_app: 'c',
    wfirma_company: '12',
  });
  await setOption('shop_office_since', { wfirma: '2000-01-01' });
  let refuse = true;
  serve({
    'POST api2.wfirma.pl/invoices/add': () =>
      refuse
        ? {
            invoices: { 0: { invoice: { contractor: { errors: { 0: { error: { field: 'nip', message: 'zły' } } } } } } },
            status: { code: 'ERROR' },
          }
        : { invoices: { 0: { invoice: { id: '9' } } }, status: { code: 'OK' } },
    'POST api2.wfirma.pl/invoices/find': () => ({ invoices: { parameters: { total: '0' } }, status: { code: 'OK' } }),
  });
  await runNow('shop-office/books');
  expect((await linksOf('wfirma', 'invoice')).map((link) => [link.status, link.note])).toEqual([
    ['failed', 'wFirma odpowiada: ERROR, nip: zły'],
  ]);
  refuse = false;
  expect(await retryLinks(['wfirma'])).toBe(1);
  await runNow('shop-office/books');
  expect((await linksOf('wfirma', 'invoice'))[0]).toMatchObject({ status: 'done', outside_id: '9' });
  const { invoice: sent } = calls.at(-1)!.body.invoices[0];
  expect([
    calls.at(-1)!.url.searchParams.get('company_id'),
    calls.at(-1)!.headers.get('appkey'),
    sent.id_external,
    sent.price_type,
    sent.invoicecontents[0].invoicecontent,
  ]).toEqual(['12', 'c', invoice.number, 'brutto', { name: 'Kubek K-1 (3 szt.)', unit: 'kpl.', count: '1', price: '100.00', vat: '23' }]);
});
it('works with BaseLinker: orders there, parcels and stock back', async () => {
  const item = await product('K-1', 7);
  const settings = { base_token: encrypt('t'), base_status: '5', base_inventory: '3', base_warehouse: 'bl_1' };
  const orders: any[] = [];
  let lost = true;
  let packages: any[] = [];
  let stock = { bl_1: 9 };
  const methods: Record<string, (data: any) => object> = {
    addOrder: (data) => {
      orders.push(data);
      return { order_id: 900 + orders.length };
    },
    getOrders: () => ({ orders: orders.map((one, index) => ({ order_id: 901 + index, extra_field_1: one.extra_field_1 })) }),
    getOrderPackages: () => ({ packages }),
    getInventoryProductsList: () => ({ products: { 40: { id: 40, sku: 'K-1' }, 41: { id: 41, sku: 'inny' } } }),
    updateInventoryProductsStock: () => ({ counter: 1, warnings: {} }),
    getInventoryProductsStock: () => ({ products: { 40: { product_id: 40, stock, reservations: { bl_1: 2 } } } }),
  };
  serve({
    'POST api.baselinker.com/connector.php': ({ body }) => {
      const answer = { status: 'SUCCESS', ...methods[body.method](JSON.parse(body.parameters)) };
      if (body.method === 'addOrder' && lost) {
        lost = false;
        return null;
      }
      return answer;
    },
  });
  expect([await matchItems(settings), await matchItems(settings)]).toEqual([1, 0]);
  const order = await bought(2, { cod: true, lines: [{ offer: '', sku: 'K-1', name: 'Kubek', quantity: 3, total: 10000 }] });
  expect(await sendOrders(settings, '2000')).toBe(0);
  // Stock from there would not know about this order yet.
  expect([await bringStock(settings), await stockOf(item)]).toEqual([0, 4]);
  await again();
  expect([
    await sendOrders(settings, '2000'),
    await sendOrders(settings, '2000'),
    orders.length,
    (await linkOf('baselinker', 'order', order.id))!.outside_id,
  ]).toEqual([1, 0, 1, '901']);
  expect(orders[0]).toMatchObject({
    order_status_id: 5,
    payment_method_cod: true,
    paid: false,
    delivery_price: 10.01,
    extra_field_1: order.number,
    products: [{ product_id: '40', price_brutto: 33.33, quantity: 3, tax_rate: 23 }],
  });
  expect([await bringStock(settings), await stockOf(item)]).toEqual([1, 7]);
  stock = { bl_1: 0 };
  await bringStock(settings);
  expect(await stockOf(item)).toBe(0);
  await setStock(item, 6, '', null);
  await sendBaseStock(settings);
  expect(JSON.parse(calls.at(-1)!.body.parameters)).toEqual({ inventory_id: 3, products: { 40: { bl_1: 6 } } });
  expect(await bringParcels(settings)).toBe(0);
  packages = [
    { courier_package_nr: 'P1', tracking_status: 10 },
    { courier_package_nr: 'P2', tracking_status: 1, tracking_url: 'javascript:alert(1)' },
  ];
  await again();
  expect([await bringParcels(settings), (await findOrder(order.id))!.status, (await findOrder(order.id))!.data.tracking]).toEqual([
    1,
    'sent',
    'P2',
  ]);
});
it('writes files for Subiekt and an accounting office in their format', async () => {
  await product('K-1', null);
  const { invoice } = await issue(
    await bought(2, { address: { name: 'Jaś "Ł"', street: 'S 1', postcode: '00-001', city: 'Łódź', country: 'PL' } }),
    'invoice',
    null,
  );
  const correction = await back(invoice);
  const day = today();
  const read = async (office: boolean): Promise<string[]> =>
    new TextDecoder('windows-1250')
      .decode(await epp([invoice.id, correction.id], { office, from: day, to: day, seller: sellerOf(option<any>('plugin_shop', {})) }))
      .split('\r\n');
  const cells = (line: string): string[] => line.match(/(?<=^|,)("[^"]*"|[^,"]*)(?=,|$)/g)!;
  const shop = await read(false);
  expect([shop[0], cells(shop[1]).length, cells(shop[1])[6]]).toEqual(['[INFO]', 24, '"Żółw"']);
  const heads = shop.flatMap((line, index) => (line === '[NAGLOWEK]' ? [cells(shop[index + 1])] : []));
  expect(heads.map((head) => [head.length, head[0], head[27], head[28], head[29]])).toEqual([
    [62, '"FS"', '208.1300', '47.8700', '256.0000'],
    [62, '"KFS"', '-100.0000', '-23.0000', '-123.0000'],
    [1, '"TOWARY"', undefined, undefined, undefined],
  ]);
  expect([heads[0][12], heads[1][7], heads[0][21]]).toEqual([`"Jaś ''Ł''"`, `"FS ${invoice.number}"`, `${day.replaceAll('-', '')}000000`]);
  const parts = shop.flatMap((line, index) => (line === '[ZAWARTOSC]' ? [shop.slice(index + 1, shop.indexOf('', index)).map(cells)] : []));
  expect(parts.map((part) => part.map((row) => row.length))).toEqual([[22, 22], [31], [42]]);
  expect([parts[0][0][2], parts[0][0][18], parts[0][1][21], parts[1][0].slice(22, 26)]).toEqual([
    '"K-1"',
    '246.0000',
    '"Dostawa: Kurier"',
    ['123.0000', '100.0000', '23.0000', '2.0000'],
  ]);
  const office = await read(true);
  expect(office.filter((line) => line.startsWith('"23"'))).toEqual([
    '"23",23.0000,208.1300,47.8700,256.0000',
    '"23",23.0000,-100.0000,-23.0000,-123.0000',
  ]);
  expect([...inPolish('żé☃a')]).toEqual([0xbf, 0xe9, 63, 97]);
});

it('tells wFirma how each order was paid', async () => {
  await product('K-1', null);
  await setOption('plugin_shop-office', {
    books: 'wfirma',
    wfirma_access: encrypt('a'),
    wfirma_secret: encrypt('b'),
    wfirma_app: encrypt('c'),
  });
  serve({
    'POST api2.wfirma.pl/invoices/add': () => ({ invoices: { 0: { invoice: { id: '9' } } }, status: { code: 'OK' } }),
  });
  const settings = option<any>('plugin_shop-office', {});
  const said: string[] = [];
  for (const payment of ['transfer', 'credit', 'cod', 'p24', 'stripe']) {
    const order = await bought(1);
    await run('UPDATE {shop_orders} SET payment = ? WHERE id = ?', payment, order.id);
    const { invoice } = await issue((await findOrder(order.id))!, 'invoice', null);
    await BOOKS.wfirma.send(settings, invoice, false, null);
    said.push(calls.at(-1)!.body.invoices[0].invoice.paymentmethod);
  }
  expect(said).toEqual(['transfer', 'transfer', 'cod', 'transfer', 'payment_card']);
});
it('lets the owner choose the source of orders in BaseLinker', async () => {
  serve({
    'POST api.baselinker.com/connector.php': ({ body }) => ({
      status: 'SUCCESS',
      ...{
        getOrderStatusList: { statuses: [{ id: 5, name: 'Nowe' }] },
        getInventories: { inventories: [] },
        getInventoryWarehouses: { warehouses: [] },
        getOrderSources: { sources: { personal: { 0: 'Osobiście', 1621: 'Sklep Pressa' }, shop: { 8: 'Inny' } } },
      }[body.method as string],
    }),
  });
  await setOption('plugin_shop-office', { base: true, base_token: encrypt('t') });
  await setOption('shop_office_since', {});
  await togglePlugin('shop-office', true);
  const screen = screens().find((one) => one.plugin === 'shop-office' && one.slug === 'office')!;
  await (screen.actions as any).read(new FormData(), {});
  const html = await screen.render({ params: new URLSearchParams(), user: null } as any);
  expect([html.includes('Sklep Pressa'), html.includes('Inny')]).toEqual([true, false]);
  const form = new FormData();
  form.set('status', '5');
  form.set('source', '1621');
  await (screen.actions as any).choose(form, {});
  expect(option<any>('shop_office_choice', {}).base_source).toBe('1621');
});

const joined = async (): Promise<void> => {
  await setOption('admin_email', 'owner@example.com');
  await saveKeys('allegro', { access: 'a', refresh: 'r', until: Date.now() + 1e6, event: '1' });
};
/** Brings the order of the form in, as a round of the schedule does. */
async function fromAllegro(more: Record<string, Answer>): Promise<Order> {
  await joined();
  await togglePlugin('shop-markets', true);
  serve({
    '/order/events': ({ url }) => ({
      events:
        url.searchParams.get('from') === '1' ? [{ id: '2', type: 'READY_FOR_PROCESSING', order: { checkoutForm: { id: 'form-1' } } }] : [],
    }),
    '/order/checkout-forms/form-1': () => ({
      ...FORM,
      payment: { id: 'pay-1', type: 'ONLINE' },
      lineItems: FORM.lineItems.map((line: any, index: number) => ({ ...line, id: `line-${index}` })),
    }),
    ...more,
  });
  await allegro.bringOrders({});
  return (await findOrder(Number((await get<{ ref: number }>("SELECT ref FROM {shop_links} WHERE make_key = 'allegro:in:form-1'"))!.ref)))!;
}
it('tells the owner once that Allegro has ended the connection', async () => {
  await joined();
  await saveKeys('allegro', { access: 'a', refresh: 'r', until: 1, event: '7' });
  await togglePlugin('shop-markets', true);
  const alarms: any[] = [];
  addAction('site:alarm', (one) => void alarms.push(one), 10, 'test');
  serve({ 'POST allegro.pl/auth/oauth/token': () => 400 });
  await expect(allegro.bringOrders({})).rejects.toThrow('Połącz konto jeszcze raz');
  await expect(allegro.bringOrders({})).rejects.toThrow('Połącz sklep');
  expect([mails, alarms.length, alarms[0].source, allegro.isJoined(), allegro.keysOf().event]).toEqual([1, 1, 'shop-markets', false, '7']);
  await savePluginSettings('shop-markets', { allegro: true });
  expect(
    await screens()
      .find((one) => one.slug === 'markets')!
      .render({ params: new URLSearchParams() } as any),
  ).toContain('zakończyło połączenie');
});
it('ties an offer by hand, and the choice wins over the code', async () => {
  const [one, two] = [await product('K-1', 5), await product('K-2', 8)];
  await joined();
  await togglePlugin('shop-markets', true);
  let offers: any[] = [
    { id: '77', name: 'Kubek <b>', external: { id: 'K-1' }, stock: { available: 5 }, publication: { status: 'ACTIVE' } },
    { id: '78', name: 'Bez kodu', stock: { available: 1 }, publication: { status: 'ACTIVE' } },
  ];
  serve({ '/sale/offers': () => ({ offers }), 'PATCH api.allegro.pl/sale/product-offers/': () => ({}) });
  expect(await allegro.bringOffers({})).toBe(1);
  const ties = async (): Promise<unknown[]> => (await linksOf('allegro', 'offer')).map((link) => [link.outside_id, link.ref]).sort();
  const screen = screens().find((item) => item.slug === 'markets')!;
  const show = async (query = ''): Promise<string> => (await screen.render({ params: new URLSearchParams(query) } as any)) as string;
  expect([
    (await show()).includes('Bez kodu'),
    (await show()).includes('Kubek'),
    (await show('offers=tied')).includes('Kubek &lt;b&gt;'),
  ]).toEqual([true, false, true]);
  const press = (action: string, fields: Record<string, string>): Promise<unknown> => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return Promise.resolve(screen.actions![action](form, {} as any));
  };
  const row = async (offer: string): Promise<string> =>
    String((await get('SELECT id FROM {x_shop_markets_offers} WHERE offer = ?', offer))!.id);
  await expect(press('tie', { id: await row('78'), item: 'nic takiego' })).rejects.toThrow('Wybierz');
  await expect(tieByHand(999, one)).rejects.toThrow('oferty');
  await press('tie', { id: await row('78'), item: `Kubek #${two}` });
  await press('tie', { id: await row('77'), item: 'k-2' });
  expect(await ties()).toEqual([
    ['77', two],
    ['78', two],
  ]);
  await allegro.sendStock({});
  expect(calls.filter((call) => call.method === 'PATCH').map((call) => call.body.stock.available)).toEqual([8, 8]);
  // The hourly look at the codes leaves it alone.
  await allegro.bringOffers({});
  expect(await ties()).toEqual([
    ['77', two],
    ['78', two],
  ]);
  await press('untie', { id: await row('77') });
  await press('untie', { id: await row('78') });
  expect(await ties()).toEqual([['77', one]]);
  offers = offers.slice(0, 1);
  await allegro.bringOffers({});
  expect(await all('SELECT offer FROM {x_shop_markets_offers}')).toHaveLength(1);
});
it('takes returns from Allegro over, gives the money back there once and passes a refusal on', async () => {
  await product('K-1', 5);
  let returns: any[] = [];
  const refunds: any[] = [];
  let state = 'SUCCESS';
  const order = await fromAllegro({
    '/order/customer-returns': () => ({ count: returns.length, customerReturns: returns }),
    'POST api.allegro.pl/order/customer-returns/back-2/rejection': () => ({}),
    'POST api.allegro.pl/payments/refunds': ({ body }) => {
      refunds.push(body);
      return { id: 'ref', status: state, totalValue: { amount: '49.90', currency: 'PLN' } };
    },
  });
  mails = 0;
  const one = {
    id: 'back-1',
    orderId: 'form-1',
    referenceNumber: '1234/Z',
    status: 'DELIVERED',
    items: [{ offerId: '77', name: 'Kubek z Allegro', quantity: 1, reason: { type: 'MISTAKE', userComment: 'Za <duży>' } }],
    parcels: [{ waybill: 'AD1' }],
  };
  returns = [one, { ...one, id: 'other', orderId: 'unknown' }];
  expect([await bringReturns({}), await bringReturns({})]).toEqual([1, 0]);
  expect(calls.find((call) => call.url.pathname === '/order/customer-returns')!.headers.get('accept')).toContain('beta.v1');
  const [item] = await casesOf(order.id);
  expect([item.kind, item.status, item.data.lines[0].quantity, item.data.reason]).toEqual([
    'return',
    'open',
    1,
    'Zakup przez pomyłkę: Za <duży>',
  ]);
  // Only the owner hears about it; Allegro writes to the buyer itself.
  expect(mails).toBe(1);
  const boss = await account('boss', 'administrator');
  const show = async (id: number): Promise<string> =>
    (await screens()
      .find((screen) => screen.slug === 'cases')!
      .render({ params: new URLSearchParams({ id: String(id) }), user: boss } as any)) as string;
  expect(await show(item.id)).toContain('Oddaj pieniądze na Allegro');
  const back: any[] = [];
  addAction('shop:refund' as never, ((_order: Order, what: any) => void back.push(what)) as never, 10, 'test');
  state = 'VALIDATE_FAILED';
  await expect(refundReturn({}, item, false, boss.id)).rejects.toThrow('odrzuciło');
  state = 'SUCCESS';
  await refundReturn({}, (await casesOf(order.id))[0], true, boss.id);
  await expect(refundReturn({}, (await casesOf(order.id))[0], true, boss.id)).rejects.toThrow('już oddane');
  expect(refunds).toHaveLength(2);
  expect(refunds[1]).toMatchObject({
    payment: { id: 'pay-1' },
    order: { id: 'form-1' },
    reason: 'REFUND',
    lineItems: [{ id: 'line-0', type: 'QUANTITY', quantity: 1 }],
  });
  expect(refunds[1].commandId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(refunds[0].commandId).not.toBe(refunds[1].commandId);
  expect(back).toMatchObject([{ amount: 4990, operator: 'allegro', whole: false }]);
  expect([(await casesOf(order.id))[0].status, (await findOrder(order.id))!.status]).toEqual(['accepted', order.status]);
  returns = [{ ...one, id: 'back-2' }];
  await bringReturns({});
  const second = (await casesOf(order.id))[1];
  await answerCase(second, 'rejected', 'Kubek jest stłuczony', boss.id);
  expect([await sendRefusals({}), await sendRefusals({})]).toEqual([1, 0]);
  expect(calls.at(-1)!.body).toEqual({ rejection: { code: 'REFUND_REJECTED', reason: 'Kubek jest stłuczony' } });
  expect([await show(second.id).then((html) => html.includes('Oddaj pieniądze na Allegro')), mails]).toEqual([false, 2]);
});
it('adds invoices to orders on Allegro only after they are switched on', async () => {
  await product('K-1', 5);
  const files: string[] = [];
  let lost = true;
  let there: any[] = [];
  const order = await fromAllegro({
    'POST api.allegro.pl/order/form-1/billing-documents/files': ({ text }) => {
      files.push(text);
      there = [{ invoiceNumber: /name="invoiceNumber"\r\n\r\n(.*)\r\n/.exec(text)![1] }];
      if (lost) {
        lost = false;
        return null;
      }
      return { id: 'i-1' };
    },
    'GET api.allegro.pl/order/checkout-forms/form-1/invoices': () => ({ invoices: there }),
  });
  await saveKeys('allegro', { ...allegro.keysOf(), bills: new Date(Date.now() + 5000).toISOString() });
  const { invoice } = await issue(order, 'invoice', null);
  expect(await sendBills({})).toBe(0);
  await saveKeys('allegro', { ...allegro.keysOf(), bills: '2000' });
  await sendBills({});
  await again();
  // The answer was lost, but the document is there, so it is not sent twice.
  expect([await sendBills({}), files.length, there[0].invoiceNumber]).toEqual([1, 1, invoice.number]);
  expect(files[0]).toContain('%PDF');
  expect(files[0]).toContain('application/pdf');
});
it('passes cancellations, EAN and weight to BaseLinker', async () => {
  const item = await product('K-1', 7);
  await run('UPDATE {shop_items} SET ean = ?, weight = ? WHERE id = ?', '5901234123457', 350, item);
  const asked: [string, any][] = [];
  serve({
    'POST api.baselinker.com/connector.php': ({ body }) => {
      asked.push([body.method, JSON.parse(body.parameters)]);
      return { status: 'SUCCESS', order_id: 900 + asked.length };
    },
  });
  const settings = { base_token: encrypt('t'), base_status: '5' };
  const [one, two] = [await bought(1), await bought(1)];
  await sendOrders(settings, '2000');
  expect(asked[0][1].products[0]).toMatchObject({ ean: '5901234123457', weight: 0.35 });
  await moveOrder((await findOrder(one.id))!, 'cancelled', null);
  await moveOrder((await findOrder(two.id))!, 'sent', null);
  await moveOrder((await findOrder(two.id))!, 'refunded', null);
  asked.length = 0;
  expect(await sendCancels(settings)).toBe(0);
  const chosen = { ...settings, base_cancel: '9' };
  expect([await sendCancels(chosen), await sendCancels(chosen)]).toEqual([1, 0]);
  expect(asked).toEqual([['setOrderStatus', { order_id: 901, status_id: 9 }]]);
});
