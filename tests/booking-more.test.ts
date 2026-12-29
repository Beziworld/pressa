import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blockHours, blockNights, dropBlock, nightsIn, takeNights, roomItems, roomMark, rooms } from '../plugins/booking/blocks.ts';
import { addCode, codeFor, findCode } from '../plugins/booking/codes.ts';
import { lanes } from '../plugins/booking/grid.ts';
import { busyIn, calendar } from '../plugins/booking/ics.ts';
import {
  about,
  book,
  bookingsWhere,
  findBooking,
  freeTimes,
  markOf,
  openHours,
  setStatus,
  type Booking,
  type Wish,
} from '../plugins/booking/model.ts';
import { bookingsCsv, occupancy } from '../plugins/booking/occupancy.ts';
import { finishJoin, joinUrl, sendNow, syncCalendars } from '../plugins/booking/outside.ts';
import { boxHtml } from '../plugins/booking/pages.ts';
import { sendSms } from '../plugins/booking/tell.ts';
import { addDays, iso, local, moment, readHours } from '../plugins/booking/time.ts';
import { findOrder, moveOrder, placeOrder } from '../plugins/shop/orders.ts';
import { all, get, insert, now, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, meta, savePost, type Post } from '../src/core/posts.ts';
import { runJobs } from '../src/core/queue.ts';
import { sign } from '../src/core/render.ts';
import { account, freshSite, settle } from './setup.ts';
import type { User } from '../src/core/users.ts';

const ZONE = 'Europe/Warsaw';
const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  admin = await account('boss', 'administrator');
  sent.length = 0;
  for (const name of ['shop', 'booking']) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('timezone', ZONE);
  await setOption('admin_email', 'office@example.com');
  await setOption('plugin_booking', {
    hours: 'pn-nd 8:00-16:00',
    google_id: 'g',
    google_secret: encrypt('s'),
    outlook_id: 'o',
    outlook_secret: encrypt('s'),
  });
  await setOption('plugin_shop', { account: '11 2222', transfer: true });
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
  await togglePlugin('booking', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const soon = (days: number): string => addDays(local(Date.now(), ZONE).slice(0, 10), days);
const at = (day: string, clock: string, zone = ZONE): string => iso(moment(`${day}T${clock}`, zone));
const entry = (type: string, fields: Record<string, unknown>, title = 'Masaż'): Promise<Post> =>
  savePost({ type, status: 'publish', title, meta: fields });
let keys = 0;
const make = async (post: Post, wish: Partial<Wish>): Promise<Booking> =>
  (
    await book({
      key: `more-${++keys}`,
      post,
      start: at(soon(5), '10:00'),
      people: 1,
      name: 'Ola',
      email: 'ola@example.com',
      phone: '',
      data: { note: '', language: 'pl' },
      ...wish,
    })
  ).bookings[0];
const person = (post: Post, name: string, more: Record<string, unknown> = {}): Promise<number> =>
  insert('bk_sources', {
    kind: 'person',
    name,
    active: 1,
    data: JSON.stringify({ services: [post.id], hours: readHours('pn-nd 8-16'), off: [], email: '', amount: 1, share: 0, ...more }),
    created_at: now(),
  });
async function send(route: string, fields: Record<string, string>): Promise<URL> {
  const stamp = String(Date.now() - 60_000);
  const body = new FormData();
  for (const [name, value] of Object.entries({
    stamp,
    check: sign(`booking:${stamp}`),
    key: `key-of-the-form-number-${++keys}`,
    name: 'Ola',
    email: 'ola@example.com',
    language: 'pl',
    ...fields,
  }))
    body.set(name, value);
  const url = new URL(`http://localhost:4321/pressa/booking/${route}`);
  const response = await pluginRoute(`booking/${route}`)!({
    request: new Request(url, { method: 'POST', body }),
    url,
    user: null,
    address: '1.1.1.1',
    sure: false,
  });
  return new URL(response.headers.get('location')!, url);
}
const ask = (route: string, query: Record<string, string>, user: unknown = null): Promise<Response> => {
  const url = new URL(`http://localhost:4321/pressa/booking/${route}?${new URLSearchParams(query)}`);
  return Promise.resolve(
    pluginRoute(`booking/${route}`)!({ request: new Request(url), url, user, address: '2.2.2.2', sure: false } as never),
  );
};
const screen = (slug: string) => screens().find((one) => one.plugin === 'booking' && one.slug === slug)!;
let admin: User;
const show = async (slug: string, query = ''): Promise<string> => {
  const url = new URL(`http://localhost:4321/admin/x/booking/${slug}${query}`);
  return String(await screen(slug).render({ url, params: url.searchParams, user: admin } as never));
};
const act = async (slug: string, action: string, fields: Record<string, string>): Promise<string> => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const url = new URL(`http://localhost:4321/admin/x/booking/${slug}`);
  return String(await screen(slug).actions![action](form, { url, params: url.searchParams, user: admin } as never));
};
const timesOf = async (post: Post, day: string): Promise<string[]> => {
  const { fields } = await about(post);
  return (await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, day, day)).map((one) => local(one.start, ZONE).slice(11));
};

