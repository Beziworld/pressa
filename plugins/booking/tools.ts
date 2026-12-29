import { all } from '@/core/db';
import type { PluginApi } from '@/core/plugins';
import { findPost, type Post } from '@/core/posts';
import { can } from '@/core/users';
import {
  about,
  bookingsWhere,
  callOff,
  EVENT,
  eventOf,
  findBooking,
  freeTimes,
  fullNights,
  moveVisit,
  openHours,
  placesLeft,
  SERVICE,
  serviceOf,
  sources,
  STATUS,
  STAY,
  stayOf,
  things,
  zoneOf,
  type Booking,
} from './model';
import { addDays, iso, local, moment } from './time';

const PAGE = 50;
/** The longest stretch searched for free times at once; a year of a busy service would be thousands of rows. */
const DAYS = 31;
/** Read when asked for, because the modules of the plugin load one another. */
const kinds = (): string[] => [SERVICE, EVENT, STAY];
const string = (description: string) => ({ type: 'string', description });
const number = (description: string) => ({ type: 'integer', description });
const today = (): string => local(Date.now(), zoneOf()).slice(0, 10);
const isDay = (value: string): boolean => /^\d{4}-\d\d-\d\d$/.test(value) && addDays(value, 0) === value;
function day(value: unknown, fallback: string): string {
  if (value === undefined || value === '') return fallback;
  let fine = false;
  try {
    fine = isDay(String(value));
  } catch {
    // A month or a day that does not exist cannot be turned into a date at all.
  }
  if (!fine) throw new Error('Data jest nieprawidłowa.');
  return String(value);
}
const startOf = (value: string): string => iso(moment(`${value}T00:00`, zoneOf()));
const brief = (one: Booking, names: Map<number, string>) => ({
  id: Number(one.id),
  kind: one.kind,
  what: one.data.title,
  thing: Number(one.post_id),
  start: local(one.start_at, zoneOf()),
  end: local(one.end_at, zoneOf()),
  status: one.status,
  customer: one.name,
  people: Number(one.people),
  ...(one.ticket ? { ticket: one.ticket } : {}),
  ...(one.source_id ? { person: names.get(Number(one.source_id)) ?? '', person_id: Number(one.source_id) } : {}),
  price: Number(one.price) / 100,
});
const names = async (): Promise<Map<number, string>> => new Map((await sources(false)).map((one) => [Number(one.id), one.name]));
async function booking(id: unknown): Promise<Booking> {
  const one = await findBooking(Number(id));
  if (!one) throw new Error('Nie ma takiej rezerwacji.');
  return one;
}
async function thing(id: unknown): Promise<{ post: Post; fields: Record<string, any> }> {
  const shown = await findPost(Number(id));
  if (!shown || shown.status !== 'publish' || !kinds().includes(shown.type))
    throw new Error('Nie ma takiej usługi, wydarzenia ani noclegu.');
  return about(shown);
}
async function openings(post: Post, fields: Record<string, any>, from: string, to: string, people: number, person?: number) {
  const zone = zoneOf();
  if (post.type === EVENT) {
    const found = eventOf(fields);
    const rows = found
      ? await all<{ start_at: string; end_at: string }>(
          'SELECT start_at, end_at FROM {bk_dates} WHERE post_id = ? AND start_at > ? AND start_at >= ? AND start_at < ? ORDER BY start_at LIMIT 100',
          post.id,
          iso(Date.now()),
          startOf(from),
          startOf(addDays(to, 1)),
        )
      : [];
    const dates = [];
    for (const row of rows) {
      const left = await placesLeft(post.id, found!, row.start_at);
      const tickets = found!.tickets.map((ticket, index) => ({
        name: ticket.name,
        price: ticket.price / 100,
        places: left.tickets[index],
      }));
      dates.push({ start: local(row.start_at, zone), end: local(row.end_at, zone), places: left.all, tickets });
    }
    return { takes_bookings: !!found && !found.closed, dates };
  }
  if (post.type === STAY) {
    const found = stayOf(fields);
    const full = await fullNights(post.id, found.units, from, addDays(to, 1));
    const nights = [];
    for (let night = from; night <= to; night = addDays(night, 1)) if (!full.has(night) && night >= today()) nights.push(night);
    return { guests: found.guests, fewest_nights: found.least, nights };
  }
  const people_ = await names();
  const free = await freeTimes(post, { ...fields, bk_hours_read: await openHours() }, from, to, { people, by: 'shop', source: person });
  const times = free
    .filter((one) => one.start > Date.now())
    .map((one) => ({
      start: local(one.start, zone),
      end: local(one.end, zone),
      ...(one.source ? { person: people_.get(one.source) ?? '', person_id: one.source } : {}),
      places: one.places,
    }));
  return { more: times.length > 300, times: times.slice(0, 300) };
}

