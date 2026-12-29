import { all, get, insert, now, run, transaction } from '@/core/db';
import { decrypt, encrypt, option } from '@/core/options';
import { fetchOutside } from '@/core/outside';
import { t } from '@/core/i18n';
import { sign, signedEquals, siteUrl } from '@/core/render';
import { hold } from './holds';
import { busyIn, type CalendarItem } from './ics';
import { addDays, DAY, iso, local } from './time';

/** Time taken out of the offer by the owner, and nights sold on other sites. */
export interface Block {
  id: number;
  source_id: number;
  post_id: number;
  unit: number;
  start_at: string;
  end_at: string;
  note: string;
}
export interface Room {
  id: number;
  post_id: number;
  unit: number;
  note: string;
  read_at: string | null;
}
/** Nights belong to a booking, or carry a negative number that says which block or calendar has taken them. */
const markOfBlock = (id: number): number => -(id * 2 + 1);
const markOfRoom = (id: number): number => -(id * 2);
export const nightOf = (post: number, unit: number, day: string): string => `n${post}#${unit}|${day}`;
const read = (row: any): Block => ({
  ...row,
  id: Number(row.id),
  source_id: Number(row.source_id),
  post_id: Number(row.post_id),
  unit: Number(row.unit),
});
/** Hours blocked between two moments, for people, rooms and equipment. */
export const blocksIn = async (from: number, to: number): Promise<Block[]> =>
  (
    await all('SELECT * FROM {x_booking_blocks} WHERE post_id = 0 AND end_at > ? AND start_at < ? ORDER BY start_at', iso(from), iso(to))
  ).map(read);
export const comingBlocks = async (): Promise<Block[]> =>
  (await all('SELECT * FROM {x_booking_blocks} WHERE end_at > ? ORDER BY start_at LIMIT 300', now())).map(read);
export async function blockHours(source: number, start: number, end: number, note: string): Promise<number> {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error('Koniec musi być po początku.');
  if (end - start > 366 * DAY) throw new Error('Jedna blokada może mieć najwyżej rok.');
  return insert('x_booking_blocks', {
    source_id: source,
    post_id: 0,
    unit: 0,
    start_at: iso(start),
    end_at: iso(end),
    note,
    created_at: now(),
  });
}
/** Takes nights of one room out of the offer. Nights somebody has booked are refused by the table that holds them. */
export async function blockNights(post: number, unit: number, from: string, to: string, note: string): Promise<number> {
  const nights: string[] = [];
  for (let day = from; day < to && nights.length < 400; day = addDays(day, 1)) nights.push(day);
  if (!nights.length || nights.length > 366) throw new Error('Wybierz dzień przyjazdu i wyjazdu.');
  return transaction(async () => {
    const id = await insert('x_booking_blocks', {
      source_id: 0,
      post_id: post,
      unit,
      start_at: `${from}T12:00:00.000Z`,
      end_at: `${to}T12:00:00.000Z`,
      note,
      created_at: now(),
    });
    await hold(
      nights.map((day) => nightOf(post, unit, day)),
      null,
      markOfBlock(id),
    );
    return id;
  });
}
export async function dropBlock(id: number): Promise<void> {
  await run('DELETE FROM {bk_holds} WHERE outside = ?', markOfBlock(id));
  await run('DELETE FROM {x_booking_blocks} WHERE id = ?', id);
}

export const rooms = async (): Promise<Room[]> =>
  (await all('SELECT id, post_id, unit, note, read_at FROM {x_booking_rooms} ORDER BY post_id, unit, id')).map((row) => ({
    ...(row as Room),
    id: Number(row.id),
    post_id: Number(row.post_id),
    unit: Number(row.unit),
  }));