it('reads hours with names of days in every language of the panel', () => {
  const week = Object.fromEntries([1, 2, 3, 4, 5].map((day) => [day, [[540, 1020]]]));
  for (const [code, days] of Object.entries({ uk: 'пн-пт', cs: 'po-pá', fr: 'lun-ven', es: 'lun-vie', it: 'lun-ven' }))
    expect(readHours(`${days} 9:00-17:00`, code), code).toEqual(week);
  expect(readHours('středa 9-10\nčt 9-10', 'cs')).toEqual({ 3: [[540, 600]], 4: [[540, 600]] });
});
describe('dates', () => {
  it('reads a weekday counted from the end of a month', async () => {
    const spans = (rule: string): string[] =>
      busyIn(
        `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20270129T090000Z\r\nDTEND:20270129T100000Z\r\nRRULE:${rule}\r\nEND:VEVENT\r\nEND:VCALENDAR`,
        'UTC',
        Date.parse('2027-01-01T00:00:00Z'),
        Date.parse('2027-06-01T00:00:00Z'),
      ).map((one) => iso(one.start).slice(0, 10));
    const last = ['2027-01-29', '2027-02-26', '2027-03-26', '2027-04-30', '2027-05-28'];
    expect(spans('FREQ=MONTHLY;BYDAY=-1FR')).toEqual(last);
    expect(spans('FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1')).toEqual(last);
    const event = await entry('event', { bk_day: '2027-01-29', bk_from: '10:00', bk_to: '11:00', bk_repeat: 'month', bk_by: 'last' });
    const days = await all<{ start_at: string }>('SELECT start_at FROM {bk_dates} WHERE post_id = ? ORDER BY start_at LIMIT 5', event.id);
    expect(days.map((one) => one.start_at.slice(0, 10))).toEqual(last.filter((day) => day >= soon(-1)).slice(0, 5));
  });
  it('says the hour of an event in the zone of that event', async () => {
    const post = await entry(
      'event',
      { bk_day: soon(9), bk_from: '18:00', bk_to: '19:00', bk_zone: 'America/New_York', bk_signup: true },
      'Webinar',
    );
    await make(post, { start: at(soon(9), '18:00', 'America/New_York') });
    await settle();
    expect(sent.map((one) => one.html!.includes('18:00') && one.html!.includes('America/New_York'))).toEqual([true, true]);
  });
});

describe('the price on the form', () => {
  it('is the one that is charged', async () => {
    const post = await entry('event', {
      bk_day: soon(9),
      bk_from: '18:00',
      bk_signup: true,
      bk_pay: 'full',
      bk_tickets: [
        { name: 'Ulgowy', price: '50' },
        { name: 'Normalny', price: '100' },
      ],
    });
    expect(await boxHtml(post)).not.toMatch(/Teraz płacisz: /);
    const said = async (query: Record<string, string>): Promise<any> => (await ask('price', { post: String(post.id), ...query })).json();
    expect((await said({ ticket: 'Normalny', people: '3' })).due).toBe(30000);
    expect((await said({ ticket: 'Ulgowy' })).due).toBe(5000);
    await send('book', { post: String(post.id), start: at(soon(9), '18:00'), ticket: 'Normalny', people: '3', payment: 'transfer' });
    expect(Number((await findOrder(1))!.total)).toBe(30000);
    expect((await ask('price', { post: '999' })).status).toBe(404);
    // One person at one time has one price, so the page may name it.
    const visit = await entry('service', { bk_price: '80', bk_pay: 'part', bk_deposit: 25 });
    expect(await boxHtml(visit)).toMatch(/Teraz płacisz: 20,00/);
  });
});

