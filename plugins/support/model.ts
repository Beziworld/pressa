import { writeWholeSync } from '@/core/whole-file';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { TableDefinition } from '@/box/package';
import { all, count, dataDir, get, insert, json, now, run } from '@/core/db';
import { checkContent, scanFile } from '@/core/file-check';
import { labels, t } from '@/core/i18n';
import { MIME } from '@/core/media';
import { option } from '@/core/options';
import { sign, signedEquals } from '@/core/render';
import { noteHeld } from '@/core/spam';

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
/** Importance as the number kept with a request; the first two above zero are what a plain mark of urgency gave. */
export const PRIORITY: Record<string, string> = labels({ '-1': 'Niski', '0': 'Zwykły', '1': 'Pilny', '2': 'Krytyczny' });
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
  (await all(`SELECT * FROM {hd_messages} WHERE ticket_id = ? ${notes ? '' : "AND kind <> 'note'"} ORDER BY created_at, id`, ticket)).map(
    entryOf,
  );

/* What a request carries besides its row in the core table */
export const TABLES: Record<string, TableDefinition> = {
  extra: {
    columns: {
      ticket: 'int',
      tags: 'text',
      waiting_at: 'date',
      due_at: 'date',
      warned: 'bool',
      untold: 'bool',
      merged_into: 'int',
      opinion: 'long',
      rated_at: 'date',
    },
    index: ['ticket', 'due_at'],
  },
  watchers: {
    columns: { email: 'text', language: 'text', confirmed_at: 'date', created_at: 'date' },
    index: ['email'],
  },
  typing: { columns: { ticket: 'int', user_id: 'int', name: 'text', at: 'date' }, index: ['ticket'] },
};
export interface Extra {
  tags: string[];
  /** Since when the customer has been waiting. */ waiting_at: string | null;
  due_at: string | null;
  warned: boolean;
  /** Held as spam before anybody heard about it. */ untold: boolean;
  merged_into: number | null;
  opinion: string;
}
/** The only row of a request in the table of extras, also when two processes made one at the same moment. */
export const EXTRA = 'LEFT JOIN {x_support_extra} x ON x.id = (SELECT MIN(y.id) FROM {x_support_extra} y WHERE y.ticket = k.id)';
export const tagsOf = (text: unknown): string[] =>
  String(text ?? '')
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
/** Tags as they are kept: with a comma on both sides of each, so one can be found without its longer relatives. */
export const tagText = (tags: string): string => {
  const list = [...new Set(tagsOf(tags.toLowerCase().replace(/\s+/g, ' ')))].map((tag) => tag.slice(0, 40)).slice(0, 10);
  return list.length ? `,${list.join(',')},` : '';
};
export async function extraOf(ticket: number): Promise<Extra> {
  const row = await get('SELECT * FROM {x_support_extra} WHERE ticket = ? ORDER BY id LIMIT 1', ticket);
  return {
    tags: tagsOf(row?.tags),
    waiting_at: row?.waiting_at ?? null,
    due_at: row?.due_at ?? null,
    warned: !!Number(row?.warned),
    untold: !!Number(row?.untold),
    merged_into: Number(row?.merged_into) || null,
    opinion: row?.opinion ?? '',
  };
}
export async function noteExtra(ticket: number, values: Record<string, string | number | null>): Promise<void> {
  const { changes } = await run(
    `UPDATE {x_support_extra} SET ${Object.keys(values)
      .map((name) => `${name} = ?`)
      .join(', ')} WHERE ticket = ?`,
    ...Object.values(values),
    ticket,
  );
  // MariaDB counts only rows that are different afterwards.
  if (!changes && !(await get('SELECT id FROM {x_support_extra} WHERE ticket = ? LIMIT 1', ticket)))
    await insert('x_support_extra', { ticket, ...values });
}
const isWeekend = (at: number): boolean =>
  ['Sat', 'Sun'].includes(new Date(at).toLocaleDateString('en-GB', { weekday: 'short', timeZone: option('timezone') }));
