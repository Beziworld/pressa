import { writeWholeSync } from '@/core/whole-file';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { all, count, dataDir, get, insert, json, now, run } from '@/core/db';
import { checkContent, scanFile } from '@/core/file-check';
import { labels } from '@/core/i18n';
import { MIME } from '@/core/media';
import { option } from '@/core/options';
import { sign, signedEquals } from '@/core/render';

export const ARTICLE = 'pomoc';
export const CHANGE = 'zmiana';
export const TOPIC = 'temat';
export const VERSION = 'wersja';
export const settingsOf = (): Record<string, any> => option('plugin_support', {});

export type Status = 'new' | 'open' | 'waiting' | 'solved' | 'spam';
export const STATUS: Record<Status, string> = labels({
  new: 'Nowe',
  open: 'W toku',
  waiting: 'Czeka na klienta',
  solved: 'Załatwione',
  spam: 'Spam',
});
export interface Ticket {
  id: number;
  make_key: string;
  subject: string;
  name: string;
  email: string;
  user_id: number | null;
  status: Status;
  urgent: number;
  assignee_id: number | null;
  topic: string;
  language: string;
  origin: 'form' | 'mail' | 'panel';
  rating: number | null;
  created_at: string;
  updated_at: string;
  answered_at: string | null;
}
/** Notes are for the staff only. */
export type Kind = 'customer' | 'staff' | 'note';
export interface Kept {
  name: string;
  file: string;
  bytes: number;
}
export interface Entry {
  id: number;
  ticket_id: number;
  kind: Kind;
  author: string;
  user_id: number | null;
  text: string;
  files: Kept[];
  outside_id: string | null;
  created_at: string;
}
export const entryOf = (row: any): Entry => ({ ...row, files: json(row.files, []) });
export const findTicket = async (id: number): Promise<Ticket | null> =>
  (await get<Ticket>('SELECT * FROM {hd_tickets} WHERE id = ?', id)) ?? null;
export const entriesOf = async (ticket: number, notes: boolean): Promise<Entry[]> =>
  (await all(`SELECT * FROM {hd_messages} WHERE ticket_id = ? ${notes ? '' : "AND kind <> 'note'"} ORDER BY id`, ticket)).map(entryOf);

/** The link of a customer. It opens this one request and nothing else. */
export const markOf = (id: number): string => `${id}.${sign(`ticket:${id}`)}`;
export const ticketBy = async (mark: string): Promise<Ticket | null> => {
  const [id, own = ''] = mark.split('.');
  return signedEquals(`ticket:${id}`, own) ? findTicket(Number(id)) : null;
};
/** Short sign for the subject of a letter. A person who guesses numbers does not get into other people's requests. */
export const tagOf = (id: number): string =>
  `[#${id}-${Buffer.from(sign(`ticket-mail:${id}`))
    .toString('hex')
    .slice(0, 10)}]`;