describe('a visit', () => {
  it('asks the questions of the service and tells the person who does it', async () => {
    const post = await entry('service', {
      bk_minutes: 60,
      bk_questions: [
        { label: 'Numer auta', type: 'text', required: true },
        { label: 'Rozmiar', type: 'select', options: 'S\nL' },
      ],
    });
    await person(post, 'Ann', { email: 'ann@example.com' });
    expect(await boxHtml(post)).toContain('Numer auta *');
    const start = at(soon(5), '10:00');
    const wrong = async (fields: Record<string, string>): Promise<string | null> =>
      (await send('book', { post: String(post.id), start, ...fields })).searchParams.get('problem');
    expect([await wrong({}), await wrong({ q0: 'WA 1', q1: 'XL' })]).toEqual(['answers', 'answers']);
    await send('book', { post: String(post.id), start, q0: 'WA <1>', q1: 'L' });
    await settle();
    const [one] = await bookingsWhere('id > 0');
    expect(one.data.answers).toEqual([
      { label: 'Numer auta', value: 'WA <1>' },
      { label: 'Rozmiar', value: 'L' },
    ]);
    expect(sent.map((message) => message.to)).toEqual(expect.arrayContaining(['ola@example.com', 'ann@example.com', 'office@example.com']));
    expect(sent.find((message) => message.to === 'ann@example.com')!.html).toContain('WA &lt;1&gt;');
    expect(await show('bookings', `?id=${one.id}`)).toContain('WA &lt;1&gt;');
    sent.length = 0;
    await setStatus(one, 'cancelled', 'shop');
    await settle();
    expect(sent.map((message) => message.to).sort()).toEqual(['ann@example.com', 'ola@example.com']);
  });
  it('gets an address of a meeting from the calendar of its person', async () => {
    const events = new Map<string, any>();
    const asked: string[] = [];
    let ready = false;
    vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
      const url = new URL(address);
      if (/token/.test(url.pathname)) return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
      if (url.pathname.endsWith('freeBusy')) return Response.json({ calendars: { primary: { busy: [] } } });
      const id = url.pathname.split('/').at(-1)!;
      asked.push(`${init.method ?? 'GET'} ${url.search}`);
      if (init.method === 'GET' && events.has(id))
        return Response.json({ ...events.get(id), ...(ready ? { hangoutLink: 'https://meet.google.com/abc' } : {}) });
      if (init.method === 'GET') return Response.json({ items: [] });
      const body = JSON.parse(String(init.body ?? '{}'));
      events.set(body.id ?? id, { ...events.get(body.id ?? id), ...body });
      return Response.json(body);
    });
    const post = await entry('service', { bk_minutes: 60, bk_meet: 'google' });
    const ann = await person(post, 'Ann');
    await finishJoin('google', 'c', new URL(joinUrl('google', ann)).searchParams.get('state')!);
    const one = await make(post, {});
    await settle();
    await sendNow((await findBooking(one.id))!);
    const [event] = events.values();
    expect(event.conferenceData.createRequest.conferenceSolutionKey.type).toBe('hangoutsMeet');
    expect(asked.some((line) => line.includes('conferenceDataVersion=1'))).toBe(true);
    expect((await findBooking(one.id))!.data.meet).toBeUndefined();
    ready = true;
    await syncCalendars();
    await settle();
    expect((await findBooking(one.id))!.data.meet).toBe('https://meet.google.com/abc');
    expect(sent.at(-1)!.html).toContain('https://meet.google.com/abc');
    const before = asked.length;
    await syncCalendars();
    expect(asked.slice(before).filter((line) => /PUT|POST/.test(line) && !line.startsWith('POST '))).toEqual([]);
  });
  it('sends one address to everybody when the service has its own', async () => {
    const post = await entry('service', { bk_minutes: 60, bk_meet: 'link', bk_online: 'https://meet.example.com/x' });
    expect((await make(post, {})).data.meet).toBe('https://meet.example.com/x');
  });
  it('sends text messages through the chosen company', async () => {
    const calls: [string, Record<string, string>, string][] = [];
    let answer: unknown = { success: true, queued: 1, unsent: 0 };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push([url, Object.fromEntries(init.body as URLSearchParams), new Headers(init.headers).get('authorization') ?? '']);
      return Response.json(answer);
    });
    await setOption('plugin_booking', { ...option<any>('plugin_booking', {}), sms: true, sms_by: 'serwersms', sms_token: encrypt('tok') });
    const wrong = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sendSms('500 600 700', 'Test');
    expect(calls[0]).toEqual([
      'https://api2.serwersms.pl/messages/send_sms.json',
      { phone: '+48500600700', text: 'Test', details: 'true' },
      'Bearer tok',
    ]);
    expect(wrong).not.toHaveBeenCalled();
    answer = { success: true, queued: 0, unsent: 1 };
    await sendSms('500 600 700', 'Test');
    expect(wrong).toHaveBeenCalledTimes(1);
  });
});

