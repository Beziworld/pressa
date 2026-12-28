import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  bringCustomer,
  bringOrder,
  bringPasswords,
  bringProduct,
  emptyTally,
  type Source,
  type Tally,
} from '../plugins/import-shop/model.ts';
import { presta } from '../plugins/import-shop/presta.ts';
import { readCsv, shopify } from '../plugins/import-shop/shopify.ts';
import { woo, type Ask } from '../plugins/import-shop/woo.ts';
import { itemsOf } from '../plugins/shop/catalog.ts';
import { linesOf } from '../plugins/shop/orders.ts';
import { all, get } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta } from '../src/core/posts.ts';
import { findRedirect } from '../src/core/redirects.ts';
import { authenticate, saveUser } from '../src/core/users.ts';
import { freshSite } from './setup.ts';

let mails = 0;
let author = 0;
beforeEach(async () => {
  await freshSite();
  mails = 0;
  author = await saveUser({
    login: 'owner',
    email: 'owner@example.com',
    name: 'owner',
    role: 'administrator',
    password: 'something-long-55',
  });
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', {});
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
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
async function bring(source: Source): Promise<Tally> {
  const tally = emptyTally();
  for (let page = 1, more = true; more; page++) {
    const part = await source.products(page);
    for (const item of part.items) await bringProduct(item, author, tally);
    more = part.more;
  }
  for (const item of (await source.customers(1)).items) await bringCustomer(item, tally);
  for (const item of (await source.orders(1)).items) await bringOrder(item, tally);
  return tally;
}
const answers =
  (map: Record<string, unknown>, headers = {}): Ask =>
  async (path) => {
    const key = Object.keys(map).find((one) => path.startsWith(one));
    if (!key) throw new Error(`no answer for ${path}`);
    return { data: map[key], headers };
  };
const wooAsk = answers(
  {
    'products/categories': [
      { id: 1, name: 'Dom &amp; ogród', parent: 0 },
      { id: 2, name: 'Kubki', parent: 1 },
    ],
    'products/11/variations': [
      {
        id: 21,
        sku: 'K-S',
        regular_price: '20',
        sale_price: '15',
        manage_stock: true,
        stock_quantity: 4,
        weight: '0.3',
        attributes: [{ name: 'Rozmiar', option: 'S' }],
      },
      {
        id: 22,
        sku: 'K-M',
        regular_price: '25',
        sale_price: '',
        manage_stock: false,
        stock_status: 'outofstock',
        attributes: [{ name: 'Rozmiar', option: 'M' }],
      },
    ],
    'products?': [
      {
        id: 10,
        name: 'Talerz',
        slug: 'talerz',
        permalink: 'https://old.example/product/talerz/',
        status: 'publish',
        type: 'simple',
        description: '<p>Opis</p>',
        short_description: '<b>Krótko</b>',
        regular_price: '100',
        sale_price: '',
        tax_class: 'reduced-rate',
        tax_status: 'taxable',
        manage_stock: true,
        stock_quantity: 7,
        categories: [{ id: 2 }],
        images: [],
        attributes: [
          { name: 'Marka', options: ['Glina'] },
          { name: 'Kolor', options: ['biały', 'szary'] },
        ],
        sku: 'T1',
      },
      {
        id: 11,
        name: 'Kubek',
        slug: 'kubek',
        permalink: 'https://old.example/product/kubek/',
        status: 'draft',
        type: 'variable',
        attributes: [{ name: 'Rozmiar', options: ['S', 'M'], variation: true }],
        categories: [{ id: 2 }],
        images: [],
      },
    ],
    'customers?': [{ id: 5, email: 'Ola@Example.com', first_name: 'Ola', last_name: 'Nowak' }],
    'orders?': [
      {
        id: 77,
        number: '1077',
        status: 'completed',
        currency: 'PLN',
        total: '123.00',
        shipping_total: '10',
        shipping_tax: '2.30',
        date_created_gmt: '2024-05-06T07:08:09',
        date_paid_gmt: '2024-05-06T07:09:09',
        billing: {
          email: 'ola@example.com',
          first_name: 'Ola',
          last_name: 'Nowak',
          address_1: 'Długa 1',
          postcode: '00-002',
          city: 'Warszawa',
          country: 'PL',
          company: 'F',
        },
        meta_data: [{ key: '_billing_nip', value: '5260250274' }],
        line_items: [{ product_id: 10, name: 'Talerz', sku: 'T1', quantity: 2, total: '90', total_tax: '20.70' }],
      },
    ],
  },
  { 'x-wp-totalpages': '1' },
);

it('moves a WooCommerce shop once, quietly, with stock, categories, history and old addresses', async () => {
  const tally = await bring(woo(wooAsk, { gross: true }));
  expect(tally).toMatchObject({ products: 2, customers: 1, orders: 1, redirects: 1, problems: [] });
  const posts = await all<{ id: number; title: string; status: string }>(
    "SELECT id, title, status FROM {posts} WHERE type = 'product' ORDER BY id",
  );
  expect(posts.map(({ title, status }) => [title, status])).toEqual([
    ['Talerz', 'publish'],
    ['Kubek', 'draft'],
  ]);
  const fields = await meta(posts[0].id);
  expect([fields.shop_price, fields.shop_rate, fields.shop_brand, fields.shop_features]).toEqual([
    '100,00',
    '8',
    'Glina',
    [{ name: 'Kolor', value: 'biały, szary' }],
  ]);
  expect((await itemsOf(posts[0].id))[0].stock).toBe(7);
  expect((await itemsOf(posts[1].id)).map((item) => [item.name, item.price, item.sale_price, item.stock, item.weight])).toEqual([
    ['S', 2000, 1500, 4, 300],
    ['M', 2500, null, 0, 0],
  ]);
  expect((await all('SELECT name FROM {terms} WHERE taxonomy = ? ORDER BY id', 'product_category')).map((row) => row.name)).toEqual([
    'Dom & ogród',
    'Kubki',
  ]);
  const order = (await get<any>('SELECT * FROM {shop_orders}'))!;
  expect([
    order.number,
    order.status,
    order.total,
    order.shipping_total,
    order.created_at,
    JSON.parse(order.data).nip,
    !!order.user_id,
  ]).toEqual(['1077', 'done', 12300, 1230, '2024-05-06T07:08:09.000Z', '5260250274', true]);
  expect((await linesOf(order.id)).map((line) => [line.post_id, line.total, line.price, line.rate])).toEqual([
    [posts[0].id, 11070, 5535, '23'],
  ]);
  expect(mails).toBe(0);
  expect((await findRedirect('/product/talerz/'))?.location).toBe('/produkt/talerz/');
  // Old sales are history: what is on the shelf now stays.
  expect((await itemsOf(posts[0].id))[0].stock).toBe(7);
  expect(await bring(woo(wooAsk, { gross: true }))).toMatchObject({ products: 0, customers: 0, orders: 0, skipped: 4 });
});
it('adds tax to net prices, reading a PrestaShop', async () => {
  const text = (value: string) => [{ id: '1', value }];
  const ask = answers({
    'products?': {
      products: [
        {
          id: 3,
          name: text('Lampa'),
          link_rewrite: text('lampa'),
          description: text('<p>L</p>'),
          description_short: text(''),
          active: '1',
          price: '100.000000',
          id_tax_rules_group: '1',
          reference: 'L',
          weight: '1.5',
          id_manufacturer: '2',
          manufacturer_name: false,
          associations: {
            categories: [{ id: '2' }, { id: '7' }],
            images: [],
            combinations: [{ id: '9' }],
            product_features: [{ id: '1', id_feature_value: '4' }],
          },
        },
      ],
    },
    'stock_availables?': {
      stock_availables: [
        { id_product_attribute: '0', quantity: '5' },
        { id_product_attribute: '9', quantity: '3' },
      ],
    },
    'combinations?': {
      combinations: [
        { id: 9, reference: 'L-C', price: '10', weight: '0', associations: { product_option_values: [{ id: '6' }], images: [] } },
      ],
    },
    'product_option_values?': { product_option_values: [{ id: 6, name: text('czarna') }] },
    'categories?': {
      categories: [
        { id: 2, name: text('Home'), level_depth: '1', id_parent: '1' },
        { id: 7, name: text('Lampy'), level_depth: '2', id_parent: '2' },
      ],
    },
    'manufacturers?': { manufacturers: [{ id: 2, name: 'Światło' }] },
    'product_features?': { product_features: [{ id: 1, name: text('Moc') }] },
    'product_feature_values?': { product_feature_values: [{ id: 4, value: text('9 W') }] },
    'customers?': {
      customers: [
        { id: 1, email: 'g@example.com', firstname: 'G', lastname: 'H', is_guest: '1' },
        { id: 2, email: 'jan@example.com', firstname: 'Jan', lastname: 'K', is_guest: '0' },
      ],
    },
    'customers/2': { customer: { email: 'jan@example.com' } },
    'addresses/4': { address: { firstname: 'Jan', lastname: 'K', address1: 'A 1', postcode: '00-002', city: 'W', id_country: '14' } },
    'countries?': { countries: [{ id: 14, iso_code: 'PL' }] },
    'currencies?': { currencies: [{ id: 1, iso_code: 'PLN' }] },
    'carriers?': { carriers: [{ id: 1, name: 'Kurier' }] },
    'order_states?': { order_states: [{ id: 6, name: text('Anulowane') }] },
    'orders?': {
      orders: [
        {
          id: 8,
          reference: 'XKBK',
          current_state: '6',
          id_customer: '2',
          id_address_invoice: '4',
          id_currency: '1',
          id_carrier: '1',
          date_add: '2023-01-02 03:04:05',
          total_paid_tax_incl: '135.30',
          total_shipping_tax_incl: '0',
          total_paid_real: '0',
          associations: {
            order_rows: [
              {
                product_id: '3',
                product_attribute_id: '9',
                product_quantity: '1',
                product_name: 'Lampa',
                product_reference: 'L-C',
                unit_price_tax_incl: '135.30',
                unit_price_tax_excl: '110',
              },
            ],
          },
        },
      ],
    },
  });
  expect(await bring(presta(ask, 'https://old.example', { rates: { 1: 23 } }))).toMatchObject({
    products: 1,
    customers: 1,
    orders: 1,
    problems: [],
  });
  const [post] = await all<{ id: number }>("SELECT id FROM {posts} WHERE type = 'product'");
  expect((await itemsOf(post.id)).map((item) => [item.name, item.price, item.stock, item.weight])).toEqual([['czarna', 13530, 3, 1500]]);
  expect(await meta(post.id)).toMatchObject({ shop_brand: 'Światło', shop_features: [{ name: 'Moc', value: '9 W' }] });
  const order = (await get<any>('SELECT * FROM {shop_orders}'))!;
  expect([order.status, order.paid_at, (await linesOf(order.id))[0].rate, (await linesOf(order.id))[0].item_id]).toEqual([
    'cancelled',
    null,
    '23',
    (await itemsOf(post.id))[0].id,
  ]);
});
it('reads files of Shopify, with text over many lines', async () => {
  const products =
    '\uFEFFHandle,Title,Body (HTML),Vendor,Type,Tags,Published,Option1 Name,Option1 Value,Variant SKU,Variant Grams,Variant Inventory Tracker,Variant Inventory Qty,Variant Price,Variant Compare At Price,Variant Requires Shipping,Variant Taxable,Image Src,Status\r\nshirt,"Shirt, ""best""","<p>a\nb</p>",Me,Tops,,true,Size,S,A-S,200,shopify,3,80.00,100.00,true,true,,active\r\nshirt,,,,,,,,M,A-M,200,shopify,0,90.00,,true,true,,\r\n';
  const orders =
    "Name,Email,Financial Status,Paid at,Currency,Taxes,Total,Shipping,Created at,Lineitem quantity,Lineitem name,Lineitem price,Lineitem sku,Billing Name,Billing Zip\n#1001,a@example.com,paid,2024-01-01 10:00:00 +0100,PLN,18.70,100.00,0,2024-01-01 10:00:00 +0100,1,Shirt - S,80.00,A-S,A B,'00-002\n#1001,,,,,,,,,2,Socks,10.00,S1,,\n";
  expect(readCsv(products)[0]['Body (HTML)']).toBe('<p>a\nb</p>');
  expect(await bring(shopify([products, orders]))).toMatchObject({ products: 1, orders: 1, problems: [] });
  const [post] = await all<{ id: number; title: string }>("SELECT id, title FROM {posts} WHERE type = 'product'");
  expect([post.title, (await itemsOf(post.id)).map((item) => [item.name, item.price, item.sale_price, item.stock])]).toEqual([
    'Shirt, "best"',
    [
      ['S', 10000, 8000, 3],
      ['M', 9000, null, 0],
    ],
  ]);
  const order = (await get<any>('SELECT * FROM {shop_orders}'))!;
  expect([order.created_at, JSON.parse(order.data).address.postcode, (await linesOf(order.id)).map((line) => line.total)]).toEqual([
    '2024-01-01T09:00:00.000Z',
    '00-002',
    [8000, 2000],
  ]);
  expect(() => shopify(['a,b\n1,2'])).toThrow('nie znamy');
});
it('lets customers in with their old passwords and keeps nothing weak', async () => {
  // Hashes known from outside: the test one of the portable method, and two made the way WordPress makes them.
  const portable = '$P$9IQRaTwmfeRo7ud9Fh4E2PdI0S3r.L0';
  const { createHmac } = await import('node:crypto');
  const wp = `$wp${(await bcrypt.hash(createHmac('sha384', 'wp-sha384').update('zielony traktor').digest('base64'), 4)).replace('$2b$', '$2y$')}`;
  const plain = (await bcrypt.hash('czerwony rower', 4)).replace('$2b$', '$2y$');
  for (const name of ['a', 'b', 'c', 'd'])
    await saveUser({ login: `${name}@example.com`, email: `${name}@example.com`, name, role: 'subscriber', password: 'something-long-55' });
  await saveUser({ login: 'boss', email: 'boss@example.com', name: 'boss', role: 'administrator', password: 'something-long-55' });
  expect(
    await bringPasswords(
      `user_email,user_pass\na@example.com,${portable}\n"b@example.com","${wp}"\nc@example.com;${plain}\nd@example.com,5f4dcc3b5aa765d61d8327deb882cf99\nboss@example.com,${portable}\nx@example.com,${portable}`,
    ),
  ).toEqual({ done: 3, unknown: 2, strange: 1 });
  const stored = (await all<{ password: string }>('SELECT password FROM {users}')).map((row) => row.password).join('\n');
  for (const hash of [portable, wp, plain]) expect(stored).not.toContain(hash.slice(-20));
  expect([
    await authenticate('a@example.com', 'wrong'),
    (await authenticate('a@example.com', 'test12345'))?.name,
    (await authenticate('b@example.com', 'zielony traktor'))?.name,
    (await authenticate('c@example.com', 'czerwony rower'))?.name,
  ]).toEqual([null, 'a', 'b', 'c']);
  const after = await all<{ email: string; password: string }>(
    "SELECT email, password FROM {users} WHERE role = 'subscriber' ORDER BY email",
  );
  expect(after.map((row) => row.password.split('$')[0])).toEqual(['scrypt', 'scrypt', 'scrypt', 'scrypt']);
  expect((await authenticate('a@example.com', 'test12345'))?.name).toBe('a');
  expect(await authenticate('boss', 'test12345')).toBeNull();
});
