import { all } from '@/core/db';
import { csvLine } from '@/core/csv';
import { t } from '@/core/i18n';
import type { Post } from '@/core/posts';
import { blocksIn } from './blocks';
import { about, bookingsWhere, EVENT, eventOf, openHours, sources, STATUS, STAY, stayOf, zoneOf } from './model';
import { addDays, DAY, iso, local, MINUTE, moment, weekday } from './time';

export interface Occupancy {
  name: string;
  kind: 'person' | 'event' | 'stay';
  /** Hours, places or nights, whichever is sold. */ taken: number;
  /** Null when nobody counts how many there are. */ all: number | null;
  bookings: number;
}
/** Days of a report. A longer stretch than two years would only say less. */
export function rangeOf(params: URLSearchParams): [string, string] {
  const read = (name: string, fallback: string): string => {
    const value = params.get(name) ?? '';
    return /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : fallback;
  };
  const today = local(Date.now(), zoneOf()).slice(0, 10);
  const from = read('from', `${today.slice(0, 8)}01`);
  const to = [read('to', today), from].sort().at(-1)!;
  return [from, [to, addDays(from, 730)].sort()[0]];
}
/** How much of what could be booked was booked, for people, events and rooms. */
export async function occupancy(from: string, to: string): Promise<Occupancy[]> {
  const zone = zoneOf();
  const [first, last] = [moment(`${from}T00:00`, zone), moment(`${addDays(to, 1)}T00:00`, zone)];
  const rows = await bookingsWhere("status = 'confirmed' AND start_at < ? AND end_at > ?", iso(last), iso(first));
  const list: Occupancy[] = [];
  const opened = await openHours();
  const blocks = await blocksIn(first, last);
  for (const source of (await sources(false)).filter((one) => one.kind === 'person' && Number(one.active))) {
    const hours = Object.keys(source.data.hours).length ? source.data.hours : opened;
    let open = 0;
    for (let day = from; day <= to; day = addDays(day, 1)) {
      if (source.data.off.includes(day)) continue;
      for (const [start, end] of hours[weekday(day)] ?? []) {
        const at = (minutes: number): number =>
          minutes >= 1440
            ? moment(`${addDays(day, 1)}T00:00`, zone)
            : moment(`${day}T${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`, zone);
        const [begins, ends] = [at(start), at(end)];
        const shut = blocks
          .filter((one) => !one.source_id || one.source_id === source.id)
          .reduce((sum, one) => sum + Math.max(0, Math.min(ends, Date.parse(one.end_at)) - Math.max(begins, Date.parse(one.start_at))), 0);
        open += Math.max(0, ends - begins - shut);
      }
    }
    const mine = rows.filter((row) => row.kind === 'visit' && row.source_id === source.id);
    // People of one group share the same hour.
    const spans = new Map(mine.map((row) => [row.start_at, Date.parse(row.end_at) - Date.parse(row.start_at)]));
    list.push({
      name: source.name,
      kind: 'person',
      taken: Math.round(([...spans.values()].reduce((sum, one) => sum + one, 0) / MINUTE / 60) * 10) / 10,
      all: Math.round((open / MINUTE / 60) * 10) / 10,
      bookings: mine.length,
    });
  }
  const posts = await all<Post>("SELECT * FROM {posts} WHERE type IN (?, ?) AND status = 'publish' ORDER BY title", EVENT, STAY);
  const dates = await all<{ post_id: number; start_at: string }>(
    'SELECT post_id, start_at FROM {bk_dates} WHERE start_at >= ? AND start_at < ?',
    iso(first),
    iso(last),
  );
  for (const shown of posts) {
    const { post, fields } = await about(shown);
    if (post.id !== shown.id) continue;
    const mine = rows.filter((row) => row.post_id === post.id);
    if (post.type === STAY) {
      const { units } = stayOf(fields);
      const nights = Math.round((Date.parse(addDays(to, 1)) - Date.parse(from)) / DAY);
      const taken = mine.reduce((sum, row) => {
        const start = [local(row.start_at, zone).slice(0, 10), from].sort().at(-1)!;
        const end = [local(row.end_at, zone).slice(0, 10), addDays(to, 1)].sort()[0];
        return sum + Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / DAY));
      }, 0);
      list.push({ name: post.title, kind: 'stay', taken, all: units * nights, bookings: mine.length });
    } else {
      const days = dates.filter((row) => Number(row.post_id) === post.id).length;
      if (!days && !mine.length) continue;
      const seats = eventOf(fields)?.seats ?? 0;
      list.push({
        name: post.title,
        kind: 'event',
        taken: mine.reduce((sum, row) => sum + row.people, 0),
        all: seats ? seats * days : null,
        bookings: mine.length,
      });
    }
  }
  return list;
}
/** Bookings of a stretch of days for a spreadsheet. */
export async function bookingsCsv(params: URLSearchParams): Promise<string> {
  const zone = zoneOf();
  const [from, to] = rangeOf(params);
  const names = new Map((await sources(false)).map((one) => [one.id, one.name]));
  const rows = await bookingsWhere(
    'start_at >= ? AND start_at < ? ORDER BY start_at, id LIMIT 50000',
    iso(moment(`${from}T00:00`, zone)),
    iso(moment(`${addDays(to, 1)}T00:00`, zone)),
  );
  return [
    csvLine([
      t('Początek'),
      t('Koniec'),
      t('Co'),
      t('Bilet'),
      t('Pracownik'),
      t('Imię i nazwisko'),
      t('E-mail'),
      t('Telefon'),
      t('Osoby'),
      t('Obecni'),
      t('Cena'),
      t('Stan'),
      t('Karnet lub kod'),
      t('Odpowiedzi'),
      t('Uwagi'),
    ]),
    ...rows.map((one) =>
      csvLine([
        local(one.start_at, zone).replace('T', ' '),
        local(one.end_at, zone).replace('T', ' '),
        one.data.title,
        one.ticket,
        names.get(one.source_id ?? 0) ?? '',
        one.name,
        one.email,
        one.phone,
        String(one.people),
        String(Math.max(0, one.came)),
        (one.price / 100).toFixed(2),
        STATUS[one.status],
        one.data.used?.code ?? '',
        (one.data.answers ?? []).map(({ label, value }) => `${label}: ${value}`).join('; '),
        one.data.note ?? '',
      ]),
    ),
  ].join('');
}