describe('blocks', () => {
  it('take hours out of the offer, for one person or for all', async () => {
    const post = await entry('service', { bk_minutes: 60 });
    const day = soon(5);
    const [ann] = [
      await person(post, 'Ann', { hours: readHours('pn-nd 9-12') }),
      await person(post, 'Bob', { hours: readHours('pn-nd 10-11') }),
    ];
    expect(await timesOf(post, day)).toEqual(expect.arrayContaining(['09:00', '10:00', '11:00']));
    const said = await act('grid', 'block', { source: String(ann), start: `${day}T09:00`, end: `${day}T12:00`, note: 'Szkolenie <b>' });
    expect([said, await timesOf(post, day)]).toEqual(['Zablokowane.', ['10:00']]);
    await expect(make(post, { source: ann })).rejects.toThrow();
    const all_ = await blockHours(0, Date.parse(at(day, '00:00')), Date.parse(at(addDays(day, 1), '00:00')), '');
    expect(await timesOf(post, day)).toEqual([]);
    await dropBlock(all_);
    expect(await timesOf(post, day)).toEqual(['10:00']);
    expect(await show('grid', `?day=${day}`)).toContain('Szkolenie &lt;b&gt;');
    await expect(act('grid', 'block', { source: '0', start: `${day}T12:00`, end: `${day}T09:00` })).rejects.toThrow('Koniec');
    await expect(act('grid', 'block', { source: '99', start: `${day}T09:00`, end: `${day}T10:00` })).rejects.toThrow('osoby');
  });
  it('keep nights of a room in step with other sites', async () => {
    const post = await entry('stay', { bk_night: '100', bk_units: 1 }, 'Domek');
    const mine = await make(post, { start: soon(10), until: soon(12) });
    await blockNights(post.id, 1, soon(20), soon(22), 'Remont');
    await expect(blockNights(post.id, 1, soon(11), soon(13), '')).rejects.toThrow('zajął');
    const outside = calendar('Obcy', [
      { uid: 'a@other', start: soon(30), end: soon(33), title: 'Zajęte', whole: true },
      { uid: `booking-9@localhost`, start: soon(40), end: soon(41), title: 'Nasza', whole: true },
    ]);
    expect(nightsIn(outside)).toEqual([soon(30), soon(31), soon(32)]);
    const id = await insert('x_booking_rooms', {
      post_id: post.id,
      unit: 1,
      secret: encrypt('https://other.example/a.ics'),
      note: '',
      read_at: null,
      created_at: now(),
    });
    const [room] = await rooms();
    expect([room.id, await takeNights(room, outside)]).toEqual([id, { taken: 3, clash: [] }]);
    await expect(make(post, { start: soon(31), until: soon(32) })).rejects.toThrow();
    // A guest of both sites on the same night cannot be solved by a program, so the owner is told.
    const double = calendar('Obcy', [{ uid: 'b@other', start: soon(11), end: soon(12), title: 'Zajęte', whole: true }]);
    expect(await takeNights(room, double)).toEqual({ taken: 1, clash: [soon(11)] });
    expect((await rooms())[0].note).toContain(soon(11));
    expect((await make(post, { start: soon(31), until: soon(32) })).status).toBe('confirmed');
    await expect(takeNights(room, '<html>')).rejects.toThrow('nie ma kalendarza');
    // Our own nights go out joined, without a word about the guest.
    const items = await roomItems(post.id, 1, 'Zajęte');
    expect(items.map((one) => [one.start, one.end])).toEqual([
      [soon(10), soon(12)],
      [soon(20), soon(22)],
      [soon(31), soon(32)],
    ]);
    const feed = await (await ask('calendar.ics', { room: roomMark(post.id, 1) })).text();
    expect([feed.includes('DTSTART;VALUE=DATE:'), feed.includes('Ola')]).toEqual([true, false]);
    expect((await ask('calendar.ics', { room: `${post.id}.1.forged` })).status).toBe(404);
    expect(await show('grid', `?view=nights&day=${soon(9)}`)).toContain(`?id=${mine.id}`);
    expect(await show('sources', '?tab=rooms')).toContain('calendar.ics?room=');
  });
});

