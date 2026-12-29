import { randomBytes } from 'node:crypto';
import { all, get, insert, json, now, run, transaction } from '@/core/db';
import { doAction } from '@/core/hooks';
import { labels, mainLanguage, t } from '@/core/i18n';
import { option } from '@/core/options';
import { isActive } from '@/core/plugins';
import { findPost, meta, type Post } from '@/core/posts';
import { sign, signedEquals } from '@/core/render';
import { originOf } from '../shop/catalog';
import { toCents } from '../shop/money';
import { patiently } from '../shop/orders';
import { blocksIn, nightOf } from './blocks';
import { codeFor, giveCodeBack, useCode, withCode, type Used } from './codes';
import { givePlaces, hold, letGo, PIECE, piecesOf, prepareCount, takenIn, takePlaces, Taken, usedOf } from './holds';
import { addDays, DAY, isZone, iso, local, MINUTE, moment, readDays, spansOf, weekday, type Hours, type Rule, type Span } from './time';

export const EVENT = 'event';
export const SERVICE = 'service';
export const STAY = 'stay';
export type Kind = 'event' | 'visit' | 'stay';
export type Status = 'held' | 'confirmed' | 'queued' | 'cancelled';
export const STATUS: Record<Status, string> = labels({
  held: 'Czeka na płatność',
  confirmed: 'Potwierdzona',
  queued: 'Na liście rezerwowej',
  cancelled: 'Odwołana',
});
export type SourceKind = 'person' | 'room' | 'thing';
export const SOURCE: Record<SourceKind, string> = labels({ person: 'Pracownik', room: 'Pomieszczenie', thing: 'Sprzęt' });
export interface SourceData {
  hours: Hours;
  off: string[];
  /** Services it takes part in. */ services: number[];
  email: string;
  /** Pieces of the same equipment. */ amount: number;
  /** Percent of the price that belongs to the person. */ share: number;
  user?: number;
}
export interface Source {
  id: number;
  kind: SourceKind;
  name: string;
  active: number;
  data: SourceData;
}
export interface BookingData {
  note: string;
  language: string;
  /** What was promised about cancelling, so later changes of the service do not touch it. */ free: number;
  title: string;
  count?: string;
  slots?: string[];
  address?: { street: string; postcode: string; city: string; company: string; nip: string };
  offered?: boolean;
  refund?: string;
  /** Answers to the questions of the service. */ answers?: { label: string; value: string }[];
  /** Address of the online meeting. */ meet?: string;
  /** How many times a calendar was asked for that address. */ asked?: number;
  used?: Used;
  /** What the shop wants to say with a cancellation. */ word?: string;
}
export interface Booking {
  id: number;
  make_key: string;
  kind: Kind;
  post_id: number;
  source_id: number | null;
  start_at: string;
  end_at: string;
  status: Status;
  people: number;
  ticket: string;
  name: string;
  email: string;
  phone: string;
  price: number;
  order_id: number | null;
  series: string;
  came: number;
  reminded: number;
  expires_at: string | null;
  data: BookingData;
  created_at: string;
  updated_at: string;
}
const hydrate = (row: any): Booking => ({ ...row, data: json(row.data, {}) });
export const findBooking = async (id: number): Promise<Booking | null> => {
  const row = await get('SELECT * FROM {bk_bookings} WHERE id = ?', id);
  return row ? hydrate(row) : null;
};
export const bookingsWhere = async (where: string, ...values: (string | number)[]): Promise<Booking[]> =>
  (await all(`SELECT * FROM {bk_bookings} WHERE ${where}`, ...values)).map(hydrate);
export const markOf = (id: number): string => `${id}.${sign(`booking:${id}`)}`;
export const bookingOf = async (mark: string): Promise<Booking | null> => {
  const [id, signature = ''] = mark.split('.');
  return signedEquals(`booking:${id}`, signature) ? findBooking(Number(id)) : null;
};
export const zoneOf = (): string => option('timezone');

export async function sources(active = true): Promise<Source[]> {
  return (await all(`SELECT * FROM {bk_sources} ${active ? 'WHERE active = 1' : ''} ORDER BY kind, name, id`)).map((row: any) => ({
    ...row,
    data: { hours: {}, off: [], services: [], email: '', amount: 1, share: 0, ...json(row.data, {}) },
  }));
}
const number = (value: unknown, least: number, most: number, fallback: number): number => {
  const found = Number(value);
  return value === '' || value === null || value === undefined || !Number.isFinite(found)
    ? fallback
    : Math.min(most, Math.max(least, Math.trunc(found)));
};
/** Fields are kept with the entry in the main language, so every translation sells the same places. */
/** Entries of a type that can be booked, one for each content whatever the number of its languages. */
export const things = (type: string): Promise<Post[]> =>
  all<Post>(
    "SELECT * FROM {posts} WHERE type = ? AND status IN ('publish', 'draft') AND (language = '' OR language = ?) ORDER BY title",
    type,
    mainLanguage(),
  );
export async function about(post: Post): Promise<{ post: Post; fields: Record<string, any> }> {
  const origin = await originOf(post);
  return { post: origin, fields: await meta(origin.id) };
}

