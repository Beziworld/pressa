import { createHash } from 'node:crypto';
import { all, get, insert, json, now, run, transaction } from '@/core/db';
import { secret } from '@/core/fields';
import { mainLanguage, t } from '@/core/i18n';
import { decrypt, encrypt, option } from '@/core/options';
import { fetchOutside } from '@/core/outside';
import { findPost } from '@/core/posts';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { askService, Refused } from '../shop/links';
import { patiently } from '../shop/orders';
import { piecesOf } from './holds';
import { busyIn } from './ics';
import { about, bookingsWhere, findBooking, serviceOf, type Booking } from './model';
import { tellMeeting } from './tell';
import { DAY, iso, local, type Span } from './time';

type Settings = Record<string, any>;
export type CalendarKind = 'google' | 'outlook' | 'address';
export interface Calendar {
  id: number;
  source_id: number;
  kind: CalendarKind;
  secret: string;
  note: string;
  read_at: string | null;
}
interface Keys {
  access?: string;
  refresh?: string;
  until?: number;
  address?: string;
}
const settingsOf = (): Settings => option('plugin_booking', {});
const keysOf = (one: Calendar): Keys => json<Keys>(decrypt(one.secret) || '{}', {});
const keep = (id: number, keys: Keys): Promise<unknown> =>
  run('UPDATE {bk_calendars} SET secret = ? WHERE id = ?', encrypt(JSON.stringify(keys)), id);
export const calendars = (): Promise<Calendar[]> =>
  all('SELECT id, source_id, kind, secret, note, read_at FROM {bk_calendars} ORDER BY id');
export const NAMES: Record<CalendarKind, string> = { google: 'Google', outlook: 'Outlook', address: 'ICS' };
/** How far ahead calendars are read. */
const AHEAD = 120;

