import { afterEach, beforeEach, expect, it } from 'vitest';
import { book, findBooking, type Booking } from '../plugins/booking/model.ts';
import { payFor } from '../plugins/booking/money.ts';
import { addDays, iso, local, moment, readHours } from '../plugins/booking/time.ts';
import { itemsOf, priceOf, setStock, today } from '../plugins/shop/catalog.ts';
import { findOrder, moveOrder, placeOrder, type Order } from '../plugins/shop/orders.ts';
import { pastChanges, undoPrices } from '../plugins/shop/prices.ts';
import { all, insert, now } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { answer as mcp } from '../src/core/mcp.ts';
import { setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost, type Post } from '../src/core/posts.ts';
import { saveRole } from '../src/core/roles.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite, settle } from './setup.ts';

const ZONE = 'Europe/Warsaw';
const sent: Message[] = [];
let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  sent.length = 0;
  for (const name of ['shop', 'booking']) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('timezone', ZONE);
  await setOption('admin_email', 'owner@example.com');
  await setOption('plugin_shop', { account: '11', transfer: true });
  await setOption('plugin_booking', { hours: 'pn-nd 8:00-16:00' });
  await togglePlugin('shop', true);
  await togglePlugin('booking', true);
  addFilter('mail.transport', () => ({ name: 'test', send: async (message) => void sent.push(message) }), 10, 'test');
});
afterEach(async () => {
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const ask = async (name: string, args: Record<string, unknown> = {}, access: Record<string, unknown> = {}): Promise<any> => {
  const reply = (await mcp(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    { user: boss, writes: true, via: 'MCP', address: '127.0.0.1', ...access },
  )) as any;
  if (reply.error) return reply.error.message;
  return reply.result.isError ? reply.result.content[0].text : JSON.parse(reply.result.content[0].text);
};
const listed = async (access: Record<string, unknown>): Promise<string[]> => {
  const reply = (await mcp(
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { user: boss, writes: true, via: 'MCP', address: '127.0.0.1', ...access },
  )) as any;
  return reply.result.tools.map((tool: any) => tool.name).filter((name: string) => /^(shop|booking)_/.test(name));
};
const product = (title: string, meta: Record<string, unknown> = {}): Promise<Post> =>
  savePost({ type: 'product', status: 'publish', title, meta: { shop_kind: 'simple', shop_price: '10,00', ...meta } });
let keys = 0;
const buy = async (post: Post, quantity = 1): Promise<Order> => {
  const [item] = await itemsOf(post.id);
  const placed = await placeOrder({
    key: `tools-${++keys}`,
    email: 'ola@example.com',
    userId: null,
    visitor: '',
    lines: [{ item, post, fields: {}, price: priceOf(item), quantity, total: priceOf(item).now * quantity, problem: '' }],
    shipping: null,
    currency: 'PLN',
    payment: { id: 'transfer', name: 'Przelew', about: '', text: '', fee: 0, later: false, hold: 1440 },
    data: {
      address: { name: 'Ola Kowalska', street: 'Prosta 2', postcode: '00-001', city: 'Warszawa', country: 'PL' },
      phone: '600100200',
      company: '',
      nip: '',
      note: 'Dzwonek nie działa',
      language: 'pl',
      shippingName: '',
      paymentName: 'Przelew',
      paymentText: '',
      extra: [],
      consents: [],
    },
  } as never);
  return placed.order;
};
const SHOP = ['cancel_order', 'order', 'orders', 'products', 'sales', 'set_price', 'set_status', 'set_stock'].map((name) => `shop_${name}`);
const BOOKING = ['cancel', 'free', 'list', 'move', 'one', 'things'].map((name) => `booking_${name}`);

it('shows an assistant only the tools its account and key may use', async () => {
  expect(await listed({})).toEqual([...BOOKING, ...SHOP]);
  const reads = [
    'booking_free',
    'booking_list',
    'booking_one',
    'booking_things',
    'shop_order',
    'shop_orders',
    'shop_products',
    'shop_sales',
  ];
  expect(await listed({ writes: false })).toEqual(reads);
  // A key for drafts changes nothing that customers see.
  expect(await listed({ drafts: true })).toEqual(reads);
  expect(await listed({ user: await account('pisze', 'author') })).toEqual([]);
  expect(await ask('shop_set_stock', { item: 1, stock: 1 }, { drafts: true })).toContain('Unknown tool');
});
it('answers about an empty shop', async () => {
  expect(await ask('shop_orders')).toEqual({ total: 0, page: 1, pages: 0, orders: [] });
  expect(await ask('shop_products')).toMatchObject({ total: 0, products: [] });
  expect(await ask('shop_sales')).toMatchObject({ orders: 0, turnover: 0, margin: null, products: [], to: today() });
  expect(await ask('booking_things')).toEqual({ timezone: ZONE, things: [] });
  expect(await ask('booking_list')).toMatchObject({ total: 0, bookings: [] });
  expect(await ask('shop_order', { id: 77 })).toBe('Nie ma takiego zamówienia.');
  expect(await ask('booking_one', { id: 77 })).toBe('Nie ma takiej rezerwacji.');
});
it('tells who bought only to an account with the right to orders', async () => {
  const order = await buy(await product('Kubek'), 2);
  const mine = await ask('shop_order', { id: order.id });
  expect(mine).toMatchObject({
    status: 'new',
    total: 20,
    customer: 'Ola Kowalska',
    email: 'ola@example.com',
    phone: '600100200',
    address: { street: 'Prosta 2' },
    may_become: ['paid', 'cancelled'],
    lines: [{ name: 'Kubek', quantity: 2, price: 10, total: 20 }],
  });
  expect(await ask('shop_orders', { search: 'kowalska' })).toMatchObject({ total: 1 });
  expect(await ask('shop_orders', { status: 'sent' })).toMatchObject({ total: 0 });
  expect(await ask('shop_orders', { from: '2026-02-31' })).toBe('Data jest nieprawidłowa.');

  const counts = await account('liczy', (await saveRole('administrator', 'Liczy', ['shop_reports'] as never)) as never);
  const theirs = JSON.stringify([
    await ask('shop_orders', {}, { user: counts }),
    await ask('shop_order', { id: order.id }, { user: counts }),
  ]);
  expect(theirs).toContain('Kubek');
  for (const secret of ['Kowalska', 'ola@', '600100200', 'Prosta', 'Dzwonek']) expect(theirs).not.toContain(secret);
  expect(await ask('shop_orders', { search: 'ola@example.com' }, { user: counts })).toContain('Nie masz uprawnień');
  expect(await ask('shop_products', {}, { user: counts })).toContain('Unknown tool');
});
it('gives products with prices and stock, and changes the stock only from the number that was read', async () => {
  const cup = await product('Kubek', { shop_low_stock: 3, shop_sku: 'KUB-1' });
  await product('Talerz');
  const [item] = await itemsOf(cup.id);
  await setStock(item.id, 2, 'hand', null);
  expect(await ask('shop_products', { search: 'kub-1' })).toMatchObject({
    total: 1,
    products: [{ item: item.id, title: 'Kubek', price: 10, stock: 2 }],
  });
  expect((await ask('shop_products', { stock: 'low' })).products.map((one: any) => one.title)).toEqual(['Kubek']);
  expect(await ask('shop_products', { stock: 'out' })).toMatchObject({ total: 0 });

  expect(await ask('shop_set_stock', { item: item.id, stock: 9, seen: 5 })).toContain('Stan zmienił się');
  expect(await ask('shop_set_stock', { item: item.id, stock: -1 })).toBe('Podaj liczbę sztuk.');
  expect(await ask('shop_set_stock', { item: 999, stock: 1 })).toBe('Nie ma takiego produktu.');
  expect(await ask('shop_set_stock', { item: item.id, stock: 9, seen: 2, reason: 'dostawa' })).toMatchObject({ stock: 9 });
  expect(await all('SELECT change_by, reason, user_id FROM {shop_moves} ORDER BY id DESC LIMIT 1')).toMatchObject([
    { change_by: 7, reason: 'dostawa', user_id: boss.id },
  ]);
});
it('changes one price in the same way as the screen, so a person can take it back', async () => {
  const cup = await product('Kubek');
  const shirt = await product('Koszulka', {
    shop_kind: 'variants',
    shop_price: '50,00',
    shop_sale_from: '2026-01-01',
    shop_variants: [
      { name: 'S', price: '40,00' },
      { name: 'M', price: '45,00' },
      { name: 'L', price: '' },
    ],
  });
  const [item] = await itemsOf(cup.id);
  const [small, , large] = await itemsOf(shirt.id);
  const changed = await ask('shop_set_price', { item: item.id, price: 12.5 });
  expect(changed).toMatchObject({ regular_price: 12.5, price: 12.5 });
  expect(await ask('shop_set_price', { item: item.id, price: 9, kind: 'sale' })).toMatchObject({ price: 9, regular_price: 12.5 });
  expect(await ask('shop_set_price', { item: item.id, price: 0, kind: 'sale' })).toMatchObject({ price: 12.5, sale_price: null });
  expect((await pastChanges()).length).toBe(3);

  expect(await ask('shop_set_price', { item: small.id, price: 42 })).toMatchObject({ variant: 'S', price: 42 });
  expect(await ask('shop_set_price', { item: small.id, price: 30, kind: 'sale' })).toMatchObject({ price: 30, sale_from: '2026-01-01' });
  expect((await itemsOf(shirt.id)).map((one) => [one.price, one.sale_price])).toEqual([
    [4200, 3000],
    [4500, null],
    [5000, null],
  ]);
  expect(await ask('shop_set_price', { item: large.id, price: 42 })).toContain('bierze cenę z produktu');
  for (const args of [{ price: 0 }, { price: -1 }, { price: 1e12 }])
    expect(await ask('shop_set_price', { item: item.id, ...args })).toBe('Podaj poprawną cenę.');
  expect(await ask('shop_set_price', { item: item.id, price: 20, kind: 'sale' })).toContain('niższa');
  expect(await ask('shop_set_price', { item: item.id, price: '20' })).toContain('Wrong type');

  await ask('shop_set_price', { item: item.id, price: 15 });
  const { change } = await ask('shop_set_price', { item: item.id, price: 16 });
  await undoPrices(change);
  expect((await itemsOf(cup.id))[0].price).toBe(1500);
});
it('moves and cancels an order as the panel does, with letters and stock', async () => {
  const cup = await product('Kubek');
  const [item] = await itemsOf(cup.id);
  await setStock(item.id, 5, 'hand', null);
  const order = await buy(cup, 2);
  expect(await ask('shop_set_status', { id: order.id, status: 'sent' })).toBe('Tego stanu nie można teraz ustawić.');
  expect(await ask('shop_set_status', { id: order.id, status: 'refunded' })).toContain('must be one of');
  expect(await ask('shop_set_status', { id: order.id, status: 'paid' })).toMatchObject({ before: 'new', status: 'paid' });
  await settle();
  sent.length = 0;
  expect(await ask('shop_set_status', { id: order.id, status: 'sent', tracking: 'PACZKA-7' })).toMatchObject({ status: 'sent' });
  await settle();
  expect(sent.find((one) => one.to === 'ola@example.com')?.html).toContain('PACZKA-7');
  expect(await ask('shop_cancel_order', { id: order.id })).toBe('Tego stanu nie można teraz ustawić.');
  expect(await ask('shop_sales', { by_day: true })).toMatchObject({
    orders: 1,
    pieces: 2,
    turnover: 20,
    products: [{ name: 'Kubek', pieces: 2 }],
  });
  expect(await ask('shop_sales', { from: '2020-01-01', to: '2026-01-01' })).toContain('rok');

  const other = await buy(cup, 1);
  expect((await itemsOf(cup.id))[0].stock).toBe(2);
  sent.length = 0;
  expect(await ask('shop_cancel_order', { id: other.id, reason: 'Klient zrezygnował' })).toMatchObject({ status: 'cancelled' });
  await settle();
  expect((await itemsOf(cup.id))[0].stock).toBe(3);
  expect(sent.some((one) => one.to === 'ola@example.com')).toBe(true);
  expect((await ask('shop_order', { id: other.id })).history.at(-1)?.text ?? '').toBeTypeOf('string');
  expect(JSON.stringify((await ask('shop_order', { id: other.id })).history)).toContain('Klient zrezygnował');
});

const soon = (days: number): string => addDays(local(Date.now(), ZONE).slice(0, 10), days);
const reserve = async (post: Post, clock: string, more: Record<string, unknown> = {}): Promise<Booking> =>
  (
    await book({
      key: `tools-b-${++keys}`,
      post,
      start: iso(moment(`${soon(5)}T${clock}`, ZONE)),
      people: 1,
      name: 'Ola',
      email: 'ola@example.com',
      phone: '600100200',
      data: { note: '', language: 'pl' },
      ...more,
    } as never)
  ).bookings[0];
it('finds free times, moves a visit and cancels it, telling the customer each time', async () => {
  const massage = await savePost({ type: 'service', status: 'publish', title: 'Masaż', meta: { bk_minutes: 60 } });
  const person = await insert('bk_sources', {
    kind: 'person',
    name: 'Ewa',
    active: 1,
    data: JSON.stringify({ services: [massage.id], hours: readHours('pn-nd 8-12'), off: [], email: '', amount: 1, share: 0 }),
    created_at: now(),
  });
  const visit = await reserve(massage, '09:00');
  expect((await ask('booking_things')).things).toMatchObject([{ thing: massage.id, kind: 'service', minutes: 60 }]);
  const free = await ask('booking_free', { thing: massage.id, from: soon(5), to: soon(5) });
  expect(free.times.map((one: any) => one.start.slice(11))).toEqual(['08:00', '10:00', '11:00']);
  expect(free.times[0]).toMatchObject({ person: 'Ewa', person_id: person });
  expect(await ask('booking_free', { thing: massage.id, from: soon(1), to: soon(60) })).toContain('31 dni');
  expect(await ask('booking_free', { thing: massage.id, from: '2026-13-45' })).toBe('Data jest nieprawidłowa.');
  expect(await ask('booking_free', { thing: 9999 })).toContain('Nie ma takiej usługi');

  const list = await ask('booking_list', { search: 'OLA' });
  expect(list).toMatchObject({ total: 1, bookings: [{ id: visit.id, what: 'Masaż', person: 'Ewa', start: `${soon(5)}T09:00` }] });
  expect(JSON.stringify(list)).not.toContain('600100200');
  expect(await ask('booking_one', { id: visit.id })).toMatchObject({ email: 'ola@example.com', phone: '600100200' });
  expect(await ask('booking_list', { to: soon(4) })).toMatchObject({ total: 0 });

  await settle();
  sent.length = 0;
  expect(await ask('booking_move', { id: visit.id, start: 'jutro' })).toBe('Podaj nowy termin.');
  expect(await ask('booking_move', { id: visit.id, start: '2020-01-01T10:00' })).toBe('Ten termin już minął.');
  expect(typeof (await ask('booking_move', { id: visit.id, start: `${soon(5)}T15:00` }))).toBe('string');
  expect(sent).toEqual([]);
  expect(await ask('booking_move', { id: visit.id, start: `${soon(5)}T11:00` })).toMatchObject({
    before: `${soon(5)}T09:00`,
    start: `${soon(5)}T11:00`,
  });
  await settle();
  expect(sent.find((one) => one.to === 'ola@example.com')?.subject).toContain('Nowy termin');
  sent.length = 0;
  expect(await ask('booking_cancel', { id: visit.id, message: 'Ewa jest chora' })).toMatchObject({ status: 'cancelled', refund: false });
  await settle();
  expect(sent.find((one) => one.to === 'ola@example.com')?.html).toContain('Ewa jest chora');
  expect(await ask('booking_cancel', { id: visit.id, refund: true })).toBe('Tej rezerwacji nie da się odwołać.');
  expect((await findBooking(visit.id))!.data.refund).toBe('keep');
});
it('gives the money for a cancelled visit back only when it is told to', async () => {
  const post = await savePost({
    type: 'service',
    status: 'publish',
    title: 'Masaż',
    meta: { bk_minutes: 60, bk_price: '200', bk_pay: 'full' },
  });
  const notes = async (id: number): Promise<string> =>
    JSON.stringify(await all("SELECT text FROM {shop_events} WHERE order_id = ? AND kind = 'note'", id));
  for (const [clock, refund] of [
    ['09:00', false],
    ['11:00', true],
  ] as const) {
    const visit = await reserve(post, clock, {
      data: { note: '', language: 'pl', address: { name: 'Ola', street: 'Prosta 1', postcode: '00-001', city: 'Warszawa', country: 'PL' } },
    });
    await payFor([visit], visit.price, 'transfer', '/', '23');
    const orderId = (await findBooking(visit.id))!.order_id!;
    await moveOrder((await findOrder(orderId))!, 'paid', null);
    expect(await ask('booking_cancel', { id: visit.id, ...(refund ? { refund } : {}) })).toMatchObject({ status: 'cancelled', refund });
    await settle();
    expect((await notes(orderId)).includes('zwróć klientowi')).toBe(refund);
  }
});
it('counts the places of an event and the nights of a stay', async () => {
  const talk = await savePost({
    type: 'event',
    status: 'publish',
    title: 'Wykład',
    meta: {
      bk_day: soon(5),
      bk_from: '18:00',
      bk_to: '19:00',
      bk_signup: true,
      bk_total: 10,
      bk_tickets: [{ name: 'Zwykły', price: '20' }],
    },
  });
  await reserve(talk, '18:00', { people: 3, ticket: 'Zwykły' });
  const { dates } = await ask('booking_free', { thing: talk.id, from: soon(5), to: soon(6) });
  expect(dates).toEqual([
    { start: `${soon(5)}T18:00`, end: `${soon(5)}T19:00`, places: 7, tickets: [{ name: 'Zwykły', price: 20, places: 7 }] },
  ]);
  const room = await savePost({ type: 'stay', status: 'publish', title: 'Pokój', meta: { bk_units: 1, bk_night: '200' } });
  await reserve(room, '00:00', { start: soon(5), until: soon(7) });
  expect((await ask('booking_free', { thing: room.id, from: soon(4), to: soon(8) })).nights).toEqual([soon(4), soon(7), soon(8)]);
});