export async function joinRoom(post: number, unit: number, address: string): Promise<number> {
  const url = address.trim().replace(/^webcal:/i, 'https:');
  if (!URL.canParse(url) || !url.startsWith('https://')) throw new Error('Wklej adres kalendarza zaczynający się od https.');
  const { body } = await fetchOutside(url, { limit: 10 * 1048576 });
  if (!body.toString('utf8').includes('BEGIN:VCALENDAR')) throw new Error('Pod tym adresem nie ma kalendarza.');
  return insert('x_booking_rooms', { post_id: post, unit, secret: encrypt(url), note: '', read_at: null, created_at: now() });
}
export async function dropRoom(id: number): Promise<void> {
  await run('DELETE FROM {bk_holds} WHERE outside = ?', markOfRoom(id));
  await run('DELETE FROM {x_booking_rooms} WHERE id = ?', id);
}
const AHEAD = 550;
const host = (): string => new URL(siteUrl('/')).hostname;
/** Nights taken in a calendar of another site. The day of leaving is free for the next guest. */
export function nightsIn(source: string): string[] {
  const zone = option('timezone');
  const nights = new Set<string>();
  // Nights this site has sold come back from some calendars, and they are held already.
  for (const span of busyIn(source, zone, Date.now() - DAY, Date.now() + AHEAD * DAY, `@${host()}`)) {
    const last = local(span.end, zone).slice(0, 10);
    for (let day = local(span.start, zone).slice(0, 10), turn = 0; day < last && turn < 800; day = addDays(day, 1), turn++) nights.add(day);
  }
  return [...nights].sort();
}
export interface Clash {
  room: Room;
  nights: string[];
}
/** Reads one calendar and holds its nights. Gives the nights that a guest of this site has as well. */
export async function readRoom(room: Room): Promise<{ taken: number; clash: string[] }> {
  const { secret } = (await get<{ secret: string }>('SELECT secret FROM {x_booking_rooms} WHERE id = ?', room.id))!;
  const { body } = await fetchOutside(decrypt(secret), { limit: 10 * 1048576 });
  return takeNights(room, body.toString('utf8'));
}
/** Makes the nights of a room the same as in the calendar just read. */
export async function takeNights(room: Room, text: string): Promise<{ taken: number; clash: string[] }> {
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('Pod tym adresem nie ma kalendarza.');
  const nights = nightsIn(text);
  const wanted = new Set(nights.map((day) => nightOf(room.post_id, room.unit, day)));
  const clash: string[] = [];
  await transaction(async () => {
    for (const { slot } of await all<{ slot: string }>('SELECT slot FROM {bk_holds} WHERE outside = ?', markOfRoom(room.id)))
      if (!wanted.delete(slot)) await run('DELETE FROM {bk_holds} WHERE slot = ? AND outside = ?', slot, markOfRoom(room.id));
    for (const slot of [...wanted].sort()) {
      const there = await get<{ booking_id: number | null }>('SELECT booking_id FROM {bk_holds} WHERE slot = ?', slot);
      if (there?.booking_id) clash.push(slot.split('|')[1]);
      if (!there) await run('INSERT INTO {bk_holds} (slot, booking_id, outside) VALUES (?, NULL, ?)', slot, markOfRoom(room.id));
    }
  });
  await run(
    'UPDATE {x_booking_rooms} SET read_at = ?, note = ? WHERE id = ?',
    now(),
    clash.length
      ? t('Podwójna rezerwacja w nocy: {list}. Odwołaj jedną z nich.', { list: clash.slice(0, 10).join(', ') }).slice(0, 480)
      : '',
    room.id,
  );
  return { taken: nights.length, clash };
}
export async function readRooms(): Promise<number> {
  let taken = 0;
  for (const room of await rooms())
    try {
      taken += (await readRoom(room)).taken;
    } catch (error) {
      await run('UPDATE {x_booking_rooms} SET note = ? WHERE id = ?', t((error as Error).message).slice(0, 480), room.id);
    }
  return taken;
}
/** Holds whose block or calendar is gone are let go. */
export async function sweepHolds(): Promise<void> {
  const live = new Set([
    ...(await all<{ id: number }>('SELECT id FROM {x_booking_blocks}')).map((row) => markOfBlock(Number(row.id))),
    ...(await all<{ id: number }>('SELECT id FROM {x_booking_rooms}')).map((row) => markOfRoom(Number(row.id))),
  ]);
  for (const { outside } of await all<{ outside: number }>('SELECT DISTINCT outside FROM {bk_holds} WHERE outside < 0'))
    if (!live.has(Number(outside))) await run('DELETE FROM {bk_holds} WHERE outside = ?', outside);
  await run('DELETE FROM {x_booking_blocks} WHERE end_at < ?', iso(Date.now() - 90 * DAY));
}
/** Secret address with nights of one room, for sites that sell it as well. */
export const roomMark = (post: number, unit: number): string => `${post}.${unit}.${sign(`booking-room:${post}:${unit}`)}`;
export const roomOf = (mark: string): { post: number; unit: number } | null => {
  const [post, unit, signature = ''] = mark.split('.');
  return signedEquals(`booking-room:${post}:${unit}`, signature) ? { post: Number(post), unit: Number(unit) } : null;
};
/** Nights sold or blocked here, without a word about the guest. Those read from other sites are left out, or two calendars would keep each other busy for ever. */
export async function roomItems(post: number, unit: number, title: string): Promise<CalendarItem[]> {
  const from = local(Date.now() - DAY, option('timezone')).slice(0, 10);
  const rows = await all<{ slot: string; booking_id: number | null; outside: number | null }>(
    'SELECT slot, booking_id, outside FROM {bk_holds} WHERE slot >= ? AND slot < ? ORDER BY slot',
    nightOf(post, unit, from),
    nightOf(post, unit, '9999'),
  );
  const items: (CalendarItem & { of: string })[] = [];
  for (const row of rows) {
    // Even numbers belong to calendars of other sites.
    if (row.outside !== null && Number(row.outside) % 2 === 0) continue;
    const day = row.slot.split('|')[1];
    const of = `${row.booking_id ?? ''}|${row.outside ?? ''}`;
    const last = items.at(-1);
    if (last?.of === of && last.end === day) last.end = addDays(day, 1);
    else items.push({ of, uid: `night-${post}-${unit}-${day}@${host()}`, start: day, end: addDays(day, 1), title, whole: true });
  }
  return items;
}