const PLACES = {
  google: {
    login: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/calendar.events',
    more: { access_type: 'offline', prompt: 'consent' },
  },
  outlook: {
    login: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access https://graph.microsoft.com/Calendars.ReadWrite',
    more: {},
  },
} as const;
type Online = keyof typeof PLACES;
const appOf = (kind: Online): { id: string; key: string } => {
  const settings = settingsOf();
  return { id: String(settings[`${kind}_id`] ?? '').trim(), key: secret(settings[`${kind}_secret`]).trim() };
};
export const canJoin = (kind: Online): boolean => {
  const { id, key } = appOf(kind);
  return !!(id && key);
};
export const backUrl = (kind: Online): string => siteUrl(`/pressa/booking/joined?by=${kind}`);
/** Address where the owner lets the site into a calendar. The mark says whose calendar it is and holds for a quarter of an hour. */
export function joinUrl(kind: Online, source: number): string {
  if (!canJoin(kind)) throw new Error('Najpierw wpisz identyfikator i sekret aplikacji w ustawieniach.');
  const until = Date.now() + 15 * 6e4;
  const place = PLACES[kind];
  return `${place.login}?${new URLSearchParams({ client_id: appOf(kind).id, redirect_uri: backUrl(kind), response_type: 'code', scope: place.scope, state: `${source}.${until}.${sign(`calendar:${kind}:${source}:${until}`)}`, ...place.more })}`;
}
export async function finishJoin(kind: Online, code: string, state: string): Promise<number> {
  const [source, until, mark = ''] = state.split('.');
  if (!(kind in PLACES) || !(Number(until) > Date.now()) || !signedEquals(`calendar:${kind}:${source}:${until}`, mark))
    throw new Error('Ten link już nie działa. Zacznij łączenie od nowa.');
  const { data } = await askService(NAMES[kind], PLACES[kind].token, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: backUrl(kind),
      client_id: appOf(kind).id,
      client_secret: appOf(kind).key,
    }),
  });
  if (!data?.refresh_token) throw new Error('Kalendarz nie dał stałego dostępu. Usuń zgodę na swoim koncie i połącz jeszcze raz.');
  await run('DELETE FROM {bk_calendars} WHERE source_id = ? AND kind = ?', Number(source), kind);
  return insert('bk_calendars', {
    source_id: Number(source),
    kind,
    secret: encrypt(
      JSON.stringify({
        access: data.access_token,
        refresh: data.refresh_token,
        until: Date.now() + (Number(data.expires_in) - 120) * 1000,
      }),
    ),
    busy: '[]',
    note: '',
    read_at: null,
    created_at: now(),
  });
}
export async function joinAddress(source: number, address: string): Promise<number> {
  const url = address.trim().replace(/^webcal:/i, 'https:');
  if (!URL.canParse(url) || !url.startsWith('https://')) throw new Error('Wklej adres kalendarza zaczynający się od https.');
  const { body } = await fetchOutside(url, { limit: 10 * 1048576 });
  if (!body.toString('utf8').includes('BEGIN:VCALENDAR')) throw new Error('Pod tym adresem nie ma kalendarza.');
  return insert('bk_calendars', {
    source_id: source,
    kind: 'address',
    secret: encrypt(JSON.stringify({ address: url })),
    busy: '[]',
    note: '',
    read_at: null,
    created_at: now(),
  });
}
async function token(one: Calendar): Promise<string> {
  const keys = keysOf(one);
  if (keys.access && Date.now() < (keys.until ?? 0)) return keys.access;
  const kind = one.kind as Online;
  const { data } = await askService(NAMES[kind], PLACES[kind].token, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: keys.refresh ?? '',
      client_id: appOf(kind).id,
      client_secret: appOf(kind).key,
    }),
  });
  // Microsoft gives a new key for refreshing now and then, Google does not.
  await keep(one.id, {
    ...keys,
    access: data.access_token,
    refresh: data.refresh_token ?? keys.refresh,
    until: Date.now() + (Number(data.expires_in) - 120) * 1000,
  });
  return data.access_token;
}
const ask = async (
  one: Calendar,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; data: any }> =>
  askService(NAMES[one.kind], url, {
    method,
    headers: { authorization: `Bearer ${await token(one)}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
const GOOGLE = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const GRAPH = 'https://graph.microsoft.com/v1.0/me';
const siteMark = (): string => createHash('sha256').update(siteUrl('/')).digest('hex').slice(0, 12);

/** What is taken in a calendar elsewhere, without events this site has put there itself. */
async function busyOf(one: Calendar): Promise<Span[]> {
  const [from, to] = [Date.now() - DAY, Date.now() + AHEAD * DAY];
  if (one.kind === 'address') {
    const { body } = await fetchOutside(keysOf(one).address!, { limit: 10 * 1048576 });
    return busyIn(body.toString('utf8'), option('timezone'), from, to);
  }
  const busy: Span[] = [];
  const own = new Set(
    (await all<{ outside_id: string }>('SELECT outside_id FROM {bk_sent} WHERE calendar_id = ?', one.id)).map((row) => row.outside_id),
  );
  if (one.kind === 'google') {
    for (let page = '', turn = 0; turn < 20; turn++) {
      const { data } = await ask(
        one,
        'GET',
        `${GOOGLE}?${new URLSearchParams({ timeMin: iso(from), timeMax: iso(to), singleEvents: 'true', maxResults: '2500', ...(page ? { pageToken: page } : {}) })}`,
      );
      for (const event of data?.items ?? []) {
        if (
          event.status === 'cancelled' ||
          event.transparency === 'transparent' ||
          own.has(event.id) ||
          event.extendedProperties?.private?.pressa === siteMark() ||
          event.attendees?.some((person: any) => person.self && person.responseStatus === 'declined')
        )
          continue;
        const read = (at: any): number => (at?.dateTime ? Date.parse(at.dateTime) : midnight(String(at?.date ?? '')));
        const [start, end] = [read(event.start), read(event.end)];
        if (end > start) busy.push({ start, end });
      }
      page = data?.nextPageToken ?? '';
      if (!page) break;
    }
    return busy;
  }
  for (
    let url = `${GRAPH}/calendarView?${new URLSearchParams({ startDateTime: iso(from), endDateTime: iso(to), $select: 'id,start,end,showAs,isCancelled', $top: '500' })}`,
      turn = 0;
    url && turn < 40;
    turn++
  ) {
    const { data } = await ask(one, 'GET', url, undefined, { prefer: 'outlook.timezone="UTC"' });
    for (const event of data?.value ?? [])
      if (!event.isCancelled && event.showAs !== 'free' && !own.has(event.id)) {
        const [start, end] = [event.start, event.end].map((at: any) => Date.parse(`${String(at?.dateTime ?? '').slice(0, 19)}Z`));
        if (end > start) busy.push({ start, end });
      }
    // The next page may only be on the same server.
    url = String(data?.['@odata.nextLink'] ?? '').startsWith('https://graph.microsoft.com/') ? data['@odata.nextLink'] : '';
  }
  return busy;
}
const midnight = (day: string): number => {
  const zone = option('timezone');
  const at = Date.parse(`${day}T00:00:00Z`);
  return at - (Date.parse(`${local(at, zone)}:00Z`) - at);
};
/** Reads one calendar and takes the same time here. A visit booked earlier stays; it only wins the piece it has. */
export async function readCalendar(one: Calendar): Promise<number> {
  const busy = (await busyOf(one)).filter((span) => span.end > Date.now() - DAY);
  const wanted = new Set(
    busy.slice(0, 3000).flatMap((span) => piecesOf(`s${one.source_id}`, span.start, Math.min(span.end, span.start + 40 * DAY))),
  );
  await patiently(() =>
    transaction(async () => {
      for (const { slot } of await all<{ slot: string }>('SELECT slot FROM {bk_holds} WHERE outside = ?', one.id))
        if (!wanted.delete(slot)) await run('DELETE FROM {bk_holds} WHERE slot = ? AND outside = ?', slot, one.id);
      const list = [...wanted].sort();
      for (let at = 0; at < list.length; at += 200) {
        const part = list.slice(at, at + 200);
        const there = new Set(
          (await all<{ slot: string }>(`SELECT slot FROM {bk_holds} WHERE slot IN (${part.map(() => '?').join(', ')})`, ...part)).map(
            (row) => row.slot,
          ),
        );
        const fresh = part.filter((slot) => !there.has(slot));
        if (fresh.length)
          await run(
            `INSERT INTO {bk_holds} (slot, booking_id, outside) VALUES ${fresh.map(() => '(?, NULL, ?)').join(', ')}`,
            ...fresh.flatMap((slot) => [slot, one.id]),
          );
      }
      await run("UPDATE {bk_calendars} SET read_at = ?, note = '' WHERE id = ?", now(), one.id);
    }),
  );
  return busy.length;
}
export async function dropCalendar(id: number): Promise<void> {
  await run('DELETE FROM {bk_holds} WHERE outside = ?', id);
  await run('DELETE FROM {bk_calendars} WHERE id = ?', id);
}

const markOfEvent = (one: Booking): string =>
  createHash('sha256')
    .update(JSON.stringify([one.start_at, one.end_at, one.name, one.phone, one.people, one.data.title, one.data.note]))
    .digest('hex')
    .slice(0, 16);
/** Address of a meeting in an event, as Google and Microsoft write it. */
const meetingIn = (event: any): string => {
  const found = [
    event?.hangoutLink,
    event?.conferenceData?.entryPoints?.find((one: any) => one?.entryPointType === 'video')?.uri,
    event?.onlineMeeting?.joinUrl,
  ].find((one) => typeof one === 'string' && one.startsWith('https://'));
  return found ?? '';
};
/** How many times a calendar is asked for an address before the owner is told that it gives none. */
const ASKS = 5;
async function wantsMeeting(one: Calendar, booking: Booking, known: Map<number, string>): Promise<boolean> {
  if (booking.data.meet || (booking.data.asked ?? 0) >= ASKS) return false;
  if (!known.has(booking.post_id)) {
    const post = await findPost(booking.post_id);
    known.set(booking.post_id, post ? serviceOf((await about(post)).fields).meet : '');
  }
  return known.get(booking.post_id) === one.kind;
}
/** Writes down the address the calendar gave and sends it to the customer, or counts one more question without an answer. */
async function keepMeeting(id: number, address: string): Promise<void> {
  const booking = await findBooking(id);
  if (!booking || booking.data.meet) return;
  const asked = (booking.data.asked ?? 0) + 1;
  await run(
    'UPDATE {bk_bookings} SET data = ? WHERE id = ?',
    JSON.stringify({ ...booking.data, ...(address ? { meet: address } : { asked }) }),
    id,
  );
  if (address) await tellMeeting((await findBooking(id))!);
  else if (asked >= ASKS) throw new Error('Ten kalendarz nie daje linków do spotkań. Teams wymaga konta firmowego Microsoft 365.');
}
/** Puts visits into the calendar of their person, changes them and takes them away. */
async function sendTo(one: Calendar): Promise<number> {
  const rows = await bookingsWhere(
    "kind = 'visit' AND source_id = ? AND status = 'confirmed' AND end_at > ? ORDER BY start_at LIMIT 500",
    one.source_id,
    now(),
  );
  const sent = new Map(
    (
      await all<{ id: number; booking_id: number; outside_id: string; mark: string }>(
        'SELECT * FROM {bk_sent} WHERE calendar_id = ?',
        one.id,
      )
    ).map((row) => [Number(row.booking_id), row]),
  );
  let done = 0;
  const meets = new Map<number, string>();
  for (const booking of rows) {
    const known = sent.get(booking.id);
    sent.delete(booking.id);
    const mark = markOfEvent(booking);
    const meet = await wantsMeeting(one, booking, meets);
    if (known?.mark === mark && !meet) continue;
    let made: any = null;
    const title = `${booking.data.title}: ${booking.name}`;
    const about = [
      booking.phone,
      booking.email,
      booking.people > 1 ? t('Osoby: {count}', { count: booking.people }, mainLanguage()) : '',
      ...(booking.data.answers ?? []).map(({ label, value }) => `${label}: ${value}`),
      booking.data.note,
    ]
      .filter(Boolean)
      .join('\n');
    let outside = known?.outside_id ?? '';
    if (one.kind === 'google') {
      const event = {
        summary: title,
        description: about,
        start: { dateTime: booking.start_at },
        end: { dateTime: booking.end_at },
        extendedProperties: { private: { pressa: siteMark() } },
        status: 'confirmed',
      };
      // The name of the event comes from the booking, so sending it twice can never make two.
      outside ||= `pressa${siteMark()}${booking.id}`;
      const wish = meet
        ? { conferenceData: { createRequest: { requestId: `${outside}m`, conferenceSolutionKey: { type: 'hangoutsMeet' } } } }
        : {};
      const more = meet ? '?conferenceDataVersion=1' : '';
      const change = async (): Promise<any> => {
        // A meeting is made a moment after it was asked for, so the event is looked at before asking again.
        const there = meet ? (await ask(one, 'GET', `${GOOGLE}/${outside}`)).data : null;
        const has = !!there?.conferenceData;
        if (meetingIn(there) && known?.mark === mark) return there;
        return (await ask(one, 'PUT', `${GOOGLE}/${outside}${has ? '' : more}`, { ...event, ...(has ? {} : wish) })).data ?? there;
      };
      made = known
        ? await change()
        : await ask(one, 'POST', `${GOOGLE}${more}`, { ...event, ...wish, id: outside }).then(
            ({ data }) => data,
            async (error) => {
              if (!(error instanceof Refused) || !error.message.includes('409')) throw error;
              return change();
            },
          );
    } else {
      const event = {
        subject: title,
        body: { contentType: 'text', content: about },
        start: { dateTime: booking.start_at.slice(0, 19), timeZone: 'UTC' },
        end: { dateTime: booking.end_at.slice(0, 19), timeZone: 'UTC' },
        ...(meet ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' } : {}),
      };
      made = known
        ? (await ask(one, 'PATCH', `${GRAPH}/events/${encodeURIComponent(outside)}`, event)).data
        : (await ask(one, 'POST', `${GRAPH}/events`, { ...event, transactionId: `pressa-${siteMark()}-${booking.id}` })).data;
      if (!known) outside = String(made?.id ?? '');
    }
    if (known) await run('UPDATE {bk_sent} SET mark = ? WHERE id = ?', mark, known.id);
    else await insert('bk_sent', { booking_id: booking.id, calendar_id: one.id, outside_id: outside, mark });
    if (meet) await keepMeeting(booking.id, meetingIn(made));
    done++;
  }
  for (const gone of sent.values()) {
    const booking = await get<{ end_at: string; status: string; source_id: number }>(
      'SELECT end_at, status, source_id FROM {bk_bookings} WHERE id = ?',
      gone.booking_id,
    );
    // What has already been stays in the calendar as it was.
    if (booking?.status === 'confirmed' && booking.end_at <= now() && Number(booking.source_id) === one.source_id) continue;
    await ask(
      one,
      'DELETE',
      one.kind === 'google' ? `${GOOGLE}/${gone.outside_id}` : `${GRAPH}/events/${encodeURIComponent(gone.outside_id)}`,
    ).catch((error) => {
      if (!(error instanceof Refused) || !/\b(404|410)\b/.test(error.message)) throw error;
    });
    await run('DELETE FROM {bk_sent} WHERE id = ?', gone.id);
    done++;
  }
  return done;
}
/** One calendar is written to by one work at a time, so a visit never gets in twice. */
let line: Promise<unknown> = Promise.resolve();
const inLine = <T>(work: () => Promise<T>): Promise<T> => {
  const next = line.then(work, work);
  line = next.catch(() => undefined);
  return next;
};
/** Puts a visit that takes place online into the calendar at once, so its address does not wait for the next round. */
export async function sendNow(booking: Booking): Promise<void> {
  if (booking.kind !== 'visit' || !booking.source_id) return;
  for (const one of await calendars())
    if (one.source_id === booking.source_id && one.kind !== 'address' && (await wantsMeeting(one, booking, new Map())))
      await inLine(() => sendTo(one));
}
/** Reads and writes every calendar. One that does not answer does not stop the others. */
export async function syncCalendars(): Promise<number> {
  let done = 0;
  for (const one of await calendars()) {
    try {
      if (one.kind !== 'address') done += await inLine(() => sendTo(one));
      await readCalendar(one);
    } catch (error) {
      await run('UPDATE {bk_calendars} SET note = ? WHERE id = ?', t((error as Error).message).slice(0, 480), one.id);
    }
  }
  return done;
}
/** Secret address of the calendar of a person, for a phone. */
export const feedMark = (source: number): string => `${source}.${sign(`booking-feed:${source}`)}`;
export const feedOf = (mark: string): number => {
  const [id, signature = ''] = mark.split('.');
  return signedEquals(`booking-feed:${id}`, signature) ? Number(id) : 0;
};