export interface Service {
  minutes: number;
  before: number;
  after: number;
  step: number;
  seats: number;
  price: number;
  deposit: number;
  lead: number;
  ahead: number;
  free: number;
  repeats: number;
  move: boolean;
  /** Where an online visit takes place: a calendar that makes the address, or one address for all. */ meet:
    '' | 'google' | 'outlook' | 'link';
  online: string;
}
export interface Question {
  label: string;
  type: 'text' | 'textarea' | 'select' | 'checkbox';
  options: string[];
  required: boolean;
}
/** Questions asked with a booking, such as the number of a car. */
export const questionsOf = (fields: Record<string, any>): Question[] =>
  (Array.isArray(fields.bk_questions) ? fields.bk_questions : [])
    .filter((row: any) => String(row?.label ?? '').trim())
    .slice(0, 20)
    .map((row: any): Question => ({
      label: String(row.label).trim().slice(0, 200),
      type: ['textarea', 'select', 'checkbox'].includes(row.type) ? row.type : 'text',
      options: String(row.options ?? '')
        .split('\n')
        .map((one) => one.trim())
        .filter(Boolean),
      required: !!row.required,
    }));
/** Reads the answers, or gives null when a needed one is missing or was not among those to choose from. */
export function answersOf(questions: Question[], read: (name: string, most: number) => string): BookingData['answers'] | null {
  const answers: { label: string; value: string }[] = [];
  for (const [index, one] of questions.entries()) {
    const said = read(`q${index}`, one.type === 'textarea' ? 2000 : 300);
    if ((!said && one.required) || (said && one.type === 'select' && !one.options.includes(said))) return null;
    if (said) answers.push({ label: one.label, value: one.type === 'checkbox' ? t('tak') : said });
  }
  return answers;
}
/** How a way of paying asks for money: nothing now, a part or everything. */
const depositOf = (fields: Record<string, any>): number =>
  fields.bk_pay === 'full' ? 100 : fields.bk_pay === 'part' ? number(fields.bk_deposit, 1, 100, 30) : 0;
export function serviceOf(fields: Record<string, any>): Service {
  const minutes = Math.ceil(number(fields.bk_minutes, PIECE, 1440, 60) / PIECE) * PIECE;
  return {
    minutes,
    before: number(fields.bk_before, 0, 480, 0),
    after: number(fields.bk_after, 0, 480, 0),
    step: Math.ceil(number(fields.bk_step, PIECE, 1440, minutes) / PIECE) * PIECE,
    seats: number(fields.bk_seats, 1, 500, 1),
    price: toCents(fields.bk_price) ?? 0,
    deposit: depositOf(fields),
    lead: number(fields.bk_lead, 0, 2160, 2),
    ahead: number(fields.bk_ahead, 1, 730, 60),
    free: number(fields.bk_free, 0, 2160, 24),
    repeats: number(fields.bk_repeats, 1, 52, 1),
    move: fields.bk_move !== false,
    meet: ['google', 'outlook', 'link'].includes(fields.bk_meet) ? fields.bk_meet : '',
    online: String(fields.bk_online ?? ''),
  };
}
export interface Ticket {
  name: string;
  price: number;
  seats: number;
}
export interface EventAbout {
  rule: Rule;
  tickets: Ticket[];
  seats: number;
  queue: boolean;
  place: string;
  address: string;
  online: string;
  free: number;
  deposit: number;
  program: any[];
  speakers: any[];
  closed: boolean;
}
const DATE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
const safely = (read: () => string[]): string[] => {
  try {
    return read();
  } catch {
    return [];
  }
};
export function eventOf(fields: Record<string, any>): EventAbout | null {
  const start = `${fields.bk_day ?? ''}T${String(fields.bk_from || '00:00').slice(0, 5)}`;
  if (!DATE_TIME.test(start) || Number.isNaN(Date.parse(start))) return null;
  const end = `${fields.bk_last_day || fields.bk_day}T${String(fields.bk_to || (fields.bk_from ? fields.bk_from : '23:59')).slice(0, 5)}`;
  const rule: Rule = {
    start,
    end: DATE_TIME.test(end) && end >= start ? end : start,
    zone: isZone(String(fields.bk_zone ?? '')) ? fields.bk_zone : zoneOf(),
    repeat: ['day', 'week', 'month', 'year'].includes(fields.bk_repeat) ? fields.bk_repeat : '',
    every: number(fields.bk_every, 1, 99, 1),
    days: (Array.isArray(fields.bk_days) ? fields.bk_days : []).map(Number).filter((day: number) => day >= 1 && day <= 7),
    by: fields.bk_repeat === 'month' && ['weekday', 'last'].includes(fields.bk_by) ? 'weekday' : 'date',
    ...(fields.bk_repeat === 'month' && fields.bk_by === 'last' ? { back: 1 } : {}),
    until: String(fields.bk_until ?? ''),
    count: number(fields.bk_count, 0, 1500, 0),
    skip: safely(() => readDays(String(fields.bk_skip ?? ''))),
    extra: safely(() => readDays(String(fields.bk_extra ?? ''))),
  };
  const tickets = (Array.isArray(fields.bk_tickets) ? fields.bk_tickets : [])
    .filter((row: any) => row?.name)
    .map((row: any): Ticket => ({
      name: String(row.name).slice(0, 200),
      price: toCents(row.price) ?? 0,
      seats: number(row.seats, 0, 1e6, 0),
    }));
  return {
    rule,
    tickets,
    seats: number(fields.bk_total, 0, 1e6, 0),
    queue: !!fields.bk_queue,
    place: String(fields.bk_place ?? ''),
    address: String(fields.bk_address ?? ''),
    online: String(fields.bk_online ?? ''),
    free: number(fields.bk_free, 0, 8760, 24),
    deposit: depositOf(fields),
    program: Array.isArray(fields.bk_program) ? fields.bk_program : [],
    speakers: Array.isArray(fields.bk_speakers) ? fields.bk_speakers : [],
    closed: !fields.bk_signup,
  };
}
export interface StayAbout {
  units: number;
  guests: number;
  price: number;
  seasons: { from: string; to: string; price: number; least: number }[];
  least: number;
  arrive: string;
  leave: string;
  deposit: number;
  free: number;
  ahead: number;
}
export const stayOf = (fields: Record<string, any>): StayAbout => ({
  units: number(fields.bk_units, 1, 500, 1),
  guests: number(fields.bk_guests, 1, 100, 2),
  price: toCents(fields.bk_night) ?? 0,
  seasons: (Array.isArray(fields.bk_seasons) ? fields.bk_seasons : [])
    .filter((row: any) => row?.from && row?.to)
    .map((row: any) => ({ from: row.from, to: row.to, price: toCents(row.price) ?? 0, least: number(row.least, 1, 60, 1) })),
  least: number(fields.bk_least, 1, 60, 1),
  arrive: String(fields.bk_arrive || '15:00').slice(0, 5),
  leave: String(fields.bk_leave || '11:00').slice(0, 5),
  deposit: depositOf(fields),
  free: number(fields.bk_free, 0, 8760, 72),
  ahead: number(fields.bk_ahead, 1, 1095, 365),
});

