import { all, get, insert, run } from '@/core/db';
import { iso, MINUTE } from './time';

/** Time is divided into pieces of this many minutes. */
export const PIECE = 5;
export class Taken extends Error {
  constructor(text = 'Ten termin właśnie ktoś zajął. Wybierz inny.') {
    super(text);
  }
}
/** Names of the pieces of time between two moments for a person, a room or a thing. */
export function piecesOf(name: string, start: number, end: number): string[] {
  const list: string[] = [];
  for (let at = Math.floor(start / (PIECE * MINUTE)) * PIECE * MINUTE; at < end; at += PIECE * MINUTE)
    list.push(`${name}|${iso(at).slice(0, 16)}`);
  return list;
}
/**
 * Takes pieces for a booking. It has to run inside of a transaction: when one piece is taken, the
 * database refuses it and nothing of the booking stays. They go in order, so that two bookings
 * never wait for each other.
 */
export async function hold(slots: string[], booking: number | null, outside: number | null = null): Promise<void> {
  const list = [...new Set(slots)].sort();
  for (let at = 0; at < list.length; at += 200) {
    const part = list.slice(at, at + 200);
    // Asked first, so a full day is usually refused without an error of the database.
    if (await get(`SELECT 1 AS found FROM {bk_holds} WHERE slot IN (${part.map(() => '?').join(', ')}) LIMIT 1`, ...part))
      throw new Taken();
    try {
      await run(
        `INSERT INTO {bk_holds} (slot, booking_id, outside) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`,
        ...part.flatMap((slot) => [slot, booking, outside]),
      );
    } catch (error) {
      if (isDouble(error)) throw new Taken();
      throw error;
    }
  }
}
const isDouble = (error: unknown): boolean => {
  const { code, errcode, message } = error as { code?: string; errcode?: number; message?: string };
  return code === '23505' || code === 'ER_DUP_ENTRY' || errcode === 1555 || errcode === 2067 || /UNIQUE constraint/i.test(message ?? '');
};
export const letGo = async (booking: number): Promise<void> => {
  await run('DELETE FROM {bk_holds} WHERE booking_id = ?', booking);
};
/** Pieces already taken for these names in a stretch of time. */
export async function takenIn(names: string[], start: number, end: number): Promise<Set<string>> {
  const found = new Set<string>();
  for (const name of new Set(names))
    for (const { slot } of await all<{ slot: string }>(
      'SELECT slot FROM {bk_holds} WHERE slot >= ? AND slot < ?',
      `${name}|${iso(start).slice(0, 16)}`,
      `${name}|${iso(end).slice(0, 16)}`,
    ))
      found.add(slot);
  return found;
}
/** A row has to be there before the transaction that counts on it. */
export async function prepareCount(name: string): Promise<void> {
  if (!(await get('SELECT 1 AS found FROM {bk_counts} WHERE name = ?', name)))
    await insert('bk_counts', { name, used: 0 }).catch(() => undefined);
}
/** Takes places where more people come at once. */
export async function takePlaces(name: string, count: number, limit: number): Promise<void> {
  if (
    limit > 0
      ? !(await run('UPDATE {bk_counts} SET used = used + ? WHERE name = ? AND used + ? <= ?', count, name, count, limit)).changes
      : !(await run('UPDATE {bk_counts} SET used = used + ? WHERE name = ?', count, name)).changes
  )
    throw new Taken('Nie ma już tylu wolnych miejsc.');
}
export const givePlaces = async (name: string, count: number): Promise<void> => {
  await run('UPDATE {bk_counts} SET used = CASE WHEN used > ? THEN used - ? ELSE 0 END WHERE name = ?', count, count, name);
};
export async function usedOf(names: string[]): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  for (let at = 0; at < names.length; at += 300) {
    const part = names.slice(at, at + 300);
    for (const row of await all<{ name: string; used: number }>(
      `SELECT name, used FROM {bk_counts} WHERE name IN (${part.map(() => '?').join(', ')})`,
      ...part,
    ))
      found.set(row.name, Number(row.used));
  }
  return found;
}
