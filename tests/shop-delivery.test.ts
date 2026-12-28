import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { carrierOf, phoneOf, splitStreet } from '../plugins/shop/carriers.ts';
import { itemsOf, priceOf, setStock } from '../plugins/shop/catalog.ts';
import type { FullLine } from '../plugins/shop/cart.ts';
import { expected, isHoliday } from '../plugins/shop/delivery-date.ts';
import { boxOf, findOrder, linesOf, placeOrder, shippingsFor, sidesOf, type Order } from '../plugins/shop/orders.ts';
import {
  callCourier,
  dropParcel,
  findParcel,
  followParcels,
  labelOf,
  linkOf,
  pack,
  parcelsOf,
  unpacked,
  type Packing,
} from '../plugins/shop/parcels.ts';
import { findPoint, metres, ownPoints, readOrlen, refreshPoints, searchPoints } from '../plugins/shop/points.ts';
import { toCents } from '../plugins/shop/money.ts';
import { get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
const secret = encrypt('secret');
const SETTINGS = {
  seller_name: 'Sklep Testowy',
  sender_name: 'Jan Nadawca',
  sender_phone: '+48 600 100 200',
  sender_email: 'shop@example.com',
  sender_street: 'Długa 1/2',
  sender_city: '00-001 Warszawa',
  cod_account: '11 2222 3333 4444 5555 6666 7777',
  inpost_mode: 'test',
  inpost_org: '7',
  inpost_token: secret,
  dpd_mode: 'test',
  dpd_login: 'l',
  dpd_password: secret,
  dpd_fid: '1',
  dhl_mode: 'test',
  dhl_login: 'l',
  dhl_password: secret,
  dhl_account: '9',
  orlen_mode: 'test',
  orlen_partner: 'P',
  orlen_key: secret,
  post_mode: 'test',
  post_login: 'l',
  post_password: secret,
  shipping: [{ name: 'ORLEN', kind: 'point', carrier: 'orlen', price: '9' }],
};
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  await setOption('admin_email', 'office@example.com');
  stopPlugin('shop');
  await setOption('active_plugins', []);
  await setOption('plugin_shop', SETTINGS);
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
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

it('takes addresses and numbers apart the way carriers want them', () => {
  for (const [text, street, house, flat] of [
    ['Długa 5', 'Długa', '5', ''],
    ['Al. Jana Pawła II 12A/7', 'Al. Jana Pawła II', '12A', '7'],
    ['3 Maja 10 m. 4', '3 Maja', '10', '4'],
    ['Osiedle Zielone 5-7', 'Osiedle Zielone', '5-7', ''],
    ['Dziura', 'Dziura', '', ''],
  ])
    expect(splitStreet(text)).toEqual({ street, house, flat });
  expect(['+48 600-100-200', '0048600100200', '600100200', '+49 170 1234567'].map(phoneOf)).toEqual([
    '600100200',
    '600100200',
    '600100200',
    '491701234567',
  ]);
});
it('counts working days with Polish holidays', () => {
  expect(['2026-04-06', '2026-06-04', '2027-03-29', '2026-12-24', '2026-12-28'].map(isHoliday)).toEqual([true, true, true, true, false]);
  const base = { today: '2026-12-22', hour: 10, cutoff: 12, packing: 0, from: 1, to: 2 };
  expect(expected(base)).toEqual({ from: '2026-12-23', to: '2026-12-28' });
  expect(expected({ ...base, hour: 12 })).toEqual({ from: '2026-12-28', to: '2026-12-29' });
  expect(expected({ ...base, release: '2027-01-06' })).toEqual({ from: '2027-01-08', to: '2027-01-11' });
  expect(expected({ ...base, to: 0 })).toBeNull();
});
it('prices parcels by size and weight together and hides ways that do not fit', () => {
  const line = (size: string, quantity: number): FullLine => ({ fields: { shop_size: size }, quantity }) as unknown as FullLine;
  expect(sidesOf('10 x 30,5 x 20')).toEqual([30.5, 20, 10]);
  expect([boxOf([line('30x20x5', 2), line('10x10x10', 1)]), boxOf([line('30x20x5', 1), line('', 1)])]).toEqual([[30, 20, 20], []]);
  const way = [{ name: 'Automat', kind: 'point', carrier: 'inpost', price: '5', sizes: '64 x 38 x 8 = 12,99\n64 x 38 x 19 = 14,99' }];
  const price = (sides: number[]): number | undefined => shippingsFor(way, { total: 0, weight: 0, sides }, 'PL', toCents)[0]?.price;
  expect([price([60, 30, 8]), price([60, 30, 9]), price([65, 5, 5]), price([])]).toEqual([1299, 1499, undefined, 500]);
});

const ORLEN = (rows: [string, string, string, string, string][]): string =>
  `<DataSet><NewDataSet>${rows.map(([code, city, zip, lat, lon]) => `<LocationWithAllData2 diffgr:id="x"><DestinationCode>${code}</DestinationCode><StreetName>A &amp; B</StreetName><BuildingNumber>1</BuildingNumber><City>${city}</City><Zipcode>${zip}</Zipcode><Longitude>${lon}</Longitude><Latitude>${lat}</Latitude><PSD>1</PSD><Available>T</Available><PointType>APM</PointType></LocationWithAllData2>`).join('')}</NewDataSet></DataSet>`;
it('finds the nearest points and keeps the old list when the new one is broken', async () => {
  expect(metres({ lat: 52.2297, lon: 21.0122 }, { lat: 50.0647, lon: 19.945 }) / 1000).toBeCloseTo(252, -1);
  let body = ORLEN([
    ['WA-1', 'Warszawa', '00-001', '52.23', '21.01'],
    ['WA-2', 'Warszawa', '00-030', '52.24', '21.01'],
    ['WA-3', 'Warszawa', '02-700', '52.19', '21.02'],
    ['KR-1', 'Kraków', '30-001', '50.06', '19.94'],
    ['WA-1', 'Warszawa', '00-001', '52.23', '21.01'],
  ]);
  vi.stubGlobal('fetch', async () => new Response(body));
  expect(readOrlen(body)[0].slice(0, 4)).toEqual(['orlen', 'WA-1', 'Automat ORLEN Paczka 1', 'A & B 1']);
  expect(await refreshPoints(true)).toBe(4);
  expect((await searchPoints('orlen', '00001')).map((one) => one.code)).toEqual(['WA-1', 'WA-2', 'WA-3']);
  expect((await searchPoints('orlen', '30-999')).map((one) => one.code)).toEqual(['KR-1']);
  expect((await searchPoints('orlen', 'kraków')).length + (await searchPoints('orlen', 'Kraków')).length).toBeGreaterThan(0);
  expect([(await findPoint('orlen', 'kr-1'))?.address, await findPoint('orlen', 'KR-9'), await findPoint('orlen', "x' OR 1=1")]).toEqual([
    'A & B 1, 30-001 Kraków',
    null,
    null,
  ]);
  body = ORLEN([['WA-1', 'Warszawa', '00-001', '52.23', '21.01']]);
  await expect(refreshPoints(true)).rejects.toThrow('not complete');
  expect(await findPoint('orlen', 'KR-1')).not.toBeNull();
  expect(ownPoints('Sklep; Długa 5; Warszawa\n\nMagazyn')).toMatchObject([
    { code: '1', name: 'Sklep', address: 'Długa 5, Warszawa' },
    { code: '2', name: 'Magazyn', address: '' },
  ]);
});

let keys = 0;
async function buy(quantity: number, more = {}): Promise<Order> {
  const key = `d-${++keys}`;
  const post = await savePost({
    type: 'product',
    status: 'publish',
    title: `Thing ${key}`,
    meta: { shop_kind: 'simple', shop_price: '50', shop_weight: 400 },
  });
  await setStock((await itemsOf(post.id))[0].id, 10, '', null);
  const [item] = await itemsOf(post.id);
  return (
    await placeOrder({
      key,
      email: 'ola@example.com',
      userId: null,
      visitor: '',
      lines: [{ item, post, fields: {}, price: priceOf(item), quantity, total: priceOf(item).now * quantity, problem: '' as const }],
      shipping: null,
      currency: 'PLN',
      payment: { id: 'cod', name: '', about: '', text: '', fee: 0, later: true, hold: 0 },
      data: {
        address: { name: 'Ola Nowak', street: 'Krótka 2/3', postcode: '00-002', city: 'Warszawa', country: 'PL' },
        phone: '+48 700 100 200',
        company: '',
        nip: '',
        note: '',
        language: 'pl',
        shippingName: '',
        paymentName: '',
        paymentText: '',
        extra: [],
        consents: [],
        ...more,
      },
    })
  ).order;
}
const packing = async (order: Order, carrier: string, quantity: number, more: Partial<Packing> = {}): Promise<Packing> => ({
  carrier,
  key: `p-${++keys}`,
  weight: 800,
  size: 'M',
  sides: [10, 30, 20],
  point: '',
  insured: false,
  insurance: order.items_total,
  pieces: new Map([[Number((await linesOf(order.id))[0].id), quantity]]),
  ...more,
});
it('splits an order into parcels, asks for the money once and closes it when all have come', async () => {
  const calls: { path: string; body: any }[] = [];
  const state: Record<string, string> = {};
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const url = new URL(address);
    expect(url.host).toBe('sandbox-api-shipx-pl.easypack24.net');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret');
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path: url.pathname, body });
    if (url.pathname.endsWith('/label')) return new Response(`%PDF-${'x'.repeat(60)}`);
    if (url.pathname.endsWith('/dispatch_orders')) return Response.json({ id: 55 });
    if (body) {
      const id = String(calls.length);
      state[id] = 'created';
      return Response.json({ id: Number(id), status: 'created', tracking_number: null }, { status: 201 });
    }
    const id = url.pathname.split('/').at(-1)!;
    return Response.json({ id: Number(id), status: state[id], tracking_number: `T${id}` });
  });
  const order = await buy(3);
  const first = await packing(order, 'inpost', 2, { point: 'waw01a' });
  const [one, same] = await Promise.all([pack(order, first, null), pack(order, first, null)]);
  expect([one.id === same.id || same.status === 'new', (await parcelsOf(order.id)).length]).toEqual([true, 1]);
  expect(calls[0].body).toMatchObject({
    service: 'inpost_locker_standard',
    parcels: [{ template: 'medium' }],
    cod: { amount: 150 },
    insurance: { amount: 150 },
    custom_attributes: { target_point: 'WAW01A', sending_method: 'dispatch_order' },
    receiver: { first_name: 'Ola', last_name: 'Nowak', phone: '700100200' },
  });
  expect((await unpacked(order)).map((line) => line.left)).toEqual([1]);
  await pack(order, await packing(order, 'inpost', 5), null);
  expect(calls[1].body).toMatchObject({
    service: 'inpost_courier_standard',
    parcels: [{ dimensions: { length: '300', width: '200', height: '100' }, weight: { amount: '0.80' } }],
    receiver: { address: { street: 'Krótka', building_number: '2/3' } },
  });
  expect(calls[1].body.cod).toBeUndefined();
  await expect(pack(order, await packing(order, 'inpost', 1), null)).rejects.toThrow('wkładasz');
  const picked = await Promise.allSettled([
    callCourier('inpost', '2027-01-04', '10:00', '16:00'),
    callCourier('inpost', '2027-01-04', '10:00', '16:00'),
  ]);
  expect(picked.filter((one_) => one_.status === 'fulfilled')).toMatchObject([{ value: { number: '55', parcels: 2 } }]);
  expect((await labelOf((await parcelsOf(order.id))[0])).subarray(0, 5).toString()).toBe('%PDF-');
  await run("UPDATE {shop_orders} SET status = 'sent' WHERE id = ?", order.id);
  const [a, b] = (await parcelsOf(order.id)).map((parcel) => parcel.outside_id);
  Object.assign(state, { [a]: 'delivered', [b]: 'out_for_delivery' });
  expect(await followParcels()).toBe(2);
  expect((await findOrder(order.id))!.status).toBe('sent');
  state[b] = 'delivered';
  await followParcels(order.id);
  const done = (await findOrder(order.id))!;
  expect([done.status, !!done.paid_at, linkOf((await parcelsOf(order.id))[0])]).toEqual([
    'done',
    true,
    `https://inpost.pl/sledzenie-przesylek?number=T${a}`,
  ]);
});
it('keeps a parcel nobody knows about and forgets one that was refused', async () => {
  const order = await buy(1);
  let answer: () => Promise<Response> = async () =>
    Response.json({ error: 'validation_failed', details: { receiver: [{ phone: ['invalid'] }] } }, { status: 400 });
  vi.stubGlobal('fetch', () => answer());
  await expect(pack(order, await packing(order, 'inpost', 1), null)).rejects.toThrow('phone');
  expect(await parcelsOf(order.id)).toEqual([]);
  answer = async () => {
    throw new TypeError('fetch failed');
  };
  await expect(pack(order, await packing(order, 'inpost', 1), null)).rejects.toThrow('nie odpowiada');
  const [parcel] = await parcelsOf(order.id);
  expect([parcel.status, (await unpacked(order))[0].left]).toEqual(['unsure', 0]);
  await dropParcel(parcel);
  expect((await unpacked(order))[0].left).toBe(1);
  await expect(pack(order, await packing(order, 'orlen', 1), null)).rejects.toThrow('punktu');
  await expect(pack(order, await packing(order, 'dpd', 1, { point: 'X1234' }), null)).rejects.toThrow('punktów');
  const own = await pack(order, await packing(order, 'own', 1, { weight: 0, tracking: 'ABC', link: 'javascript:alert(1)' }), null);
  expect([own.status, linkOf(own)]).toEqual(['moving', '']);
});
it('never orders a real parcel from a test copy', async () => {
  await setOption('environment', 'test');
  expect([carrierOf('inpost')!.ready(SETTINGS), carrierOf('inpost')!.ready({ ...SETTINGS, inpost_mode: 'live' })]).toEqual([true, false]);
});
it('speaks with carriers that use SOAP and reads what they say', async () => {
  const order = await buy(1);
  let body = '';
  const PDF = Buffer.from(`%PDF-${'x'.repeat(60)}`).toString('base64');
  const answers: Record<string, string> = {
    generatePackagesNumbersV9:
      '<return><Status>OK</Status><SessionId>5</SessionId><Packages><Package><Status>OK</Status><Parcels><Parcel><Waybill>0000001</Waybill></Parcel></Parcels></Package></Packages></return>',
    createShipments: '<createShipmentsResult><item><shipmentId>0000002</shipmentId></item></createShipmentsResult>',
    GenerateLabelBusinessPackTwo: `<GenerateLabelBusinessPackTwoResult><xs:schema/><diffgr:diffgram xmlns:diffgr="d"><NewDataSet><T><Err>000</Err><ErrDes>saved</ErrDes><PackCode_RUCH>0000003</PackCode_RUCH></T></NewDataSet></diffgr:diffgram></GenerateLabelBusinessPackTwoResult><LabelData>${PDF}</LabelData>`,
    addShipment: '<retval numerNadania="0000004" guid="G"/>',
  };
  let broken = '';
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    body = String(init.body);
    const method = /<soapenv:Body><(?:\w+:)?(\w+)/.exec(body)![1];
    return new Response(
      `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${broken || `<n:${method}Response xmlns:n="n">${answers[method]}</n:${method}Response>`}</s:Body></s:Envelope>`,
      { status: broken ? 500 : 200 },
    );
  });
  for (const [carrier, tracking, point] of [
    ['dpd', '0000001', ''],
    ['dhl', '0000002', ''],
    ['orlen', '0000003', 'WA-1'],
    ['post', '0000004', ''],
  ]) {
    const parcel = await pack(order, await packing(order, carrier, 1, { point }), null);
    // Numbers keep the zeros at the front.
    expect([carrier, parcel.tracking]).toEqual([carrier, tracking]);
    expect(body).toMatch(/150|5000|50\.00/);
    if (carrier === 'orlen') expect((await labelOf(parcel)).length).toBeGreaterThan(50);
    await dropParcel((await findParcel(parcel.id))!);
  }
  broken = '<s:Fault><faultstring>Bad &lt;password&gt;</faultstring></s:Fault>';
  await expect(pack(order, await packing(order, 'dhl', 1), null)).rejects.toThrow('Bad <password>');
  expect((await get('SELECT COUNT(*) AS n FROM {shop_parcels} WHERE status = ?', 'unsure'))!.n == 0).toBe(true);
});