/** How far dates of repeated events are written down for lists and calendars. */
const AHEAD = 730;
/** Writes down the dates of an event. Bookings do not point at these rows, so writing them again changes nothing for people. */
export async function writeDates(post: Post): Promise<void> {
  const found = post.type === EVENT && post.status === 'publish' ? eventOf((await about(post)).fields) : null;
  const spans = found ? spansOf(found.rule, iso(Date.now() + AHEAD * DAY).slice(0, 10)) : [];
  const wanted = new Map(spans.map((span) => [`${iso(span.start)}|${iso(span.end)}`, span]));
  await patiently(() =>
    transaction(async () => {
      for (const row of await all<{ id: number; start_at: string; end_at: string }>('SELECT * FROM {bk_dates} WHERE post_id = ?', post.id))
        if (!wanted.delete(`${row.start_at}|${row.end_at}`)) await run('DELETE FROM {bk_dates} WHERE id = ?', row.id);
      for (const span of wanted.values()) await insert('bk_dates', { post_id: post.id, start_at: iso(span.start), end_at: iso(span.end) });
    }),
  );
}
export async function refreshDates(): Promise<number> {
  const posts = await all<Post>("SELECT * FROM {posts} WHERE type = ? AND status = 'publish'", EVENT);
  for (const post of posts) await writeDates(post);
  return posts.length;
}
export const eventCount = (post: number, start: string, ticket = ''): string =>
  `e${post}|${start.slice(0, 16)}${ticket ? `|${ticket.slice(0, 60)}` : ''}`;
/** Places left on a date, for everybody and for each ticket. Null means that nobody counts. */
export async function placesLeft(
  post: number,
  found: EventAbout,
  start: string,
): Promise<{ all: number | null; tickets: (number | null)[] }> {
  const used = await usedOf([eventCount(post, start), ...found.tickets.map((ticket) => eventCount(post, start, ticket.name))]);
  const whole = found.seats ? Math.max(0, found.seats - (used.get(eventCount(post, start)) ?? 0)) : null;
  return {
    all: whole,
    tickets: found.tickets.map((ticket) => {
      const own = ticket.seats ? Math.max(0, ticket.seats - (used.get(eventCount(post, start, ticket.name)) ?? 0)) : null;
      return own === null ? whole : whole === null ? own : Math.min(own, whole);
    }),
  };
}

/** A time at which a visit may begin, with everything it would take up. */
export interface Free {
  start: number;
  end: number;
  source: number;
  slots: string[];
  places: number;
}
interface Crew {
  people: Source[];
  rooms: Source[];
  things: Source[];
}
export async function crewOf(service: number): Promise<Crew> {
  const mine = (await sources()).filter((one) => one.data.services.includes(service));
  return {
    people: mine.filter((one) => one.kind === 'person'),
    rooms: mine.filter((one) => one.kind === 'room'),
    things: mine.filter((one) => one.kind === 'thing'),
  };
}
export const sessionKey = (post: number, source: number, start: number): string => `v${post}|${source}|${iso(start).slice(0, 16)}`;
/**
 * Times free for a visit between two days. A visit needs one person of those who do it, one room of
 * those it may be in, and every kind of equipment tied to it.
 */
