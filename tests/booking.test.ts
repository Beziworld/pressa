import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  about,
  book,
  bookingsWhere,
  checkIn,
  eventOf,
  expireBookings,
  findBooking,
  freeTimes,
  moveVisit,
  offerPlaces,
  openHours,
  placesLeft,
  setStatus,
  type Wish,
} from '../plugins/booking/model.ts';
import { daysOf, hoursText, iso, local, moment, readDays, readHours, spansOf, type Rule } from '../plugins/booking/time.ts';
import { all, count, insert, run } from '../src/core/db.ts';
import { setOption } from '../src/core/options.ts';
import { stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost, type Post } from '../src/core/posts.ts';
import { freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  for (const name of ['shop', 'booking']) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('timezone', 'Europe/Warsaw');
  await setOption('plugin_booking', { hours: 'pn-nd 8:00-16:00' });
  await togglePlugin('booking', true);
});
afterEach(async () => {
  await setOption('active_plugins', []);
  syncPlugins();
});
const DAY = '2027-03-02';
const entry = (type: string, fields: Record<string, unknown>): Promise<Post> =>
  savePost({ type, status: 'publish', title: `X ${Math.random()}`, meta: fields });
const source = (kind: string, services: number[], more = {}): Promise<number> =>
  insert('bk_sources', { kind, name: kind, active: 1, data: JSON.stringify({ services, ...more }), created_at: iso(Date.now()) });
/** Offers go out by themselves a moment after a place is given back. */
const settled = async (): Promise<void> => {
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  await offerPlaces();
};
let keys = 0;
const wish = (post: Post, start: string, more: Partial<Wish> = {}): Wish => ({
  key: `k${++keys}`,
  post,
  start: /T.*Z$|^\d{4}-\d\d-\d\d$/.test(start) ? start : iso(moment(start, 'Europe/Warsaw')),
  people: 1,
  name: 'Ola',
  email: 'ola@example.com',
  phone: '',
  data: { note: '', language: 'pl' },
  by: 'shop',
  ...more,
});
const times = async (post: Post, more = {}): Promise<string[]> => {
  const { fields } = await about(post);
  return (await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, DAY, DAY, { by: 'shop', ...more })).map((one) =>
    local(one.start, 'Europe/Warsaw').slice(11),
  );
};
const rule = (more: Partial<Rule>): Rule => ({
  start: '2026-01-31T10:00',
  end: '2026-01-31T12:00',
  zone: 'Europe/Warsaw',
  repeat: '',
  every: 1,
  days: [],
  by: 'date',
  until: '',
  count: 0,
  skip: [],
  extra: [],
  ...more,
});