describe('a cancelled date', () => {
  it('leaves the calendar and every person hears about it', async () => {
    const day = soon(9);
    const post = await entry(
      'event',
      { bk_day: day, bk_from: '18:00', bk_to: '19:00', bk_repeat: 'week', bk_signup: true, bk_total: 1, bk_queue: true },
      'Joga',
    );
    const start = at(day, '18:00');
    await make(post, { start });
    await make(post, { start, queue: true, email: 'ewa@example.com' });
    const later = await make(post, { start: at(addDays(day, 7), '18:00') });
    await settle();
    sent.length = 0;
    expect(await act('bookings', 'cancel-date', { event: String(post.id), start, word: 'Instruktor <chory>', refund: '1' })).toContain('2');
    await runJobs();
    await settle();
    expect((await bookingsWhere('id > 0 ORDER BY id')).map((one) => one.status)).toEqual(['cancelled', 'cancelled', 'confirmed']);
    // On a slow database a note to the office about the last booking may still be on its way.
    const told = sent.filter((one) => one.to !== 'office@example.com');
    expect(told.map((one) => one.to).sort()).toEqual(['ewa@example.com', 'ola@example.com']);
    expect(told.every((one) => one.html!.includes('Instruktor &lt;chory&gt;'))).toBe(true);
    expect((await meta(post.id)).bk_skip).toContain(day);
    expect(await get('SELECT id FROM {bk_dates} WHERE post_id = ? AND start_at = ?', post.id, start)).toBeUndefined();
    await expect(make(post, { start })).rejects.toThrow();
    expect((await findBooking(later.id))!.status).toBe('confirmed');
    expect((await findPost(post.id))!.status).toBe('publish');
  });
  it('closes a whole day of visits', async () => {
    const post = await entry('service', { bk_minutes: 60 });
    await make(post, {});
    await act('grid', 'cancel-day', { source: '0', day: soon(5), word: '', refund: '1', shut: '1' });
    await runJobs();
    expect([(await bookingsWhere('id > 0'))[0].status, await timesOf(post, soon(5))]).toEqual(['cancelled', []]);
  });
});

describe('passes and codes', () => {
  it('pay for visits as many times as they were bought', async () => {
    const post = await entry('service', { bk_minutes: 60, bk_price: '100', bk_pay: 'full' });
    const pass = await addCode({ kind: 'pass', name: 'Karnet', value: 0, total: 2, posts: [post.id] });
    const one = await make(post, { code: pass.code.toLowerCase() });
    expect([one.status, one.price, (await findCode(pass.code))!.used]).toEqual(['confirmed', 0, 1]);
    await setStatus(one, 'cancelled', 'customer');
    expect((await findCode(pass.code))!.used).toBe(0);
    // The last entry goes to one of two people who ask at the same moment.
    await make(post, { code: pass.code });
    const both = await Promise.allSettled(['11:00', '12:00'].map((clock) => make(post, { code: pass.code, start: at(soon(5), clock) })));
    expect([both.filter((row) => row.status === 'fulfilled').length, (await findCode(pass.code))!.used]).toEqual([1, 2]);
    const other = await entry('service', { bk_minutes: 60 }, 'Inna');
    await expect(codeFor(pass.code, other.id)).rejects.toThrow('czegoś innego');
    await expect(codeFor('NIE-MA', post.id)).rejects.toThrow('nie działa');
  });
  it('lower the price once for a form and tell the truth before it is sent', async () => {
    const post = await entry('service', { bk_minutes: 60, bk_price: '100', bk_pay: 'full', bk_repeats: 4 });
    await act('codes', 'add', { kind: 'percent', name: 'Wiosna', code: 'wiosna', value: '20', total: '1' });
    const said = await (await ask('price', { post: String(post.id), weeks: '2', code: 'Wiosna' })).json();
    expect(said.due).toBe(16000);
    expect((await (await ask('price', { post: String(post.id), code: 'zła' })).json()).text).toContain('nie działa');
    const { bookings, due } = await book({
      key: 'weeks',
      post,
      start: at(soon(5), '10:00'),
      people: 1,
      weeks: 2,
      code: 'WIOSNA',
      name: 'Ola',
      email: 'ola@example.com',
      phone: '',
      data: { note: '', language: 'pl' },
    });
    expect([due, bookings.map((one) => one.price), (await findCode('wiosna'))!.used]).toEqual([16000, [8000, 8000], 1]);
    expect(
      (await send('book', { post: String(post.id), start: at(soon(6), '10:00'), code: 'wiosna', payment: 'transfer' })).searchParams.get(
        'problem',
      ),
    ).toBe('code');
    await expect(act('codes', 'add', { kind: 'percent', name: '', code: 'x2x', value: '120', total: '1' })).rejects.toThrow('wysokość');
    expect(await show('codes')).toContain('WIOSNA');
  });
  it('come from the shop after the payment and stop with a refund', async () => {
    const product = await savePost({
      type: 'product',
      status: 'publish',
      title: 'Karnet 10',
      meta: { bk_pass: 10, bk_pass_days: 90, _price: '500' },
    });
    const { order } = await placeOrder({
      key: 'pass-order',
      email: 'ola@example.com',
      userId: null,
      visitor: '',
      lines: [],
      loose: [{ name: 'Karnet 10', sku: '', quantity: 1, total: 50000, rate: '23' }],
      shipping: null,
      payment: { id: 'transfer', name: 'Przelew', text: '', fee: 0 } as never,
      currency: 'PLN',
      data: { address: {}, language: 'pl', extra: [], consents: [] } as never,
    });
    await run('UPDATE {shop_lines} SET post_id = ? WHERE order_id = ?', product.id, order.id);
    await moveOrder(order, 'paid', null);
    await settle();
    const [code] = await all<{ code: string; total: number; active: number }>('SELECT * FROM {x_booking_codes}');
    expect(Number(code.total)).toBe(10);
    expect(sent.some((one) => one.to === 'ola@example.com' && one.html!.includes(code.code))).toBe(true);
    await moveOrder((await findOrder(order.id))!, 'packing', null);
    expect((await all('SELECT id FROM {x_booking_codes}')).length).toBe(1);
    await moveOrder((await findOrder(order.id))!, 'refunded', null);
    await expect(codeFor(code.code, 1)).rejects.toThrow('nie działa');
  });
});