export async function freeTimes(
  post: Post,
  fields: Record<string, any>,
  from: string,
  to: string,
  options: {
    source?: number;
    people?: number;
    crew?: Crew;
    /** The booking that is being moved does not stand in its own way. */ without?: number;
    by?: 'customer' | 'shop';
  } = {},
): Promise<Free[]> {
  const service = serviceOf(fields);
  const crew = options.crew ?? (await crewOf(post.id));
  const zone = zoneOf();
  const [first, last] = [moment(`${from}T00:00`, zone), moment(`${addDays(to, 1)}T00:00`, zone)];
  const names = [
    ...crew.people.map((one) => `s${one.id}`),
    ...crew.rooms.map((one) => `s${one.id}`),
    ...crew.things.flatMap((one) => Array.from({ length: one.data.amount }, (_, index) => `s${one.id}#${index + 1}`)),
    `p${post.id}`,
  ];
  const taken = await takenIn(names, first - DAY, last + DAY);
  if (options.without)
    for (const { slot } of await all<{ slot: string }>('SELECT slot FROM {bk_holds} WHERE booking_id = ?', options.without))
      taken.delete(slot);
  const blocks = await blocksIn(first - DAY, last + DAY);
  const free = (name: string, start: number, end: number): string[] | null => {
    const source = Number(/^s(\d+)/.exec(name)?.[1] ?? 0);
    if (
      blocks.some((one) => (!one.source_id || one.source_id === source) && Date.parse(one.start_at) < end && Date.parse(one.end_at) > start)
    )
      return null;
    const list = piecesOf(name, start, end);
    return list.some((slot) => taken.has(slot)) ? null : list;
  };
  const customer = options.by !== 'shop';
  const [soonest, latest] = customer ? [Date.now() + service.lead * 36e5, Date.now() + service.ahead * DAY] : [0, Infinity];
  const people: (Source | null)[] = crew.people.length ? crew.people.filter((one) => !options.source || one.id === options.source) : [null];
  const starts = new Map<string, Free>();
  const sessions =
    service.seats > 1
      ? await usedOf(
          (await all<{ name: string }>('SELECT name FROM {bk_counts} WHERE name LIKE ? AND used > 0', `v${post.id}|%`)).map(
            (row) => row.name,
          ),
        )
      : new Map<string, number>();
  const own: Hours = readable(fields.bk_hours_read);
  for (let day = from; day <= to; day = addDays(day, 1)) {
    for (const person of people) {
      if (person?.data.off.includes(day)) continue;
      const hours = person && Object.keys(person.data.hours).length ? person.data.hours : own;
      for (const [open, close] of hours[weekday(day)] ?? [])
        for (let minute = open; minute + service.minutes <= close; minute += service.step) {
          const start = moment(`${day}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, zone);
          const end = start + service.minutes * MINUTE;
          if (start < soonest || start > latest) continue;
          const source = person?.id ?? 0;
          const key = `${source}|${start}`;
          if (starts.has(key)) continue;
          const inside = sessions.get(sessionKey(post.id, source, start)) ?? 0;
          // People already come at this time, so the room and the person are taken by this very visit.
          if (inside) {
            if (inside + (options.people ?? 1) <= service.seats)
              starts.set(key, { start, end, source, slots: [], places: service.seats - inside });
            continue;
          }
          if ((options.people ?? 1) > service.seats) continue;
          const [begin, finish] = [start - service.before * MINUTE, end + service.after * MINUTE];
          const slots = free(person ? `s${person.id}` : `p${post.id}`, begin, finish);
          if (!slots) continue;
          const room = crew.rooms
            .filter((one) => !one.data.off.includes(day))
            .map((one) => free(`s${one.id}`, begin, finish))
            .find(Boolean);
          if (crew.rooms.length && !room) continue;
          const things = crew.things.map((one) =>
            one.data.off.includes(day)
              ? undefined
              : Array.from({ length: one.data.amount }, (_, index) => free(`s${one.id}#${index + 1}`, begin, finish)).find(Boolean),
          );
          if (things.some((one) => !one)) continue;
          starts.set(key, {
            start,
            end,
            source,
            slots: [...slots, ...(room ?? []), ...things.flatMap((one) => one!)],
            places: service.seats,
          });
        }
    }
  }
  return [...starts.values()].sort((a, b) => a.start - b.start || a.source - b.source);
}
const readable = (value: unknown): Hours => (value && typeof value === 'object' ? (value as Hours) : {});

export interface Stay {
  from: string;
  to: string;
  nights: string[];
  price: number;
  least: number;
}
export function stayPrice(found: StayAbout, from: string, to: string): Stay {
  const nights: string[] = [];
  for (let day = from; day < to && nights.length < 366; day = addDays(day, 1)) nights.push(day);
  const season = (day: string): StayAbout['seasons'][number] | undefined => found.seasons.find((one) => day >= one.from && day <= one.to);
  return {
    from,
    to,
    nights,
    price: nights.reduce((sum, day) => sum + (season(day)?.price || found.price), 0),
    least: Math.max(found.least, season(from)?.least ?? 1),
  };
}
/** Nights on which every room of a kind is taken. */
export async function fullNights(post: number, units: number, from: string, to: string): Promise<Set<string>> {
  const used = new Map<string, number>();
  for (let unit = 1; unit <= units; unit++)
    for (const { slot } of await all<{ slot: string }>(
      'SELECT slot FROM {bk_holds} WHERE slot >= ? AND slot < ?',
      nightOf(post, unit, from),
      nightOf(post, unit, to),
    )) {
      const day = slot.split('|')[1];
      used.set(day, (used.get(day) ?? 0) + 1);
    }
  return new Set([...used].filter(([, count]) => count >= units).map(([day]) => day));
}

export interface Wish {
  key: string;
  post: Post;
  /** A moment, or the day of arrival. */ start: string;
  /** Day of leaving. */ until?: string;
  source?: number;
  people: number;
  ticket?: string;
  /** The same time in the next weeks. */ weeks?: number;
  name: string;
  email: string;
  phone: string;
  data: Pick<BookingData, 'note' | 'language' | 'address' | 'answers'>;
  /** A pass or a code that lowers the price. */ code?: string;
  by?: 'customer' | 'shop';
  /** Joins the list of those who wait when there is no room. */ queue?: boolean;
}
interface Plan {
  kind: Kind;
  source: number | null;
  start: string;
  end: string;
  price: number;
  free: number;
  deposit: number;
  slots: string[];
  counts: { name: string; limit: number }[];
  ticket: string;
  session?: string;
  used?: Used;
  retry?: () => Promise<Plan | null>;
}