it('keeps the hour on local clocks when they change, in every zone', () => {
  expect(
    spansOf(rule({ start: '2026-03-28T10:00', end: '2026-03-28T12:00', repeat: 'day', count: 2 }), '2027-01-01').map((one) =>
      iso(one.start),
    ),
  ).toEqual(['2026-03-28T09:00:00.000Z', '2026-03-29T08:00:00.000Z']);
  expect([
    iso(moment('2026-03-29T02:30', 'Europe/Warsaw')),
    iso(moment('2026-10-25T02:30', 'Europe/Warsaw')),
    iso(moment('2026-07-01T09:00', 'America/New_York')),
    iso(moment('2026-07-01T09:00', 'Pacific/Auckland')),
  ]).toEqual(['2026-03-29T01:30:00.000Z', '2026-10-25T00:30:00.000Z', '2026-07-01T13:00:00.000Z', '2026-06-30T21:00:00.000Z']);
  // A party that ends after midnight.
  expect(
    spansOf(rule({ start: '2026-01-31T22:00', end: '2026-02-01T03:00' }), '2027-01-01').map((one) => (one.end - one.start) / 36e5),
  ).toEqual([5]);
});
it('repeats by days, weeks, months and years, with days left out and added', () => {
  expect(daysOf(rule({ repeat: 'month', count: 3 }), '2027-01-01')).toEqual(['2026-01-31', '2026-03-31', '2026-05-31']);
  expect(daysOf(rule({ start: '2026-01-13T10:00', repeat: 'month', by: 'weekday', count: 3 }), '2027-01-01')).toEqual([
    '2026-01-13',
    '2026-02-10',
    '2026-03-10',
  ]);
  expect(daysOf(rule({ start: '2026-01-07T10:00', repeat: 'week', every: 2, days: [1, 3], count: 4 }), '2027-01-01')).toEqual([
    '2026-01-07',
    '2026-01-19',
    '2026-01-21',
    '2026-02-02',
  ]);
  expect(daysOf(rule({ start: '2024-02-29T10:00', repeat: 'year' }), '2029-01-01')).toEqual(['2024-02-29', '2028-02-29']);
  expect(daysOf(rule({ repeat: 'day', until: '2026-02-03', skip: ['2026-02-01'], extra: ['2026-02-10'] }), '2027-01-01')).toEqual([
    '2026-01-31',
    '2026-02-02',
    '2026-02-03',
    '2026-02-10',
  ]);
});
it('reads hours and days off as people write them', () => {
  expect(hoursText(readHours('pn-wt 9-13, 14:30-17\nSob: 10:00-12:00'))).toBe('pn-wt 9:00-13:00, 14:30-17:00\nso 10:00-12:00');
  const week = readHours('pn-pt 9-17\nso-nd 10-12');
  for (const [text, first] of [
    ['mon-fri 9-17\nSat-Sun 10-12', 'en'],
    ['Mo-Fr 9-17\nSa-So 10-12', 'de'],
    ['Montag-Freitag 9-17\nSa-So 10-12', 'pl'],
    ['pn-pt 9-17\nso-nd 10-12', 'de'],
  ])
    expect(readHours(text, first), text).toEqual(week);
  expect(readHours('so 10-12', 'pl')).toEqual({ 6: [[600, 720]] });
  expect(readHours('so 10-12', 'de')).toEqual({ 7: [[600, 720]] });
  expect([hoursText(week, 'en'), hoursText(week, 'de')]).toEqual([
    'mon-fri 9:00-17:00\nsat-sun 10:00-12:00',
    'mo-fr 9:00-17:00\nsa-so 10:00-12:00',
  ]);
  for (const wrong of ['xx 9-10', 'pn 10-9', 'pn', 'pt-pn 9-10', 'pn 9-25']) expect(() => readHours(wrong)).toThrow('Godziny');
  expect(readDays('2027-05-01\n2027-05-30 do 2027-06-01')).toEqual(['2027-05-01', '2027-05-30', '2027-05-31', '2027-06-01']);
  expect(() => readDays('jutro')).toThrow('Dni');
});
it('makes exactly one booking out of a hundred attempts at one time', async () => {
  const post = await entry('service', { bk_minutes: 60 });
  await source('person', [post.id], { hours: readHours('pn-nd 9-12') });
  const results = await Promise.allSettled(
    Array.from({ length: 100 }, (_, index) => book(wish(post, `${DAY}T10:00`, { email: `p${index}@example.com` }))),
  );
  expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(1);
  expect(new Set(results.flatMap((one) => (one.status === 'rejected' ? [one.reason.message] : [])))).toEqual(
    new Set(['Ten termin właśnie ktoś zajął. Wybierz inny.']),
  );
  expect([await count('SELECT COUNT(*) FROM {bk_bookings}'), await times(post)]).toEqual([1, ['09:00', '11:00']]);
});
it('gives the same booking when a form comes twice at once', async () => {
  const post = await entry('service', { bk_minutes: 30 });
  const one = wish(post, `${DAY}T10:00`);
  const made = await Promise.all([book(one), book(one), book(one)]);
  expect([new Set(made.map(({ bookings }) => bookings[0].id)).size, made.filter(({ fresh }) => fresh).length]).toEqual([1, 1]);
});
it('needs a person, a room and every kind of equipment, and shares work', async () => {
  const [cut, colour] = [await entry('service', { bk_minutes: 60, bk_after: 15, bk_step: 30 }), await entry('service', { bk_minutes: 60 })];
  const [ann, bob] = [
    await source('person', [cut.id], { hours: readHours('pn-nd 9-13') }),
    await source('person', [cut.id, colour.id], { hours: readHours('pn-nd 9-13') }),
  ];
  await source('room', [cut.id, colour.id]);
  await source('thing', [colour.id], { amount: 2 });
  const {
    bookings: [first],
  } = await book(wish(cut, `${DAY}T10:00`));
  // One room for both, so nobody else fits in, and cleaning takes a quarter more.
  expect([await times(cut), await times(colour)]).toEqual([
    ['11:30', '11:30', '12:00', '12:00'],
    ['09:00', '12:00'],
  ]);
  await source('room', [cut.id]);
  const {
    bookings: [second],
  } = await book(wish(cut, `${DAY}T10:00`));
  expect(new Set([first.source_id, second.source_id])).toEqual(new Set([ann, bob]));
  await expect(book(wish(cut, `${DAY}T10:00`))).rejects.toThrow('zajął');
  await run(
    'UPDATE {bk_sources} SET data = ? WHERE id = ?',
    JSON.stringify({ services: [cut.id], hours: readHours('pn-nd 9-13'), off: [DAY] }),
    ann,
  );
  expect(await times(cut, { source: ann })).toEqual([]);
});
it('lets a group come together up to its size and keeps the room until the last one gives up', async () => {
  const post = await entry('service', { bk_minutes: 60, bk_seats: 5 });
  await source('person', [post.id], { hours: readHours('pn-nd 10-11') });
  const results = await Promise.allSettled(Array.from({ length: 12 }, () => book(wish(post, `${DAY}T10:00`))));
  const made = results.flatMap((one) => (one.status === 'fulfilled' ? one.value.bookings : []));
  expect([made.length, await count('SELECT COUNT(*) FROM {bk_holds}'), await times(post)]).toEqual([5, 12, []]);
  for (const [index, one] of made.entries()) {
    expect(await count('SELECT COUNT(*) FROM {bk_holds}')).toBe(12);
    expect(await setStatus(one, 'cancelled')).toBe(true);
    expect(await setStatus((await findBooking(one.id))!, 'cancelled')).toBe(false);
    if (index < 4) expect(await times(post)).toEqual(['10:00']);
  }
  expect([await count('SELECT COUNT(*) FROM {bk_holds}'), await times(post)]).toEqual([0, ['10:00']]);
});
it('repeats a visit for weeks or not at all, also over the change of clocks', async () => {
  const post = await entry('service', { bk_minutes: 60, bk_repeats: 4 });
  const { bookings } = await book(wish(post, '2027-03-16T10:00', { weeks: 4 }));
  expect(bookings.map((one) => local(one.start_at, 'Europe/Warsaw'))).toEqual([
    '2027-03-16T10:00',
    '2027-03-23T10:00',
    '2027-03-30T10:00',
    '2027-04-06T10:00',
  ]);
  await expect(book(wish(post, '2027-04-06T10:00', { weeks: 2 }))).rejects.toThrow('2027-04-06');
  expect(await count('SELECT COUNT(*) FROM {bk_bookings}')).toBe(4);
});
it('moves a visit and leaves everything as it was when the new time is taken', async () => {
  const post = await entry('service', { bk_minutes: 60, bk_free: 24, bk_ahead: 300 });
  const {
    bookings: [one],
  } = await book(wish(post, `${DAY}T10:00`));
  await book(wish(post, `${DAY}T12:00`));
  await expect(moveVisit(one, iso(moment(`${DAY}T12:00`, 'Europe/Warsaw')))).rejects.toThrow('zajął');
  expect(await times(post)).not.toContain('10:00');
  // Half of the new time was its own, which is no obstacle.
  await savePost({ meta: { ...(await about(post)).fields, bk_step: 30 } }, post.id);
  const moved = await moveVisit(one, iso(moment(`${DAY}T09:30`, 'Europe/Warsaw')));
  expect([local(moved.start_at, 'Europe/Warsaw'), (await times(post)).includes('10:30'), (await times(post)).includes('10:00')]).toEqual([
    `${DAY}T09:30`,
    true,
    false,
  ]);
  await run('UPDATE {bk_bookings} SET start_at = ? WHERE id = ?', iso(Date.now() + 36e5), one.id);
  await expect(moveVisit((await findBooking(one.id))!, iso(moment(`${DAY}T10:00`, 'Europe/Warsaw')))).rejects.toThrow('za późno');
});
it('never sells more places than there are, for the whole and for each ticket', async () => {
  const post = await entry('event', {
    bk_day: DAY,
    bk_from: '18:00',
    bk_to: '20:00',
    bk_signup: true,
    bk_total: 10,
    bk_queue: true,
    bk_tickets: [
      { name: 'Zwykły', price: '20', seats: 8 },
      { name: 'VIP', price: '100', seats: 4 },
    ],
  });
  const start = `${DAY}T18:00`;
  const results = await Promise.allSettled([
    ...Array.from({ length: 20 }, () => book(wish(post, start, { ticket: 'Zwykły' }))),
    ...Array.from({ length: 10 }, () => book(wish(post, start, { ticket: 'VIP' }))),
  ]);
  const made = results.flatMap((one) => (one.status === 'fulfilled' ? one.value.bookings : []));
  expect([
    made.length,
    made.filter((one) => one.ticket === 'VIP').length <= 4,
    made.filter((one) => one.ticket === 'Zwykły').length <= 8,
  ]).toEqual([10, true, true]);
  const about_ = eventOf((await about(post)).fields)!;
  expect((await placesLeft(post.id, about_, made[0].start_at)).all).toBe(0);
  const waiting = (await book(wish(post, start, { ticket: 'Zwykły', people: 2, queue: true }))).bookings[0];
  const later = (await book(wish(post, start, { ticket: 'Zwykły', queue: true }))).bookings[0];
  expect([waiting.status, await offerPlaces()]).toEqual(['queued', 0]);
  const normal = made.filter((one) => one.ticket === 'Zwykły');
  await setStatus(normal[0], 'cancelled');
  // Two people wait for two places, and nobody jumps the line in the meantime.
  expect([await offerPlaces(), (await findBooking(later.id))!.status]).toEqual([0, 'queued']);
  await setStatus(normal[1], 'cancelled');
  await settled();
  expect([(await findBooking(waiting.id))!.status, (await findBooking(later.id))!.status]).toEqual(['held', 'queued']);
  await run("UPDATE {bk_bookings} SET expires_at = '2020-01-01' WHERE id = ?", waiting.id);
  expect(await expireBookings()).toBe(1);
  await settled();
  expect((await findBooking(later.id))!.status).toBe('held');
});
it('keeps bookings when the rhythm of an event changes', async () => {
  const post = await entry('event', { bk_day: DAY, bk_from: '18:00', bk_to: '20:00', bk_signup: true, bk_repeat: 'week', bk_count: 3 });
  const dates = async (): Promise<string[]> =>
    (await all('SELECT id, start_at FROM {bk_dates} ORDER BY start_at')).map((row) => `${row.id} ${row.start_at.slice(0, 10)}`);
  const before = await dates();
  expect(before.map((one) => one.slice(-10))).toEqual([DAY, '2027-03-09', '2027-03-16']);
  const {
    bookings: [one],
  } = await book(wish(post, '2027-03-09T18:00'));
  await savePost({ title: 'Nowy tytuł' }, post.id);
  expect(await dates()).toEqual(before);
  await savePost({ meta: { ...(await about(post)).fields, bk_skip: '2027-03-09' } }, post.id);
  expect([(await dates()).length, (await findBooking(one.id))!.status, (await bookingsWhere('post_id = ?', post.id)).length]).toEqual([
    2,
    'confirmed',
    1,
  ]);
  await expect(book(wish(post, '2027-03-09T18:00'))).rejects.toThrow('nie ma takiego terminu');
});
it('fills rooms night by night with prices of the season', async () => {
  const post = await entry('stay', {
    bk_units: 2,
    bk_guests: 2,
    bk_night: '100',
    bk_least: 2,
    bk_seasons: [{ from: '2027-07-01', to: '2027-08-31', price: '200', least: 3 }],
  });
  const stay = (from: string, until: string, more = {}): Promise<unknown> => book(wish(post, from, { until, by: 'customer', ...more }));
  const day = (offset: number): string => local(Date.now() + offset * 864e5, 'Europe/Warsaw').slice(0, 10);
  const results = await Promise.allSettled(Array.from({ length: 10 }, () => stay(day(20), day(23))));
  expect(results.filter((one) => one.status === 'fulfilled')).toHaveLength(2);
  await expect(stay(day(22), day(25))).rejects.toThrow('zajęte');
  // Somebody leaves in the morning and somebody else comes in the afternoon.
  await stay(day(23), day(25));
  await expect(stay(day(30), day(31))).rejects.toThrow('2 nocy');
  await expect(stay(day(30), day(33), { people: 3 })).rejects.toThrow('nie zmieści');
  await expect(stay(day(-2), day(3))).rejects.toThrow('nie przyjmujemy');
  const {
    bookings: [summer],
  } = await book(wish(post, '2027-06-29', { until: '2027-07-02' }));
  expect([summer.price, local(summer.start_at, 'Europe/Warsaw'), local(summer.end_at, 'Europe/Warsaw')]).toEqual([
    40000,
    '2027-06-29T15:00',
    '2027-07-02T11:00',
  ]);
});
it('lets in no more people than a ticket is for', async () => {
  const post = await entry('event', { bk_day: DAY, bk_from: '18:00', bk_signup: true });
  const {
    bookings: [one],
  } = await book(wish(post, `${DAY}T18:00`, { people: 3 }));
  const doors = await Promise.allSettled(Array.from({ length: 6 }, () => checkIn(one)));
  expect([doors.filter((door) => door.status === 'fulfilled').length, (await findBooking(one.id))!.came]).toEqual([3, 3]);
  await expect(checkIn((await findBooking(one.id))!, 1)).rejects.toThrow('wszyscy już weszli');
  expect((await checkIn(one, -1)).came).toBe(2);
});