describe('papers', () => {
  it('give a ticket as a file only to the one who has it', async () => {
    const post = await entry('event', { bk_day: soon(9), bk_from: '18:00', bk_signup: true, bk_place: 'Zażółć' }, 'Koncert '.repeat(30));
    const one = await make(post, { start: at(soon(9), '18:00') });
    const file = await ask('ticket.pdf', { booking: markOf(one.id) });
    const text = Buffer.from(await file.arrayBuffer()).toString('latin1');
    expect([file.headers.get('content-type'), text.slice(0, 5), text.match(/\/Type \/Page\b/g)!.length]).toEqual([
      'application/pdf',
      '%PDF-',
      1,
    ]);
    expect((await ask('ticket.pdf', { booking: `${one.id}.forged` })).status).toBe(404);
    await setStatus(one, 'cancelled', 'shop');
    expect((await ask('ticket.pdf', { booking: markOf(one.id) })).status).toBe(404);
  });
  it('count how full the days are and give the list to a spreadsheet', async () => {
    const post = await entry('service', { bk_minutes: 60, bk_price: '100' });
    await person(post, 'Ann', { hours: readHours('pn-nd 8-12') });
    await make(post, { name: '=1+1' });
    const day = soon(5);
    expect(await occupancy(day, day)).toEqual([{ name: 'Ann', kind: 'person', taken: 1, all: 4, bookings: 1 }]);
    const csv = await bookingsCsv(new URLSearchParams({ from: day, to: day }));
    expect([csv.trim().split('\n').length, csv.includes('"=1+1"') && !csv.includes("'=1+1")]).toEqual([2, false]);
    expect((await ask('export.csv', {})).status).toBe(404);
    expect((await ask('export.csv', { from: day, to: day }, admin)).status).toBe(200);
    expect(await show('shares', `?from=${day}&to=${day}`)).toContain('25%');
  });
  it('puts things at the same hour side by side', () => {
    expect(
      lanes([
        { start: 0, end: 2 },
        { start: 1, end: 3 },
        { start: 3, end: 4 },
      ]).map(({ lane, of }) => [lane, of]),
    ).toEqual([
      [0, 2],
      [1, 2],
      [0, 1],
    ]);
  });
  it('shows empty screens on a new site', async () => {
    for (const view of ['', '?view=week', '?view=nights']) expect(await show('grid', view)).toContain('bg-nav');
    expect(await show('codes')).toContain('Nie ma jeszcze');
    expect(await show('sources', '?tab=rooms')).toContain('Nie ma jeszcze');
  });
});