async function planEvent(wish: Wish, post: Post, fields: Record<string, any>): Promise<Plan[]> {
  const found = eventOf(fields);
  const start = Date.parse(wish.start);
  const span =
    found && Number.isFinite(start)
      ? spansOf(found.rule, local(start, found.rule.zone).slice(0, 10)).find((one) => one.start === start)
      : undefined;
  if (!found || !span) throw new Error('To wydarzenie nie ma takiego terminu.');
  if (wish.by !== 'shop' && (found.closed || span.end <= Date.now())) throw new Error('Zapisy na ten termin są zamknięte.');
  const ticket = found.tickets.length ? found.tickets.find((one) => one.name === wish.ticket) : { name: '', price: 0, seats: 0 };
  if (!ticket) throw new Error('Wybierz rodzaj biletu.');
  const when = iso(span.start);
  return [
    {
      kind: 'event',
      source: null,
      start: when,
      end: iso(span.end),
      price: ticket.price * wish.people,
      free: found.free,
      deposit: found.deposit,
      slots: [],
      ticket: ticket.name,
      counts: [
        { name: eventCount(post.id, when), limit: found.seats },
        ...(ticket.name ? [{ name: eventCount(post.id, when, ticket.name), limit: ticket.seats }] : []),
      ],
    },
  ];
}
async function planVisit(wish: Wish, post: Post, fields: Record<string, any>, hours: Hours): Promise<Plan[]> {
  const service = serviceOf(fields);
  const zone = zoneOf();
  const first = Date.parse(wish.start);
  if (!Number.isFinite(first)) throw new Taken();
  const weeks = wish.by === 'shop' ? Math.min(52, wish.weeks ?? 1) : Math.min(service.repeats, wish.weeks ?? 1);
  const crew = await crewOf(post.id);
  const clock = local(first, zone);
  return Promise.all(
    Array.from({ length: Math.max(1, weeks) }, async (_, week): Promise<Plan> => {
      const day = addDays(clock.slice(0, 10), week * 7);
      const start = moment(`${day}T${clock.slice(11)}`, zone);
      const look = async (): Promise<Plan | null> => {
        // Later weeks may reach further than a first visit may be booked.
        const free = (
          await freeTimes(post, { ...fields, bk_hours_read: hours, ...(week ? { bk_ahead: 730 } : {}) }, day, day, {
            source: wish.source,
            people: wish.people,
            crew,
            by: wish.by,
          })
        ).filter((one) => one.start === start);
        // The person with fewer visits comes first, so work is shared.
        const load = new Map(
          (
            await all<{ source_id: number; n: number }>(
              "SELECT source_id, COUNT(*) AS n FROM {bk_bookings} WHERE status <> 'cancelled' AND start_at >= ? AND start_at < ? GROUP BY source_id",
              iso(start - DAY),
              iso(start + DAY),
            )
          ).map((row) => [Number(row.source_id), Number(row.n)]),
        );
        const one = free.sort((a, b) => (load.get(a.source) ?? 0) - (load.get(b.source) ?? 0))[0];
        if (!one) return null;
        const session = sessionKey(post.id, one.source, one.start);
        return {
          kind: 'visit',
          source: one.source || null,
          start: iso(one.start),
          end: iso(one.end),
          price: service.price * wish.people,
          free: service.free,
          deposit: service.deposit,
          slots: one.slots,
          ticket: '',
          counts: service.seats > 1 ? [{ name: session, limit: service.seats }] : [],
          ...(service.seats > 1 ? { session } : {}),
          retry: look,
        };
      };
      const plan = await look();
      if (!plan) throw new Taken(weeks > 1 ? t('Dnia {date} ten termin jest zajęty.', { date: day }) : undefined);
      return plan;
    }),
  );
}
async function planStay(wish: Wish, post: Post, fields: Record<string, any>): Promise<Plan[]> {
  const found = stayOf(fields);
  const [from, to] = [wish.start.slice(0, 10), String(wish.until ?? '').slice(0, 10)];
  if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to) || to <= from) throw new Error('Wybierz dzień przyjazdu i wyjazdu.');
  const zone = zoneOf();
  const today = local(Date.now(), zone).slice(0, 10);
  const { nights, price, least } = stayPrice(found, from, to);
  if (wish.people > found.guests) throw new Error('Tyle osób się tu nie zmieści.');
  if (wish.by !== 'shop' && (from < today || from > addDays(today, found.ahead)))
    throw new Error('Na ten dzień nie przyjmujemy rezerwacji.');
  if (wish.by !== 'shop' && nights.length < least) throw new Error(t('W tym czasie najkrótszy pobyt to {count} nocy.', { count: least }));
  if (!nights.length || nights.length > 365) throw new Error('Wybierz dzień przyjazdu i wyjazdu.');
  const look = async (): Promise<Plan | null> => {
    for (let unit = 1; unit <= found.units; unit++) {
      const slots = nights.map((day) => nightOf(post.id, unit, day));
      if (!(await get(`SELECT 1 AS found FROM {bk_holds} WHERE slot >= ? AND slot <= ? LIMIT 1`, slots[0], slots.at(-1)!)))
        return {
          kind: 'stay',
          source: null,
          start: iso(moment(`${from}T${found.arrive}`, zone)),
          end: iso(moment(`${to}T${found.leave}`, zone)),
          price,
          free: found.free,
          deposit: found.deposit,
          slots,
          counts: [],
          ticket: '',
          retry: look,
        };
    }
    return null;
  };
  const plan = await look();
  if (!plan) throw new Taken('Te noce są już zajęte. Wybierz inne.');
  return [plan];
}
export const openHours = (): Promise<Hours> =>
  import('./time').then(({ readHours }) => {
    try {
      return readHours(String(option<Record<string, any>>('plugin_booking', {}).hours ?? 'pn-pt 9:00-17:00'));
    } catch {
      return {};
    }
  });

