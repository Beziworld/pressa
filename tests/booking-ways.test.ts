import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readCode, shares } from '../plugins/booking/admin.ts';
import { busyIn, calendar } from '../plugins/booking/ics.ts';
import {
  about,
  book,
  bookingsWhere,
  eventOf,
  findBooking,
  freeTimes,
  freeUntil,
  markOf,
  openHours,
  setStatus,
  type Booking,
} from '../plugins/booking/model.ts';
import { calendars, feedMark, finishJoin, joinUrl, syncCalendars } from '../plugins/booking/outside.ts';
import { remind } from '../plugins/booking/tell.ts';
import { addDays, iso, local, moment, readHours } from '../plugins/booking/time.ts';
import { findOrder, moveOrder } from '../plugins/shop/orders.ts';
import { all, count, get, insert, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost, type Post } from '../src/core/posts.ts';
import { sign } from '../src/core/render.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  for (const name of ['shop', 'booking']) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('timezone', 'Europe/Warsaw');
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
  await togglePlugin('booking', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const soon = (days: number): string => addDays(local(Date.now(), 'Europe/Warsaw').slice(0, 10), days);
const at = (day: string, clock: string): string => iso(moment(`${day}T${clock}`, 'Europe/Warsaw'));
const entry = (type: string, fields: Record<string, unknown>): Promise<Post> =>
  savePost({ type, status: 'publish', title: 'Masaż', meta: fields });
let keys = 0;
async function send(route: string, fields: Record<string, string>): Promise<URL> {
  const stamp = String(Date.now() - 60_000);
  const body = new FormData();
  for (const [name, value] of Object.entries({
    stamp,
    check: sign(`booking:${stamp}`),
    key: `key-of-the-form-number-${++keys}`,
    name: 'Ola',
    email: 'Ola@Example.com',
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

it('takes a booking from the form of a page and says plainly what is wrong', async () => {
  const post = await entry('service', { bk_minutes: 60 });
  const start = at(soon(5), '10:00');
  const page = await send('book', { post: String(post.id), start });
  // Letters go out after the answer, and a busy machine needs longer for them.
  await vi.waitFor(() => expect(sent).toHaveLength(2), 10_000);
  const [one] = await bookingsWhere('id > 0');
  expect([page.searchParams.get('booking'), one.status, one.email]).toEqual([markOf(one.id), 'confirmed', 'ola@example.com']);
  expect(sent.map((message) => [message.to, message.subject])).toEqual([
    ['ola@example.com', 'Rezerwacja potwierdzona: Masaż'],
    ['office@example.com', 'Nowa rezerwacja: Masaż'],
  ]);
  const problem = async (fields: Record<string, string>): Promise<string | null> =>
    (await send('book', { post: String(post.id), start, ...fields })).searchParams.get('problem');
  expect([
    await problem({}),
    await problem({ email: 'x' }),
    await problem({ start: at(soon(5), '03:00') }),
    await problem({ start: at(soon(90), '10:00') }),
    await problem({ check: 'forged' }),
  ]).toEqual(['taken', 'data', 'taken', 'taken', 'slow']);
  const mark = markOf(one.id);
  expect((await send('change', { booking: mark, do: 'move', start: at(soon(6), '12:00') })).searchParams.get('said')).toBe('ok');
  expect(local((await findBooking(one.id))!.start_at, 'Europe/Warsaw')).toBe(`${soon(6)}T12:00`);
  expect((await send('change', { booking: `${one.id}.forged`, do: 'cancel' })).pathname).toBe('/');
  await send('change', { booking: mark, do: 'cancel' });
  expect((await findBooking(one.id))!.status).toBe('cancelled');
});
it('asks for a deposit, keeps the time for the order and gives the money back in time', async () => {
  await togglePlugin('shop', true);
  const post = await entry('service', { bk_minutes: 60, bk_price: '200', bk_pay: 'part', bk_deposit: 25, bk_free: 48 });
  expect((await send('book', { post: String(post.id), start: at(soon(5), '09:00') })).searchParams.get('problem')).toBe('pay');
  const page = await send('book', { post: String(post.id), start: at(soon(5), '09:00'), payment: 'transfer' });
  const [, one] = await bookingsWhere('id > 0 ORDER BY id');
  const order = (await findOrder(one.order_id!))!;
  expect([page.searchParams.has('order'), one.status, one.expires_at, order.total, order.status]).toEqual([
    true,
    'held',
    null,
    5000,
    'new',
  ]);
  expect((await all('SELECT name, rate FROM {shop_lines}'))[0]).toEqual({ name: `Zaliczka: Masaż, ${soon(5)} 09:00`, rate: '23' });
  await moveOrder(order, 'paid', null);
  expect((await findBooking(one.id))!.status).toBe('confirmed');
  await send('change', { booking: markOf(one.id), do: 'cancel' });
  await vi.waitFor(() => expect(sent.some((message) => /Zwracamy 50,00/.test(message.html.replace(/&nbsp;|\s/g, ' ')))).toBe(true), 10_000);
  expect([
    (await findBooking(one.id))!.data.refund?.replace(/\s/g, ' '),
    sent.some((message) => /Zwracamy 50,00/.test(message.html.replace(/&nbsp;|\s/g, ' '))),
  ]).toEqual(['50,00 zł', true]);
  expect((await all("SELECT text FROM {shop_events} WHERE kind = 'note'"))[0].text).toContain('zwróć klientowi');
  // Unpaid ones go together with their order.
  await send('book', { post: String(post.id), start: at(soon(5), '11:00'), payment: 'transfer' });
  const last = (await bookingsWhere('id > 0 ORDER BY id')).at(-1)!;
  await moveOrder((await findOrder(last.order_id!))!, 'cancelled', null);
  expect((await findBooking(last.id))!.status).toBe('cancelled');
  // Too late for the money.
  await send('book', { post: String(post.id), start: at(soon(1), '15:00'), payment: 'transfer' });
  const late = (await bookingsWhere('id > 0 ORDER BY id')).at(-1)!;
  await moveOrder((await findOrder(late.order_id!))!, 'paid', null);
  expect(freeUntil(late) < Date.now()).toBe(true);
  await send('change', { booking: markOf(late.id), do: 'cancel' });
  expect([(await findBooking(late.id))!.status, (await findBooking(late.id))!.data.refund]).toEqual(['cancelled', undefined]);
});
it('offers a freed place to the first who waits', async () => {
  const post = await entry('event', { bk_day: soon(9), bk_from: '18:00', bk_signup: true, bk_total: 1, bk_queue: true });
  const start = at(soon(9), '18:00');
  await send('book', { post: String(post.id), start, people: '1' });
  await send('book', { post: String(post.id), start, people: '1', queue: '1', email: 'ewa@example.com' });
  const [first, second] = await bookingsWhere('id > 0 ORDER BY id');
  await send('change', { booking: markOf(first.id), do: 'cancel' });
  await vi.waitFor(() => expect(sent.map((message) => message.subject)).toContain('Zwolniło się miejsce: Masaż'), 10_000);
  expect([(await findBooking(second.id))!.status, sent.map((message) => message.subject).includes('Zwolniło się miejsce: Masaż')]).toEqual([
    'held',
    true,
  ]);
  await send('change', { booking: markOf(second.id), do: 'accept' });
  expect((await findBooking(second.id))!.status).toBe('confirmed');
});
it('gives calendars that phones read, and keeps clients out of public ones', async () => {
  const post = await entry('event', {
    bk_day: soon(9),
    bk_from: '18:00',
    bk_to: '20:00',
    bk_repeat: 'week',
    bk_count: 3,
    bk_place: 'Sala; duża',
    bk_online: 'https://secret.example.com',
  });
  const read = async (query: string): Promise<{ status: number; text: string }> => {
    const url = new URL(`http://localhost:4321/pressa/booking/calendar.ics${query}`);
    const response = await pluginRoute('booking/calendar.ics')!({ request: new Request(url), url, user: null, address: '', sure: false });
    return { status: response.status, text: await response.text() };
  };
  const open = (await read(`?event=${post.id}`)).text;
  expect([open.match(/BEGIN:VEVENT/g)?.length, open.includes('LOCATION:Sala\\; duża'), open.includes('secret.example')]).toEqual([
    3,
    true,
    false,
  ]);
  const source = await insert('bk_sources', { kind: 'person', name: 'Ann', active: 1, data: '{}', created_at: iso(Date.now()) });
  expect([(await read(`?feed=${feedMark(source)}`)).status, (await read(`?feed=${source}.x`)).status]).toEqual([200, 404]);
  const long = calendar('x', [{ uid: 'u', start: iso(0), end: iso(1), title: 'ż'.repeat(200) }]);
  expect(long.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  expect(long.replace(/\r\n /g, '')).toContain(`SUMMARY:${'ż'.repeat(200)}`);
});
it('understands calendars of other programs', () => {
  const [from, to] = [Date.parse('2027-03-01T00:00Z'), Date.parse('2027-04-15T00:00Z')];
  const read = (...lines: string[]): string[] =>
    busyIn(['BEGIN:VCALENDAR', ...lines, 'END:VCALENDAR'].join('\r\n'), 'Europe/Warsaw', from, to).map(
      (one) => `${iso(one.start).slice(0, 16)}/${iso(one.end).slice(11, 16)}`,
    );
  const event = (...lines: string[]): string[] => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'];
  // Repeated over the change of clocks, with one date left out and one moved.
  expect(
    read(
      ...event(
        'UID:a',
        'DTSTART;TZID=Europe/Warsaw:20270315T100000',
        'DTEND;TZID=Europe/Warsaw:20270315T110000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=5',
        'EXDATE;TZID=Europe/Warsaw:20270322T100000',
        'BEGIN:VALARM',
        'DTSTART:20270101T000000Z',
        'END:VALARM',
      ),
      ...event('UID:a', 'RECURRENCE-ID;TZID=Europe/Warsaw:20270329T100000', 'DTSTART;TZID=Europe/Warsaw:20270330T120000', 'DURATION:PT30M'),
    ),
  ).toEqual(['2027-03-15T09:00/10:00', '2027-03-30T10:00/10:30', '2027-04-05T08:00/09:00', '2027-04-12T08:00/09:00']);
  expect(
    read(
      ...event('UID:b', 'DTSTART;VALUE=DATE:20270310', 'DTEND;VALUE=DATE:20270311'),
      ...event('UID:c', 'DTSTART:20270311T080000Z', 'DTEND:20270311T090000Z', 'TRANSP:TRANSPARENT'),
      ...event('UID:d', 'DTSTART:20270311T080000Z', 'DTEND:20270311T090000Z', 'STATUS:CANCELLED'),
      ...event(
        'UID:e',
        'DTSTART;TZID="Central European Standard Time":20270312T080000',
        'DTEND;TZID="Central European Standard Time":20270312T0',
        ' 90000',
      ),
    ),
  ).toEqual(['2027-03-09T23:00/23:00', '2027-03-12T07:00/08:00']);
});
it('keeps Google and Outlook in step in both directions, without doubles', async () => {
  const post = await entry('service', { bk_minutes: 60 });
  const [ann, bob] = [
    await insert('bk_sources', {
      kind: 'person',
      name: 'Ann',
      active: 1,
      data: JSON.stringify({ services: [post.id], hours: readHours('pn-nd 9-13') }),
      created_at: iso(Date.now()),
    }),
    await insert('bk_sources', {
      kind: 'person',
      name: 'Bob',
      active: 1,
      data: JSON.stringify({ services: [post.id], hours: readHours('pn-nd 9-13') }),
      created_at: iso(Date.now()),
    }),
  ];
  const day = soon(5);
  const google = new Map<string, any>();
  const outlook = new Map<string, any>();
  let lost = true;
  let outlookBusy = [
    { id: 'z', start: { dateTime: at(day, '09:00').slice(0, 19) }, end: { dateTime: at(day, '10:00').slice(0, 19) }, showAs: 'busy' },
    { id: 'y', start: { dateTime: at(day, '12:00').slice(0, 19) }, end: { dateTime: at(day, '13:00').slice(0, 19) }, showAs: 'free' },
  ];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (/token/.test(url.pathname)) return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
    const id = decodeURIComponent(url.pathname.split('/').at(-1)!);
    if (url.hostname === 'www.googleapis.com') {
      if (init.method === 'GET')
        return Response.json({
          items: [...google.values(), { id: 'own', start: { dateTime: at(day, '11:00') }, end: { dateTime: at(day, '12:00') } }],
        });
      if (init.method === 'POST') {
        if (google.has(body.id)) return Response.json({ error: { message: 'exists' } }, { status: 409 });
        google.set(body.id, body);
        if (lost) {
          lost = false;
          throw new TypeError('broken');
        }
        return Response.json(body);
      }
      if (init.method === 'DELETE') {
        google.delete(id);
        return new Response(null, { status: 204 });
      }
      google.set(id, { ...body, id });
      return Response.json(body);
    }
    if (init.method === 'GET')
      return Response.json({ value: [...outlookBusy, ...[...outlook.values()].map((one) => ({ ...one, showAs: 'busy' }))] });
    if (init.method === 'POST') {
      const made = { ...body, id: `o${outlook.size + 1}` };
      outlook.set(made.id, made);
      return Response.json(made);
    }
    if (init.method === 'DELETE') {
      outlook.delete(id);
      return new Response(null, { status: 204 });
    }
    outlook.set(id, { ...outlook.get(id), ...body });
    return Response.json({});
  });
  const state = (kind: 'google' | 'outlook', source: number): string => new URL(joinUrl(kind, source)).searchParams.get('state')!;
  await expect(finishJoin('google', 'c', `${ann}.${Date.now() + 1e5}.forged`)).rejects.toThrow('nie działa');
  await finishJoin('google', 'c', state('google', ann));
  await finishJoin('outlook', 'c', state('outlook', bob));
  expect(JSON.stringify(await calendars())).not.toContain('"r"');
  const make = async (source: number, clock: string): Promise<Booking> =>
    (
      await book({
        key: `sync-${++keys}`,
        post,
        start: at(day, clock),
        source,
        people: 1,
        name: 'Ola',
        email: 'ola@example.com',
        phone: '1',
        data: { note: '', language: 'pl' },
        by: 'shop',
      })
    ).bookings[0];
  const [one, two] = [await make(ann, '10:00'), await make(bob, '10:00')];
  await syncCalendars();
  expect((await calendars())[0].note).toContain('nie odpowiada');
  await syncCalendars();
  await syncCalendars();
  expect([google.size, outlook.size, [...google.values()][0].summary]).toEqual([1, 1, 'Masaż: Ola']);
  const times = async (source: number): Promise<string[]> => {
    const { fields } = await about(post);
    return (await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, day, day, { source, by: 'shop' })).map((slot) =>
      local(slot.start, 'Europe/Warsaw').slice(11),
    );
  };
  expect([await times(ann), await times(bob)]).toEqual([
    ['09:00', '12:00'],
    ['11:00', '12:00'],
  ]);
  // What becomes free there becomes free here, and what is cancelled here disappears there.
  outlookBusy = [];
  await setStatus(one, 'cancelled');
  await run('UPDATE {bk_bookings} SET name = ? WHERE id = ?', 'Ewa', two.id);
  await syncCalendars();
  expect([google.size, [...outlook.values()][0].subject, await times(ann), await times(bob)]).toEqual([
    0,
    'Masaż: Ewa',
    ['09:00', '10:00', '12:00'],
    ['09:00', '11:00', '12:00'],
  ]);
});
it('reminds once by email and text message', async () => {
  await setOption('plugin_booking', { ...option<any>('plugin_booking', {}), remind: 24, sms: true, sms_token: encrypt('tok') });
  const texts: Record<string, string>[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    texts.push(Object.fromEntries(init.body as URLSearchParams));
    return Response.json({ count: 1 });
  });
  const post = await entry('service', { bk_minutes: 60 });
  await book({
    key: 'remind',
    post,
    start: at(soon(3), '10:00'),
    people: 1,
    name: 'Ola',
    email: 'ola@example.com',
    phone: '500 600 700',
    data: { note: '', language: 'pl' },
  });
  expect(await remind()).toBe(0);
  await run('UPDATE {bk_bookings} SET start_at = ?, created_at = ?', iso(Date.now() + 10 * 36e5), iso(Date.now() - 9 * 864e5));
  expect((await Promise.all([remind(), remind()])).reduce((sum, value) => sum + value, 0)).toBe(1);
  expect([texts.length, texts[0].to, texts[0].message.startsWith('Przypominamy: Masaż')]).toEqual([1, '48500600700', true]);
});
it('counts what belongs to each person', async () => {
  const post = await entry('service', { bk_minutes: 60, bk_price: '100' });
  await insert('bk_sources', {
    kind: 'person',
    name: 'Ann',
    active: 1,
    data: JSON.stringify({ services: [post.id], hours: readHours('pn-nd 9-13'), share: 40 }),
    created_at: iso(Date.now()),
  });
  const day = soon(-3);
  for (const clock of ['09:00', '10:00', '11:00'])
    await book({
      key: `share${clock}`,
      post,
      start: at(day, clock),
      people: 1,
      name: 'O',
      email: '',
      phone: '',
      data: { note: '', language: 'pl' },
      by: 'shop',
    });
  await run('UPDATE {bk_bookings} SET came = -1 WHERE id = (SELECT id FROM (SELECT MIN(id) AS id FROM {bk_bookings}) x)');
  expect((await shares(day, day)).map(({ visits, missed, value, share }) => [visits, missed, value, share])).toEqual([[2, 1, 20000, 8000]]);
  expect(readCode(`https://x.pl/admin/x/booking/door?code=${encodeURIComponent('5.ab+c')}`)).toBe('5.ab+c');
  expect([eventOf({}), await count('SELECT COUNT(*) FROM {bk_dates}'), !!(await get('SELECT 1 AS found FROM {bk_holds}'))]).toEqual([
    null,
    0,
    true,
  ]);
});
