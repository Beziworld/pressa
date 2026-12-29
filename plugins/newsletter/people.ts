import { all, count, get, insert, json, now, run, transaction } from '@/core/db';
import { labels, t } from '@/core/i18n';
import { sign, signedEquals } from '@/core/render';

export type Status = 'pending' | 'active' | 'out' | 'bounced' | 'complained';
export const STATUS: Record<Status, string> = labels({
  pending: 'Czeka na potwierdzenie',
  active: 'Zapisany',
  out: 'Wypisany',
  bounced: 'Adres nie działa',
  complained: 'Zgłosił spam',
});
export interface Person {
  id: number;
  email: string;
  name: string;
  status: Status;
  track: number;
  hour: number | null;
  language: string;
  source: string;
  consent: string;
  misses: number;
  asked_at: string | null;
  confirmed_at: string | null;
  left_at: string | null;
  created_at: string;
}
export interface List {
  id: number;
  name: string;
  about: string;
  open: number;
}
export const EMAIL = /^[^\s@<>,;"()]+@[^\s@<>,;"()]+\.[^\s@<>,;"()]{2,}$/;
export const lists = (): Promise<List[]> => all<List>('SELECT * FROM {nl_lists} ORDER BY id');
export const findPerson = (id: number): Promise<Person | undefined> => get<Person>('SELECT * FROM {nl_people} WHERE id = ?', id);
export const personByEmail = (email: string): Promise<Person | undefined> =>
  get<Person>('SELECT * FROM {nl_people} WHERE LOWER(email) = ?', email.trim().toLowerCase());
export const listsOf = async (id: number): Promise<number[]> =>
  (await all<{ list_id: number }>('SELECT list_id FROM {nl_links} WHERE person_id = ? ORDER BY list_id', id)).map((row) =>
    Number(row.list_id),
  );
/** The way to the settings of a reader. It never runs out, so it works in the oldest letter. */
export const markOf = (id: number): string => `${id}.${sign(`newsletter:${id}`)}`;
export const readMark = (mark: string): number => {
  const [id, signature = ''] = mark.split('.');
  return signedEquals(`newsletter:${id}`, signature) ? Number(id) : 0;
};

const join = async (person: number, list: number): Promise<void> => {
  if (!(await get('SELECT 1 AS found FROM {nl_links} WHERE person_id = ? AND list_id = ?', person, list)))
    await insert('nl_links', { person_id: person, list_id: list, joined_at: now() }).catch(() => undefined);
};
export async function setLists(person: number, wanted: number[], among?: number[]): Promise<void> {
  const known = new Set((await lists()).map((one) => one.id));
  const before = await listsOf(person);
  for (const list of before)
    if (!wanted.includes(list) && (!among || among.includes(list)))
      await run('DELETE FROM {nl_links} WHERE person_id = ? AND list_id = ?', person, list);
  for (const list of wanted) if (known.has(list) && !before.includes(list) && (!among || among.includes(list))) await join(person, list);
}
export interface SignUp {
  email: string;
  name: string;
  lists: number[];
  language: string;
  source: string;
  /** What the person agreed to, word for word. */ consent: string;
}
/**
 * Writes down a wish to get letters. Nothing is sent before the person confirms it, and somebody on
 * the list already gets no message that would tell a stranger about it. The answer says whom to ask.
 */
export async function signUp(input: SignUp): Promise<{ person: Person; ask: boolean }> {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw new Error('Podaj poprawny adres e-mail.');
  const consent = JSON.stringify({ text: input.consent, at: now(), lists: input.lists });
  let person = await personByEmail(email);
  if (!person) {
    await insert('nl_people', {
      email,
      name: input.name.trim().slice(0, 200),
      status: 'pending',
      track: 0,
      hour: null,
      language: input.language,
      source: input.source.slice(0, 200),
      consent,
      misses: 0,
      asked_at: null,
      confirmed_at: null,
      left_at: null,
      created_at: now(),
    }).catch(() => undefined);
    person = (await personByEmail(email))!;
  }
  if (person.status === 'active') {
    for (const list of input.lists) await join(person.id, list);
    return { person, ask: false };
  }
  // One question in an hour, however often somebody presses the button or types in the address of another person.
  const { changes } = await run(
    "UPDATE {nl_people} SET status = CASE WHEN status = 'complained' THEN status ELSE 'pending' END, consent = ?, language = ?, asked_at = ? WHERE id = ? AND (asked_at IS NULL OR asked_at < ?)",
    consent,
    input.language,
    now(),
    person.id,
    new Date(Date.now() - 36e5).toISOString(),
  );
  if (person.status !== 'complained') await setLists(person.id, [...new Set([...(await listsOf(person.id)), ...input.lists])]);
  return { person: (await findPerson(person.id))!, ask: changes > 0 && person.status !== 'complained' };
}
/** Confirms a sign-up. True only for the first time, so the welcome begins once. */
export async function confirm(id: number, hour: number): Promise<boolean> {
  return (
    (
      await run(
        "UPDATE {nl_people} SET status = 'active', confirmed_at = ?, left_at = NULL, misses = 0, hour = COALESCE(hour, ?) WHERE id = ? AND status IN ('pending', 'out')",
        now(),
        hour,
        id,
      )
    ).changes > 0
  );
}
/** Leaves at once: what already waits for this person is not sent any more. */
export async function leave(id: number, status: 'out' | 'bounced' | 'complained' = 'out'): Promise<void> {
  await transaction(async () => {
    await run(
      "UPDATE {nl_people} SET status = ?, left_at = COALESCE(left_at, ?) WHERE id = ? AND status <> 'complained'",
      status,
      now(),
      id,
    );
    await run("UPDATE {nl_sends} SET status = 'left' WHERE person_id = ? AND status = 'wait'", id);
  });
}
/** Takes back an address that was given up because letters returned. Whoever left on their own can only come back on their own. */
export async function restore(id: number): Promise<void> {
  if (!(await run("UPDATE {nl_people} SET status = 'active', misses = 0, left_at = NULL WHERE id = ? AND status = 'bounced'", id)).changes)
    throw new Error('Przywrócić można tylko adres, który nie działał.');
}
const WALL = 3;
/** Notes that a letter did not arrive. One hard refusal is enough; full boxes and the like need a few in a row. */
export async function bounce(id: number, hard: boolean): Promise<void> {
  if (hard) {
    await leave(id, 'bounced');
    return;
  }
  await run('UPDATE {nl_people} SET misses = misses + 1 WHERE id = ?', id);
  if (((await findPerson(id))?.misses ?? 0) >= WALL) await leave(id, 'bounced');
}

/** Reads rows of a CSV file, with quotes, whatever divides its columns. */
export function readSheet(text: string): Record<string, string>[] {
  const source = text.replace(/^\uFEFF/, '');
  const first = source.slice(0, source.indexOf('\n') < 0 ? undefined : source.indexOf('\n'));
  const mark = [',', ';', '\t'].map((one) => ({ one, times: first.split(one).length })).sort((a, b) => b.times - a.times)[0].one;
  const rows: string[][] = [];
  let [row, cell, quoted]: [string[], string, boolean] = [[], '', false];
  for (let at = 0; at < source.length; at++) {
    const letter = source[at];
    if (quoted) {
      if (letter !== '"') cell += letter;
      else if (source[at + 1] === '"') {
        cell += '"';
        at++;
      } else quoted = false;
    } else if (letter === '"') quoted = true;
    else if (letter === mark) {
      row.push(cell);
      cell = '';
    } else if (letter === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else cell += letter;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head = [], ...body] = rows;
  return body
    .filter((one) => one.some((value) => value.trim()))
    .map((one) => Object.fromEntries(head.map((name, index) => [name.trim().toLowerCase(), (one[index] ?? '').trim()])));
}
export interface Imported {
  added: number;
  updated: number;
  skipped: number;
  wrong: number;
}
const pick = (row: Record<string, string>, ...names: string[]): string => names.map((name) => row[name]).find(Boolean) ?? '';
/** What a status from Mailchimp or MailPoet means here. */
const meaning = (text: string): Status =>
  /unsub|wypis|inactive/i.test(text)
    ? 'out'
    : /clean|bounce|odbit/i.test(text)
      ? 'bounced'
      : /unconfirm|pending|non-sub|niepotw/i.test(text)
        ? 'pending'
        : 'active';
export const MOST_ROWS = 200_000;
export interface ImportOptions {
  lists: number[];
  status?: Status;
  language: string;
}
/** Rows of a file with people, or a clear word when it has no addresses. */
export function peopleRows(text: string): Record<string, string>[] {
  const rows = readSheet(text);
  if (rows.length && !Object.keys(rows[0]).some((name) => /e-?mail/.test(name)))
    throw new Error('W pliku nie ma kolumny z adresami e-mail.');
  return rows.slice(0, MOST_ROWS);
}
/**
 * Takes people over from a file of Mailchimp, MailPoet or any sheet with a column of emails. Whoever
 * has left here or there stays out: no file can sign a person up again.
 */
export const importPeople = async (text: string, options: ImportOptions): Promise<Imported> => importRows(peopleRows(text), options);
export async function importRows(rows: Record<string, string>[], options: ImportOptions): Promise<Imported> {
  const result: Imported = { added: 0, updated: 0, skipped: 0, wrong: 0 };
  for (const row of rows) {
    const email = pick(
      row,
      'email address',
      'email',
      'e-mail',
      'adres e-mail',
      ...Object.keys(row).filter((name) => /e-?mail/.test(name)),
    ).toLowerCase();
    if (!EMAIL.test(email)) {
      result.wrong++;
      continue;
    }
    const said = pick(row, 'global status', 'status', 'subscriber status', 'list status', 'member_status');
    const status = options.status ?? (said ? meaning(said) : row.unsub_time ? 'out' : row.clean_time ? 'bounced' : 'active');
    const name =
      pick(row, 'name', 'imię i nazwisko', 'full name') ||
      [pick(row, 'first name', 'imię', 'firstname', 'first_name'), pick(row, 'last name', 'nazwisko', 'lastname', 'last_name')]
        .filter(Boolean)
        .join(' ');
    const known = await personByEmail(email);
    const when = pick(row, 'confirm_time', 'optin_time', 'subscribed at', 'created at', 'confirmed at');
    const at = Number.isNaN(Date.parse(when)) ? now() : new Date(when).toISOString();
    if (known) {
      if (status !== 'active' && status !== 'pending') {
        await leave(known.id, status as 'out' | 'bounced');
        result.updated++;
      } else if (known.status === 'active') {
        for (const list of options.lists) await join(known.id, list);
        result.updated++;
      } else result.skipped++;
      continue;
    }
    // Somebody who never confirmed elsewhere has not agreed to anything yet, so only the name of the wish is kept.
    const id = await insert('nl_people', {
      email,
      name: name.slice(0, 200),
      status,
      track: 0,
      hour: null,
      language: options.language,
      source: t('Import'),
      consent: JSON.stringify({ text: t('Zgoda z poprzedniego systemu'), at }),
      misses: 0,
      asked_at: null,
      confirmed_at: status === 'active' ? at : null,
      left_at: status === 'out' || status === 'bounced' ? now() : null,
      created_at: now(),
    });
    for (const list of options.lists) await join(id, list);
    result.added++;
  }
  return result;
}
export const activeCount = (list?: number): Promise<number> =>
  list
    ? count("SELECT COUNT(*) FROM {nl_people} p JOIN {nl_links} l ON l.person_id = p.id WHERE l.list_id = ? AND p.status = 'active'", list)
    : count("SELECT COUNT(*) FROM {nl_people} WHERE status = 'active'");
export const consentOf = (person: Person): { text?: string; at?: string } => json(person.consent, {});