/** What has to be paid at once for bookings made together. */
export const dueNow = (plans: { price: number; deposit: number }[]): number =>
  plans.reduce((sum, plan) => sum + Math.round((plan.price * plan.deposit) / 100), 0);
/** The price of a wish and what is paid at once, before anybody looks whether the time is free. */
export async function quote(
  shown: Post,
  { start = '', until = '', ticket = '', people = 1, weeks = 1, code = '' }: Partial<Wish>,
): Promise<{ price: number; due: number }> {
  const { post, fields } = await about(shown);
  const count = Math.min(1000, Math.max(1, Math.trunc(people) || 1));
  let [prices, deposit]: [number[], number] = [[], 0];
  if (post.type === EVENT) {
    const found = eventOf(fields);
    prices = [(found?.tickets.find((one) => one.name === ticket)?.price ?? 0) * count];
    deposit = found?.deposit ?? 0;
  } else if (post.type === STAY) {
    const found = stayOf(fields);
    prices = [/^\d{4}-\d\d-\d\d$/.test(start) && /^\d{4}-\d\d-\d\d$/.test(until) ? stayPrice(found, start, until).price : 0];
    deposit = found.deposit;
  } else {
    const service = serviceOf(fields);
    prices = Array.from({ length: Math.min(service.repeats, Math.max(1, Math.trunc(weeks) || 1)) }, () => service.price * count);
    deposit = service.deposit;
  }
  if (code) prices = withCode(await codeFor(code, post.id), prices, count).map((one) => one.price);
  return { price: prices.reduce((sum, one) => sum + one, 0), due: dueNow(prices.map((price) => ({ price, deposit }))) };
}
/**
 * Makes a booking, or several in the following weeks, all of them or none. The same form sent twice
 * gives the same booking.
 */
export async function book(wish: Wish): Promise<{ bookings: Booking[]; fresh: boolean; due: number }> {
  const twins = (): Promise<Booking[]> => bookingsWhere('make_key = ? OR series = ? ORDER BY id', `${wish.key}:0`, wish.key);
  const known = await twins();
  if (known.length) return { bookings: known, fresh: false, due: 0 };
  if (!Number.isInteger(wish.people) || wish.people < 1 || wish.people > 1000) throw new Error('Podaj liczbę osób.');
  const { post, fields } = await about(wish.post);
  const hours = await openHours();
  const service = serviceOf(fields);
  const make = async (): Promise<Plan[]> => {
    const plans = await (post.type === EVENT
      ? planEvent(wish, post, fields)
      : post.type === STAY
        ? planStay(wish, post, fields)
        : planVisit(wish, post, fields, hours));
    const code = wish.code ? await codeFor(wish.code, post.id) : null;
    if (!code) return plans;
    const lower = withCode(
      code,
      plans.map((plan) => plan.price),
      wish.people,
    );
    return plans.map((plan, index) => ({ ...plan, ...lower[index] }));
  };
  let plans: Plan[];
  try {
    plans = await make();
  } catch (error) {
    // The time may be taken by this very form, sent a moment earlier.
    const twin = error instanceof Taken ? await twins() : [];
    if (twin.length) return { bookings: twin, fresh: false, due: 0 };
    throw error;
  }
  // Paid bookings wait for the money, when there is a shop to take it.
  const due = wish.by === 'shop' || !isActive('shop') ? 0 : dueNow(plans);
  for (let turn = 0; ; turn++) {
    for (const plan of plans) for (const one of plan.counts) await prepareCount(one.name);
    try {
      const ids = await patiently(() =>
        transaction(async () => {
          const made: number[] = [];
          for (const [index, plan] of plans.entries()) {
            const id = await insert('bk_bookings', {
              make_key: `${wish.key}:${index}`,
              kind: plan.kind,
              post_id: post.id,
              source_id: plan.source,
              start_at: plan.start,
              end_at: plan.end,
              status: due ? 'held' : 'confirmed',
              people: wish.people,
              ticket: plan.ticket,
              name: wish.name,
              email: wish.email,
              phone: wish.phone,
              price: plan.price,
              order_id: null,
              series: plans.length > 1 ? wish.key : '',
              came: 0,
              reminded: 0,
              expires_at: due ? new Date(Date.now() + 30 * MINUTE).toISOString() : null,
              data: JSON.stringify({
                ...wish.data,
                free: plan.free,
                title: post.title,
                ...(plan.session ? { count: plan.session } : {}),
                ...(plan.used ? { used: plan.used } : {}),
                ...(service.meet === 'link' && service.online && plan.kind === 'visit' ? { meet: service.online } : {}),
              }),
              created_at: now(),
              updated_at: now(),
            });
            if (plan.used) await useCode(plan.used);
            // The first of a group brings the person and the room along; those who come later only take a place.
            for (const one of [...plan.counts].sort((a, b) => a.name.localeCompare(b.name)))
              await takePlaces(one.name, wish.people, one.limit);
            if (plan.slots.length) await hold(plan.slots, id);
            else if (
              plan.session &&
              !(await get(
                'SELECT 1 AS found FROM {bk_holds} h JOIN {bk_bookings} b ON b.id = h.booking_id WHERE b.data LIKE ? LIMIT 1',
                `%"count":"${plan.session}"%`,
              ))
            )
              throw new Taken();
            made.push(id);
          }
          return made;
        }),
      );
      const bookings = (await Promise.all(ids.map(findBooking))) as Booking[];
      for (const one of bookings) await doAction('booking:made', one);
      return { bookings, fresh: true, due };
    } catch (error) {
      const twin = await twins();
      if (twin.length) return { bookings: twin, fresh: false, due: 0 };
      if (!(error instanceof Taken)) throw error;
      // Another person, room or place in the group may still be free at the same time.
      const next =
        turn < 6
          ? await Promise.all(
              plans.map(async (plan) => {
                const other = await plan.retry?.();
                return other ? { ...other, price: plan.price, used: plan.used } : null;
              }),
            )
          : [];
      if (next.length && next.every(Boolean)) {
        plans = next as Plan[];
        continue;
      }
      if (wish.queue && post.type === EVENT && eventOf(fields)?.queue) {
        const [plan] = plans;
        const id = await transaction(async () => {
          if (plan.used) await useCode(plan.used);
          return insert('bk_bookings', {
            make_key: `${wish.key}:0`,
            kind: 'event',
            post_id: post.id,
            source_id: null,
            start_at: plan.start,
            end_at: plan.end,
            status: 'queued',
            people: wish.people,
            ticket: plan.ticket,
            name: wish.name,
            email: wish.email,
            phone: wish.phone,
            price: plan.price,
            order_id: null,
            series: '',
            came: 0,
            reminded: 0,
            expires_at: null,
            data: JSON.stringify({ ...wish.data, free: plan.free, title: post.title, ...(plan.used ? { used: plan.used } : {}) }),
            created_at: now(),
            updated_at: now(),
          });
        });
        const one = (await findBooking(id))!;
        await doAction('booking:made', one);
        return { bookings: [one], fresh: true, due: 0 };
      }
      throw error;
    }
  }
}

