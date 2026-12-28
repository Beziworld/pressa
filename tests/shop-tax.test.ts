import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { XMLParser } from 'fast-xml-parser';
import { itemsOf, priceOf, setStock, today } from '../plugins/shop/catalog.ts';
import { issue } from '../plugins/shop/invoices.ts';
import { changeLot, expireLots, looseOf, lotsOf, shelvesOf, soonExpired } from '../plugins/shop/lots.ts';
import { taxIn, taxes } from '../plugins/shop/money.ts';
import { moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { report } from '../plugins/shop/reports.ts';
import { linesUnder, ratesOf, rateUnder, taxingOf } from '../plugins/shop/taxes.ts';
import { all, get } from '../src/core/db.ts';
import { option, setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

const SELLER = {
  seller_name: 'S',
  seller_nip: '1111111111',
  seller_street: 'A 1',
  seller_city: '00-002 W',
  depots: [{ name: 'Main' }, { name: 'Shop' }],
};
beforeEach(async () => {
  await freshSite();
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', { ...SELLER, oss: true, wdt: true, oss_rates: 'DE = 19; 7\nFI = 25,5' });
  await togglePlugin('shop', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await setOption('active_plugins', []);
  syncPlugins();
});
const product = async (more = {}): Promise<number> => {
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: `Thing ${Math.random()}`,
    meta: { shop_kind: 'simple', shop_price: '123', ...more },
  });
  return (await itemsOf(post.id))[0].id;
};
let keys = 0;
async function buy(item: number, quantity: number, country = 'PL', vat = ''): Promise<Order> {
  const row = (await get<any>('SELECT * FROM {shop_items} WHERE id = ?', item))!;
  const settings = option<any>('plugin_shop', {});
  const taxing = await taxingOf(settings, country, vat);
  const line = {
    item: row,
    post: { id: row.post_id, title: 'Thing' } as any,
    fields: {},
    price: priceOf(row),
    quantity,
    total: priceOf(row).now * quantity,
    problem: '' as const,
  };
  return (
    await placeOrder({
      key: `t-${++keys}`,
      email: 'a@example.com',
      userId: null,
      visitor: '',
      lines: linesUnder(taxing, [line], settings),
      shipping: null,
      currency: 'PLN',
      payment: { id: 'cod', name: '', about: '', text: '', fee: 0, later: true, hold: 0 },
      data: {
        address: { name: 'O', street: 'S 1', postcode: '1', city: 'C', country },
        phone: '',
        company: vat ? 'Firm' : '',
        nip: vat,
        note: '',
        language: 'pl',
        shippingName: '',
        paymentName: 'x',
        paymentText: '',
        extra: [],
        consents: [],
        ...(taxing.kind === 'home' ? {} : { taxing, shippingRate: rateUnder(taxing, '23', settings) }),
      },
    })
  ).order;
}
it('charges the rate of the country of the buyer, without changing what they pay', async () => {
  expect([
    ratesOf({ oss_rates: 'DE = 19; 7' }, 'DE'),
    ratesOf({ oss_rates: 'x' }, 'DE'),
    taxIn(11900, 'DE:19'),
    taxIn(12550, 'FI:25.5'),
  ]).toEqual([{ 23: 19, 8: 7, 5: 7 }, null, 1900, 2550]);
  expect(
    taxes([
      { total: 100, rate: 'DE:7' },
      { total: 100, rate: 'DE:19' },
    ]).map((row) => row.rate),
  ).toEqual(['DE:19', 'DE:7']);
  const item = await product();
  const german = await buy(item, 1, 'DE');
  expect([german.total, (await all('SELECT rate FROM {shop_lines}')).map((row) => row.rate)]).toEqual([12300, ['DE:19']]);
  const { invoice } = await issue(german, 'invoice', null);
  const { Fa } = new XMLParser({ parseTagValue: false }).parse(invoice.xml!).Faktura;
  expect([Fa.P_13_5, Fa.P_14_5, Fa.P_15, Fa.FaWiersz.P_12_XII, Fa.FaWiersz.P_12]).toEqual(['103.36', '19.64', '123.00', '19', undefined]);
  // A country the owner has not listed is taxed as at home, and so is one outside of the Union.
  expect(
    await Promise.all(['FR', 'US'].map(async (country) => (await taxingOf(option<any>('plugin_shop', {}), country, '')).kind)),
  ).toEqual(['home', 'home']);
  await buy(item, 2, 'FI');
  const day = today();
  expect((await report(day, day)).abroad).toEqual([
    { country: 'DE', rate: '19', net: 10336, tax: 1964 },
    { country: 'FI', rate: '25.5', net: 19602, tax: 4998 },
  ]);
});
it('sells to a firm of the Union without tax only when the register confirms its number', async () => {
  let answer: () => Response = () => Response.json({ isValid: true, userError: 'VALID', name: 'F', address: 'x' });
  vi.stubGlobal('fetch', async () => answer());
  const item = await product();
  const order = await buy(item, 2, 'DE', 'DE123456789');
  expect(order.total).toBe(20000);
  const { invoice } = await issue(order, 'invoice', null);
  const parsed = new XMLParser({ parseTagValue: false }).parse(invoice.xml!).Faktura;
  expect([
    parsed.Fa.P_13_6_2,
    parsed.Fa.FaWiersz.P_12,
    parsed.Podmiot1.PrefiksPodatnika,
    parsed.Podmiot2.DaneIdentyfikacyjne.KodUE,
  ]).toEqual(['200.00', '0 WDT', 'PL', 'DE']);
  answer = () => Response.json({ isValid: false, userError: 'INVALID' });
  expect((await buy(item, 1, 'DE', 'DE999')).total).toBe(12300);
  answer = () => {
    throw new TypeError('down');
  };
  expect((await taxingOf(option<any>('plugin_shop', {}), 'DE', 'DE123456789')).kind).toBe('oss');
});
it('sells what expires first, from places in their order, and puts it back where it was', async () => {
  const item = await product();
  await setStock(item, 5, '', null);
  const add = (place: string, batch: string, expires: string, quantity: number, delivery = false): Promise<void> =>
    changeLot({ itemId: item, place, batch, expires, quantity, delivery }, null);
  await expect(add('Shop', 'A', '', 6)).rejects.toThrow('poza partiami');
  await add('Shop', 'A', '2090-01-01', 2);
  await add('Main', 'B', '2090-01-01', 2);
  expect([await looseOf(item), (await get('SELECT stock FROM {shop_items}'))!.stock]).toEqual([1, 5]);
  await add('Shop', 'C', '2080-01-01', 1, true);
  expect((await get('SELECT stock FROM {shop_items}'))!.stock).toBe(6);
  const order = await buy(item, 4);
  expect((await shelvesOf(order.id)).get(item)!.sort()).toEqual([
    '1 × Shop, A, 2090-01-01',
    '1 × Shop, C, 2080-01-01',
    '2 × Main, B, 2090-01-01',
  ]);
  expect((await lotsOf(item)).map((lot) => [lot.batch, lot.quantity])).toEqual([['A', 1]]);
  const other = await buy(item, 2);
  expect([await looseOf(item), await lotsOf(item)]).toEqual([0, []]);
  await expect(buy(item, 1)).rejects.toThrow('zabrakło');
  await moveOrder(order, 'cancelled', null);
  await moveOrder(other, 'cancelled', null);
  expect([
    (await get('SELECT stock FROM {shop_items}'))!.stock,
    (await lotsOf(item, ['Main', 'Shop'])).map((lot) => [lot.batch, lot.quantity]),
    await looseOf(item),
  ]).toEqual([
    6,
    [
      ['C', 1],
      ['B', 2],
      ['A', 2],
    ],
    1,
  ]);
});
it('stops selling a batch after its date, once', async () => {
  const item = await product();
  await setStock(item, 0, '', null);
  await changeLot({ itemId: item, place: '', batch: 'OLD', expires: '2020-01-01', quantity: 3, delivery: true }, null);
  await changeLot({ itemId: item, place: '', batch: 'NEW', expires: '2090-01-01', quantity: 2, delivery: true }, null);
  expect((await soonExpired(30)).map((lot) => lot.batch)).toEqual(['OLD']);
  expect([await expireLots(), await expireLots(), (await get('SELECT stock FROM {shop_items}'))!.stock, await looseOf(item)]).toEqual([
    1, 0, 2, 0,
  ]);
  await buy(item, 2);
  await expect(buy(item, 1)).rejects.toThrow('zabrakło');
  const [old] = await lotsOf(item);
  await changeLot({ itemId: item, id: old.id, place: '', batch: 'OLD', expires: '2020-01-01', quantity: 0 }, null);
  expect((await get('SELECT stock FROM {shop_items}'))!.stock).toBe(0);
});