export const idFromTag = (subject: string): number => {
  const found = /\[#(\d{1,9})-([0-9a-f]{10})\]/i.exec(subject);
  return found && tagOf(Number(found[1])).toLowerCase() === found[0].toLowerCase() ? Number(found[1]) : 0;
};

const FILES = /\.(pdf|docx?|odt|xlsx?|ods|csv|txt|log|zip|jpe?g|png|webp|gif|mp4)$/i;
const folder = (): string => {
  const place = dataDir('uploads', 'private', 'support');
  if (!existsSync(place)) mkdirSync(place, { recursive: true, mode: 0o700 });
  return place;
};
/** Keeps an attachment where the web server never looks. What does not fit is left out, so a letter with an odd file still gets through. */
export async function keepFile(name: string, bytes: Buffer): Promise<Kept | null> {
  if (!FILES.test(name) || !bytes.length || bytes.length > 15 * 1048576) return null;
  const extension = path.extname(name).toLowerCase();
  try {
    const mime = (MIME as Record<string, string>)[extension.slice(1)];
    if (mime) checkContent(bytes, mime);
    await scanFile(bytes);
  } catch {
    return null;
  }
  const file = `${randomUUID()}${extension}`;
  writeWholeSync(path.join(folder(), file), bytes, 0o600);
  return { name: name.replace(/[\\/\u0000-\u001f"<>]/g, '_').slice(-150), file, bytes: bytes.length };
}
const OWN = /^[\da-f-]{36}\.\w{1,5}$/;
export const readKept = (file: string): Buffer | null =>
  OWN.test(file) && existsSync(path.join(folder(), file)) ? readFileSync(path.join(folder(), file)) : null;
const dropKept = (files: Kept[]): void => {
  for (const { file } of files) if (OWN.test(file)) rmSync(path.join(folder(), file), { force: true });
};

export interface Opening {
  key: string;
  subject: string;
  name: string;
  email: string;
  userId?: number | null;
  topic?: string;
  language: string;
  origin: Ticket['origin'];
  urgent?: boolean;
  spam?: boolean;
  text: string;
  files?: Kept[];
  outside?: string | null;
  /** The first message comes from the staff, who write on behalf of somebody. */ by?: { id: number; name: string };
}
/** Opens a request. The same key gives the same one, so a form sent twice makes no copy. */
export async function openTicket(one: Opening): Promise<{ ticket: Ticket; fresh: boolean }> {
  const known = await get<Ticket>('SELECT * FROM {hd_tickets} WHERE make_key = ?', one.key);
  if (known) return { ticket: known, fresh: false };
  try {
    const id = await insert('hd_tickets', {
      make_key: one.key,
      subject: one.subject.slice(0, 190),
      name: one.name.slice(0, 190),
      email: one.email,
      user_id: one.userId ?? null,
      status: one.spam ? 'spam' : 'new',
      urgent: Number(!!one.urgent),
      assignee_id: null,
      topic: (one.topic ?? '').slice(0, 190),
      language: one.language,
      origin: one.origin,
      rating: null,
      created_at: now(),
      updated_at: now(),
      answered_at: null,
    });
    await insert('hd_messages', {
      ticket_id: id,
      kind: 'customer',
      author: one.name.slice(0, 190),
      user_id: one.by?.id ?? null,
      text: one.text.slice(0, 60_000),
      files: JSON.stringify(one.files ?? []),
      outside_id: one.outside ?? null,
      created_at: now(),
    });
    return { ticket: (await findTicket(id))!, fresh: true };
  } catch (error) {
    const other = await get<Ticket>('SELECT * FROM {hd_tickets} WHERE make_key = ?', one.key);
    if (other) return { ticket: other, fresh: false };
    throw error;
  }
}
export interface Adding {
  kind: Kind;
  author: string;
  userId?: number | null;
  text: string;
  files?: Kept[];
  outside?: string | null;
}
/** Adds a message and moves the request on: an answer waits for the customer, and a word from the customer wakes it up. */
export async function addEntry(ticket: Ticket, one: Adding, next?: Status): Promise<number> {
  const id = await insert('hd_messages', {
    ticket_id: ticket.id,
    kind: one.kind,
    author: one.author.slice(0, 190),
    user_id: one.userId ?? null,
    text: one.text.slice(0, 60_000),
    files: JSON.stringify(one.files ?? []),
    outside_id: one.outside ?? null,
    created_at: now(),
  });
  if (one.kind === 'note') {
    await run('UPDATE {hd_tickets} SET updated_at = ? WHERE id = ?', now(), ticket.id);
    return id;
  }
  const status = next ?? (one.kind === 'staff' ? 'waiting' : ticket.status === 'new' || ticket.status === 'spam' ? ticket.status : 'open');
  await run(
    `UPDATE {hd_tickets} SET status = ?, updated_at = ?${one.kind === 'staff' ? ', answered_at = COALESCE(answered_at, ?), assignee_id = COALESCE(assignee_id, ?)' : ''} WHERE id = ?`,
    status,
    now(),
    ...(one.kind === 'staff' ? [now(), one.userId ?? null] : []),
    ticket.id,
  );
  return id;
}
/** Questions nobody has come back to are closed, so the list shows what still has to be done. */
export async function closeOld(days: number): Promise<number> {
  return days > 0
    ? (
        await run(
          "UPDATE {hd_tickets} SET status = 'solved' WHERE status = 'waiting' AND updated_at < ?",
          new Date(Date.now() - days * 864e5).toISOString(),
        )
      ).changes
    : 0;
}
export async function dropTicket(id: number): Promise<void> {
  for (const entry of await entriesOf(id, true)) dropKept(entry.files);
  await run('DELETE FROM {hd_tickets} WHERE id = ?', id);
}
export async function pruneSpam(): Promise<number> {
  const rows = await all(
    "SELECT id FROM {hd_tickets} WHERE status = 'spam' AND updated_at < ?",
    new Date(Date.now() - 30 * 864e5).toISOString(),
  );
  for (const row of rows) await dropTicket(row.id);
  return rows.length;
}
export const waitingCount = (): Promise<number> => count("SELECT COUNT(*) FROM {hd_tickets} WHERE status IN ('new', 'open')");
/** Middle time to the first answer, in minutes, over the last thirty days. */
export async function answerTime(): Promise<number | null> {
  const times = (
    await all(
      'SELECT created_at, answered_at FROM {hd_tickets} WHERE answered_at IS NOT NULL AND created_at > ?',
      new Date(Date.now() - 30 * 864e5).toISOString(),
    )
  )
    .map((row) => Date.parse(row.answered_at) - Date.parse(row.created_at))
    .sort((a, b) => a - b);
  return times.length ? Math.round(times[Math.floor(times.length / 2)] / 6e4) : null;
}

/* State of services */
export type State = 'looking' | 'found' | 'watching' | 'solved';
export const STATE: Record<State, string> = labels({
  looking: 'Sprawdzamy',
  found: 'Znamy przyczynę',
  watching: 'Naprawione, obserwujemy',
  solved: 'Rozwiązane',
});
export type Impact = 'planned' | 'slow' | 'part' | 'down';
export const IMPACT: Record<Impact, string> = labels({
  planned: 'Planowane prace',
  slow: 'Działa wolniej',
  part: 'Działa częściowo',
  down: 'Nie działa',
});
export interface Incident {
  id: number;
  title: string;
  state: State;
  impact: Impact;
  services: string[];
  updates: { at: string; state: State; text: string }[];
  started_at: string;
  ended_at: string | null;
}
export const incidentOf = (row: any): Incident => ({ ...row, services: json(row.services, []), updates: json(row.updates, []) });
export interface Service {
  name: string;
  url: string;
}
export const servicesOf = (): Service[] =>
  (Array.isArray(settingsOf().services) ? settingsOf().services : [])
    .filter((row: any) => String(row?.name ?? '').trim())
    .map((row: any) => ({ name: String(row.name).trim().slice(0, 80), url: String(row.url ?? '').trim() }));
export async function noteCheck(service: string, good: boolean, day = now().slice(0, 10)): Promise<void> {
  const add = async (): Promise<number> =>
    (
      await run(
        `UPDATE {hd_checks} SET good = good + ?, bad = bad + ?, failing = ${good ? '0' : 'failing + 1'} WHERE service = ? AND day = ?`,
        Number(good),
        Number(!good),
        service,
        day,
      )
    ).changes;
  if (await add()) return;
  // A day begins with what the last one ended with, so a failure does not disappear at midnight.
  const before = await get('SELECT failing FROM {hd_checks} WHERE service = ? ORDER BY day DESC LIMIT 1', service);
  await insert('hd_checks', { service, day, good: 0, bad: 0, failing: Number(before?.failing ?? 0) }).catch(() => undefined);
  await add();
}
export interface Health {
  name: string;
  state: Impact | 'ok';
  days: { day: string; share: number | null }[];
  share: number | null;
}
export async function health(): Promise<{ services: Health[]; incidents: Incident[] }> {
  const from = new Date(Date.now() - 89 * 864e5).toISOString().slice(0, 10);
  const checks = await all('SELECT * FROM {hd_checks} WHERE day >= ?', from);
  const incidents = (
    await all(
      'SELECT * FROM {hd_incidents} WHERE ended_at IS NULL OR started_at > ? ORDER BY CASE WHEN ended_at IS NULL THEN 0 ELSE 1 END, started_at DESC LIMIT 50',
      new Date(Date.now() - 30 * 864e5).toISOString(),
    )
  ).map(incidentOf);
  const order: (Impact | 'ok')[] = ['ok', 'planned', 'slow', 'part', 'down'];
  return {
    incidents,
    services: servicesOf().map((service) => {
      const own = checks.filter((row) => row.service === service.name);
      const latest = [...own].sort((a, b) => String(b.day).localeCompare(String(a.day)))[0];
      const said = incidents
        .filter((one) => !one.ended_at && Date.parse(one.started_at) <= Date.now() && one.services.includes(service.name))
        .map((one): Impact => one.impact);
      // One failed question may be a slip of the network, and two in a row are not.
      const state = [...said, ...(Number(latest?.failing ?? 0) > 1 ? ['down' as const] : [])].reduce<Impact | 'ok'>(
        (worst, one) => (order.indexOf(one) > order.indexOf(worst) ? one : worst),
        'ok',
      );
      const days = Array.from({ length: 90 }, (_, index) => {
        const day = new Date(Date.parse(`${from}T12:00:00Z`) + index * 864e5).toISOString().slice(0, 10);
        const row = own.find((item) => item.day === day);
        const total = row ? Number(row.good) + Number(row.bad) : 0;
        return { day, share: total ? Number(row!.good) / total : null };
      });
      const [good, bad] = [own.reduce((sum, row) => sum + Number(row.good), 0), own.reduce((sum, row) => sum + Number(row.bad), 0)];
      return { name: service.name, state, days, share: good + bad ? good / (good + bad) : null };
    }),
  };
}