/** Until when somebody should answer; null when the owner has set no time for this importance. */
export function dueFrom(since: string, urgent: number): string | null {
  const settings = settingsOf();
  const plain = Number(settings.answer_hours) || 0;
  const pressing = Number(settings.answer_urgent) || plain;
  const most = urgent >= 2 ? Number(settings.answer_critical) || pressing : urgent === 1 ? pressing : plain;
  if (most <= 0) return null;
  let at = Date.parse(since);
  if (!settings.answer_weekdays) return new Date(at + most * 36e5).toISOString();
  for (let left = Math.min(2000, most); left > 0; at += 36e5) if (!isWeekend(at)) left -= 1;
  return new Date(at).toISOString();
}
/** Starts the clock of a request, or stops it once the customer has got an answer. */
export async function setClock(ticket: Pick<Ticket, 'id' | 'urgent'>, since: string | null): Promise<void> {
  await noteExtra(ticket.id, { waiting_at: since, due_at: since ? dueFrom(since, Number(ticket.urgent)) : null, warned: 0 });
}
/** The request that holds the talk now: one that was joined to another leads there. */
export async function currentTicket(ticket: Ticket | null): Promise<Ticket | null> {
  for (let step = 0; ticket && step < 20; step++) {
    const { merged_into } = await extraOf(ticket.id);
    if (!merged_into) return ticket;
    ticket = await findTicket(merged_into);
  }
  return ticket;
}
/**
 * Joins one request to another. Both have to belong to the same person, because everybody with a
 * link to the request reads the whole talk. The empty one stays, so its links and letters still work.
 */
export async function mergeTickets(from: Ticket, into: Ticket): Promise<void> {
  if (from.id === into.id) throw new Error('Wybierz dwa różne zgłoszenia.');
  if (from.email.toLowerCase() !== into.email.toLowerCase())
    throw new Error('Można połączyć tylko zgłoszenia tej samej osoby, bo widzi ona całą rozmowę.');
  if (from.status === 'spam' || into.status === 'spam') throw new Error('Nie można łączyć zgłoszeń ze spamu.');
  const [mine, other] = [await extraOf(from.id), await extraOf(into.id)];
  if (mine.merged_into || other.merged_into) throw new Error('To zgłoszenie jest już połączone z innym.');
  await noteExtra(from.id, { merged_into: into.id, waiting_at: null, due_at: null, warned: 0 });
  await run('UPDATE {hd_messages} SET ticket_id = ? WHERE ticket_id = ?', into.id, from.id);
  const [waits, urgent] = [['new', 'open'].includes(from.status), Math.max(Number(from.urgent), Number(into.urgent))];
  await run("UPDATE {hd_tickets} SET status = 'solved', updated_at = ? WHERE id = ?", now(), from.id);
  await run(
    'UPDATE {hd_tickets} SET status = ?, urgent = ?, updated_at = ? WHERE id = ?',
    waits && !['new', 'open'].includes(into.status) ? 'open' : into.status,
    urgent,
    now(),
    into.id,
  );
  const tags = tagText([...other.tags, ...mine.tags].join(','));
  if (tags) await noteExtra(into.id, { tags });
  const since = [mine.waiting_at, other.waiting_at].filter((one): one is string => !!one).sort()[0];
  if (since) await setClock({ id: into.id, urgent }, since);
}