/** Free times and bookings for assistants, with the right of the screen of bookings. */
export function addTools(api: PluginApi): void {
  const allowed = (user: Parameters<typeof can>[0]): boolean => can(user, 'bookings');
  api.addTool({
    name: 'things',
    title: 'List what can be booked',
    description: 'Services, events and stays with their numbers, needed to ask about free times.',
    allowed,
    run: async () => {
      const list = [];
      for (const type of kinds())
        for (const shown of await things(type)) {
          if (shown.status !== 'publish') continue;
          const { post, fields } = await about(shown);
          list.push({
            thing: Number(post.id),
            kind: type,
            title: post.title,
            ...(type === SERVICE ? { minutes: serviceOf(fields).minutes, price: serviceOf(fields).price / 100 } : {}),
            ...(type === STAY ? { price_of_night: stayOf(fields).price / 100 } : {}),
          });
        }
      return { timezone: zoneOf(), things: list };
    },
  });
  api.addTool({
    name: 'free',
    title: 'Free times',
    description:
      'When a service, an event or a stay is still free between two days, 31 days at most. All times are of the time zone of the site. The time of notice asked of customers is left out, because the shop itself may book sooner.',
    input: {
      properties: {
        thing: number('Number of the service, event or stay'),
        from: string('First day, as in 2026-01-31; today when left out'),
        to: string('Last day, as in 2026-01-31; a week when left out'),
        people: number('How many people come, 1 when left out'),
        person: number('Number of the person who does the visit, to see only their times'),
      },
      required: ['thing'],
    },
    allowed,
    run: async (args) => {
      const from = day(args.from, today());
      const to = day(args.to, addDays(from, 6));
      if (from > to || addDays(from, DAYS - 1) < to) throw new Error('Podaj okres nie dłuższy niż 31 dni.');
      const people = args.people ?? 1;
      if (people < 1 || people > 1000) throw new Error('Podaj liczbę osób.');
      const { post, fields } = await thing(args.thing);
      return {
        thing: Number(post.id),
        kind: post.type,
        title: post.title,
        timezone: zoneOf(),
        from,
        to,
        ...(await openings(post, fields, from, to, people, args.person || undefined)),
      };
    },
  });
  api.addTool({
    name: 'list',
    title: 'List bookings',
    description:
      'Bookings that begin between two days, 50 on a page, from the soonest. Without dates those from today on. Statuses: held waits for payment or a yes from the shop, confirmed, queued waits for a free place, cancelled.',
    input: {
      properties: {
        from: string('First day, as in 2026-01-31'),
        to: string('Last day, as in 2026-01-31'),
        status: { type: 'string', enum: Object.keys(STATUS) },
        thing: number('Number of the service, event or stay'),
        search: string('Name, e-mail or phone of the customer'),
        page: number('Page, from 1'),
      },
    },
    allowed,
    run: async (args) => {
      const [from, to] = [day(args.from, args.to ? '' : today()), day(args.to, '')];
      const parts = ['1 = 1'];
      const values: (string | number)[] = [];
      const add = (sql: string, ...more: (string | number)[]): void => {
        parts.push(sql);
        values.push(...more);
      };
      if (from) add('start_at >= ?', startOf(from));
      if (to) add('start_at < ?', startOf(addDays(to, 1)));
      if (args.status) add('status = ?', args.status);
      // Bookings are kept with the main version, whichever language the number comes from.
      if (args.thing) {
        const shown = await findPost(args.thing);
        add('post_id = ?', shown ? (await about(shown)).post.id : args.thing);
      }
      const search = String(args.search ?? '')
        .trim()
        .slice(0, 100)
        .toLowerCase();
      if (search) {
        const like = `%${search.replace(/[%_!]/g, '!$&')}%`;
        add("(LOWER(name) LIKE ? ESCAPE '!' OR LOWER(email) LIKE ? ESCAPE '!' OR phone LIKE ? ESCAPE '!')", like, like, like);
      }
      const where = parts.join(' AND ');
      const [{ n }] = await all<{ n: number }>(`SELECT COUNT(*) AS n FROM {bk_bookings} WHERE ${where}`, ...values);
      const [total, pages] = [Number(n), Math.ceil(Number(n) / PAGE)];
      const page = Math.min(Math.max(1, args.page ?? 1), Math.max(1, pages));
      const rows = await bookingsWhere(`${where} ORDER BY start_at, id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`, ...values);
      const known = await names();
      return { total, page, pages, timezone: zoneOf(), bookings: rows.map((one) => brief(one, known)) };
    },
  });
  api.addTool({
    name: 'one',
    title: 'Read a booking',
    description: 'One booking with the contact details of the customer, their answers and the number of the order that pays for it.',
    input: { properties: { id: number('Number of the booking') }, required: ['id'] },
    allowed,
    run: async (args) => {
      const one = await booking(args.id);
      return {
        ...brief(one, await names()),
        email: one.email,
        phone: one.phone,
        note: one.data.note,
        answers: one.data.answers ?? [],
        order: one.order_id === null ? null : Number(one.order_id),
        booked_at: one.created_at,
      };
    },
  });
  api.addTool({
    name: 'move',
    title: 'Move a visit',
    description:
      'Moves a visit to another free time and tells the customer. Only visits can be moved; a date of an event or a stay has to be cancelled and booked again.',
    writes: true,
    input: {
      properties: {
        id: number('Number of the booking'),
        start: string('New time in the time zone of the site, as in 2026-01-31T14:30'),
        person: number('Number of the person who is to do the visit; the present one is preferred when left out'),
      },
      required: ['id', 'start'],
    },
    allowed,
    run: async (args) => {
      const one = await booking(args.id);
      if (!/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(args.start)) throw new Error('Podaj nowy termin.');
      day(args.start.slice(0, 10), '');
      const at = moment(args.start, zoneOf());
      if (at <= Date.now()) throw new Error('Ten termin już minął.');
      return {
        before: local(one.start_at, zoneOf()),
        ...brief(await moveVisit(one, iso(at), 'shop', args.person || undefined), await names()),
      };
    },
  });
  api.addTool({
    name: 'cancel',
    title: 'Cancel a booking',
    description:
      'Calls a booking off for good and tells the customer. With "refund" the money paid for it is sent back; without it the money stays.',
    writes: true,
    destructive: true,
    input: {
      properties: {
        id: number('Number of the booking'),
        message: string('A word to the customer, added to the message in their language'),
        refund: { type: 'boolean', description: 'Give the money back; no when left out' },
      },
      required: ['id'],
    },
    allowed,
    run: async (args) => {
      const one = await booking(args.id);
      if (
        !(await callOff(
          one,
          String(args.message ?? '')
            .trim()
            .slice(0, 500),
          args.refund === true,
        ))
      )
        throw new Error('Tej rezerwacji nie da się odwołać.');
      return { ...brief((await findBooking(one.id))!, await names()), refund: args.refund === true && !!one.order_id };
    },
  });
}