/** Gives everything a booking holds back. A group keeps its person and room for as long as anybody comes. */
async function release(one: Booking): Promise<void> {
  if (one.kind === 'event') {
    await givePlaces(eventCount(one.post_id, one.start_at), one.people);
    if (one.ticket) await givePlaces(eventCount(one.post_id, one.start_at, one.ticket), one.people);
    return;
  }
  if (one.data.count) {
    await givePlaces(one.data.count, one.people);
    const other = (
      await bookingsWhere(
        "id <> ? AND post_id = ? AND start_at = ? AND status IN ('held', 'confirmed') AND data LIKE ? ORDER BY id LIMIT 1",
        one.id,
        one.post_id,
        one.start_at,
        `%"count":"${one.data.count}"%`,
      )
    )[0];
    if (other) {
      await run('UPDATE {bk_holds} SET booking_id = ? WHERE booking_id = ?', other.id, one.id);
      return;
    }
  }
  await letGo(one.id);
}
/** Moves a booking to another state, once. `reason` is told to those who listen. */
export async function setStatus(
  one: Booking,
  status: Status,
  reason: 'customer' | 'shop' | 'unpaid' | 'paid' | 'offer' | 'refunded' = 'shop',
): Promise<boolean> {
  if (one.status === status || one.status === 'cancelled') return false;
  const moved = await patiently(() =>
    transaction(async () => {
      if (
        !(
          await run(
            'UPDATE {bk_bookings} SET status = ?, expires_at = NULL, updated_at = ? WHERE id = ? AND status = ?',
            status,
            now(),
            one.id,
            one.status,
          )
        ).changes
      )
        return false;
      if (status === 'cancelled' && one.status !== 'queued') await release(one);
      // Whoever gives up too late has used the visit up, the same as with money.
      if (status === 'cancelled' && one.data.used && !(reason === 'customer' && one.status === 'confirmed' && Date.now() > freeUntil(one)))
        await giveCodeBack(one.data.used);
      return true;
    }),
  );
  if (moved) await doAction('booking:status', (await findBooking(one.id))!, one.status, reason);
  return moved;
}
/** Calls a booking off for the shop, with a word to the customer and a decision about the money. */
export async function callOff(one: Booking, word: string, refund: boolean): Promise<boolean> {
  if (one.status === 'cancelled') return false;
  // Noted before the state changes, so the message to the customer can say it.
  await run(
    'UPDATE {bk_bookings} SET data = ? WHERE id = ?',
    JSON.stringify({ ...one.data, word, refund: refund ? 'refund' : 'keep' }),
    one.id,
  );
  return setStatus(one, 'cancelled', 'shop');
}
/** Until when a customer may change a booking for nothing. */
export const freeUntil = (one: Booking): number => Date.parse(one.start_at) - (one.data.free ?? 24) * 36e5;
/** Moves a visit to another time. The old one is let go only together with taking the new one. */
export async function moveVisit(one: Booking, start: string, by: 'customer' | 'shop' = 'customer', source?: number): Promise<Booking> {
  const post = await findPost(one.post_id);
  if (one.kind !== 'visit' || !post || !['held', 'confirmed'].includes(one.status)) throw new Error('Tej rezerwacji nie da się przenieść.');
  const { fields } = await about(post);
  const service = serviceOf(fields);
  if (by === 'customer' && (!service.move || Date.now() > freeUntil(one)))
    throw new Error('Na zmianę terminu jest już za późno. Napisz do nas.');
  const at = Date.parse(start);
  if (!Number.isFinite(at)) throw new Taken();
  const day = local(at, zoneOf()).slice(0, 10);
  const alone = !one.data.count;
  for (let turn = 0; ; turn++) {
    const free = (
      await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, day, day, {
        source: source ?? undefined,
        people: one.people,
        by,
        ...(alone ? { without: one.id } : {}),
      })
    )
      .filter((slot) => slot.start === at)
      .sort((a, b) => Number(b.source === one.source_id) - Number(a.source === one.source_id))[turn];
    if (!free) throw new Taken();
    const session = service.seats > 1 ? sessionKey(post.id, free.source, free.start) : '';
    if (session === one.data.count) return one;
    if (session) await prepareCount(session);
    try {
      await patiently(() =>
        transaction(async () => {
          const { count: _old, ...rest } = one.data;
          // Another person has another calendar, and that one gives an address of its own.
          if (service.meet !== 'link' && (free.source || null) !== one.source_id) {
            delete rest.meet;
            delete rest.asked;
          }
          // Another change made at this moment wins, and this one starts from what it finds.
          if (
            !(
              await run(
                'UPDATE {bk_bookings} SET start_at = ?, end_at = ?, source_id = ?, reminded = 0, data = ?, updated_at = ? WHERE id = ? AND start_at = ? AND status = ?',
                iso(free.start),
                iso(free.end),
                free.source || null,
                JSON.stringify({ ...rest, ...(session ? { count: session } : {}) }),
                now(),
                one.id,
                one.start_at,
                one.status,
              )
            ).changes
          )
            throw new Error('Ta rezerwacja właśnie się zmieniła. Otwórz ją ponownie.');
          await release(one);
          if (session) await takePlaces(session, one.people, service.seats);
          if (free.slots.length) await hold(free.slots, one.id);
        }),
      );
      const moved = (await findBooking(one.id))!;
      await doAction('booking:moved', moved, one);
      return moved;
    } catch (error) {
      if (!(error instanceof Taken) || turn > 5) throw error;
    }
  }
}
/** Lets go of bookings nobody paid for in time. Those with an order wait for what happens to it. */
export async function expireBookings(): Promise<number> {
  let gone = 0;
  for (const one of await bookingsWhere("status = 'held' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY id LIMIT 200", now()))
    if (await setStatus(one, 'cancelled', 'unpaid')) gone++;
  return gone;
}
/** Offers places that came free to those who wait, in the order in which they came. Each has a day to answer. */
export async function offerPlaces(postId?: number): Promise<number> {
  let offered = 0;
  const rows = await bookingsWhere(
    `status = 'queued' AND start_at > ? ${postId ? 'AND post_id = ?' : ''} ORDER BY id LIMIT 300`,
    now(),
    ...(postId ? [postId] : []),
  );
  const full = new Set<string>();
  for (const one of rows) {
    const post = await findPost(one.post_id);
    const found = post && eventOf((await about(post)).fields);
    const line = `${one.post_id}|${one.start_at}|${one.ticket}`;
    // A date taken off the calendar has no places to offer.
    if (
      !found ||
      full.has(line) ||
      !spansOf(found.rule, local(Date.parse(one.start_at), found.rule.zone).slice(0, 10)).some((span) => iso(span.start) === one.start_at)
    )
      continue;
    const ticket = found.tickets.find((item) => item.name === one.ticket);
    try {
      await patiently(() =>
        transaction(async () => {
          const until = Math.min(Date.now() + DAY, Date.parse(one.start_at));
          if (
            !(
              await run(
                "UPDATE {bk_bookings} SET status = 'held', expires_at = ?, data = ?, updated_at = ? WHERE id = ? AND status = 'queued'",
                iso(until),
                JSON.stringify({ ...one.data, offered: true }),
                now(),
                one.id,
              )
            ).changes
          )
            throw new Taken();
          await takePlaces(eventCount(one.post_id, one.start_at), one.people, found.seats);
          if (one.ticket) await takePlaces(eventCount(one.post_id, one.start_at, one.ticket), one.people, ticket?.seats ?? 0);
        }),
      );
      offered++;
      await doAction('booking:status', (await findBooking(one.id))!, 'queued', 'offer');
    } catch (error) {
      if (!(error instanceof Taken)) throw error;
      full.add(line);
    }
  }
  return offered;
}
/** Marks people as present. More than have booked cannot come in on one ticket. */
export async function checkIn(one: Booking, people = 1): Promise<Booking> {
  if (one.status !== 'confirmed') throw new Error('Ta rezerwacja nie jest potwierdzona.');
  if (
    !(
      await run(
        'UPDATE {bk_bookings} SET came = came + ?, updated_at = ? WHERE id = ? AND came + ? <= people AND came + ? >= 0',
        people,
        now(),
        one.id,
        people,
        people,
      )
    ).changes
  )
    throw new Error(people > 0 ? 'Na ten bilet wszyscy już weszli.' : 'Nikt jeszcze nie wszedł na ten bilet.');
  return (await findBooking(one.id))!;
}
export const newKey = (): string => randomBytes(18).toString('base64url');
export type { Span };