/** The link of a customer. It opens this one request and nothing else. */
export const markOf = (id: number): string => `${id}.${sign(`ticket:${id}`)}`;
export const ticketBy = async (mark: string): Promise<Ticket | null> => {
  const [id, own = ''] = mark.split('.');
  return signedEquals(`ticket:${id}`, own) ? currentTicket(await findTicket(Number(id))) : null;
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
export const dropKept = (files: Kept[]): void => {
  for (const { file } of files) if (OWN.test(file)) rmSync(path.join(folder(), file), { force: true });
};
/** Attachments sent with a form. A strict reader refuses all of them when one cannot be kept. */
export async function filesFrom(form: FormData, strict = false): Promise<Kept[]> {
  const given = form
    .getAll('files')
    .filter((file): file is File => file instanceof File && file.size > 0)
    .slice(0, 5);
  const kept = await Promise.all(given.map(async (file) => keepFile(file.name, Buffer.from(await file.arrayBuffer()))));
  const good = kept.filter((file): file is Kept => !!file);
  const bad = given.find((_, index) => !kept[index]);
  if (!strict || !bad) return good;
  dropKept(good);
  throw new Error(t('Tego pliku nie można dodać: {name}', { name: bad.name }));
}
/** Removes files that no message knows. A break between saving a file and its message leaves one. */
export async function sweepFiles(): Promise<number> {
  const old = readdirSync(folder()).filter((file) => OWN.test(file) && Date.now() - statSync(path.join(folder(), file)).mtimeMs > 864e5);
  if (!old.length) return 0;
  const used = new Set(
    (await all("SELECT files FROM {hd_messages} WHERE files <> '[]'")).flatMap((row) => json<Kept[]>(row.files, []).map((one) => one.file)),
  );
  const lost = old.filter((file) => !used.has(file)).map((file) => ({ name: file, file, bytes: 0 }));
  dropKept(lost);
  return lost.length;
}

export interface Opening {
  key: string;
  subject: string;
  name: string;
  email: string;
  userId?: number | null;
  topic?: string;
  keeper?: number | null;
  /** Why it was held, in the words of the spam filter. */ reasons?: string[];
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
  // Files come in before the request, so a second copy of it must not leave them behind.
  const again = (ticket: Ticket): { ticket: Ticket; fresh: boolean } => {
    dropKept(one.files ?? []);
    return { ticket, fresh: false };
  };
  const known = await get<Ticket>('SELECT * FROM {hd_tickets} WHERE make_key = ?', one.key);
  if (known) return again(known);
  try {
    const id = await insert('hd_tickets', {
      make_key: one.key,
      subject: one.subject.slice(0, 190),
      name: one.name.slice(0, 190),
      email: one.email,
      user_id: one.userId ?? null,
      status: one.spam ? 'spam' : 'new',
      urgent: Number(!!one.urgent),
      assignee_id: one.keeper ?? null,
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
    const ticket = (await findTicket(id))!;
    if (one.spam) {
      await noteExtra(id, { untold: 1 });
      await noteHeld(`ticket:${id}`, one.reasons ?? []);
    } else await setClock(ticket, now());
    return { ticket, fresh: true };
  } catch (error) {
    const other = await get<Ticket>('SELECT * FROM {hd_tickets} WHERE make_key = ?', one.key);
    if (other) return again(other);
    dropKept(one.files ?? []);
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
  // Several messages in a row wait since the first of them.
  if (one.kind === 'staff') await setClock(ticket, null);
  else if (status !== 'spam' && !(await extraOf(ticket.id)).waiting_at) await setClock(ticket, now());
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
  await run('DELETE FROM {x_support_extra} WHERE ticket = ?', id);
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
/** Writes a check down and says how many in a row have failed, before it and with it. */
export async function noteCheck(service: string, good: boolean, day = now().slice(0, 10)): Promise<{ before: number; after: number }> {
  const last = await get('SELECT failing FROM {hd_checks} WHERE service = ? ORDER BY day DESC LIMIT 1', service);
  const before = Number(last?.failing ?? 0);
  const result = { before, after: good ? 0 : before + 1 };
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
  if (await add()) return result;
  // A day begins with what the last one ended with, so a failure does not disappear at midnight.
  await insert('hd_checks', { service, day, good: 0, bad: 0, failing: before }).catch(() => undefined);
  await add();
  return result;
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
