import { createHash } from 'node:crypto';
import { all, get, insert, json, now, run } from '@/core/db';
import { parseCsv } from '@/core/csv';
import { option } from '@/core/options';
import { toCents } from '../shop/money';
import { findOrder, moveOrder } from '../shop/orders';
import { today } from '../shop/catalog';
import { findGift, findMember, type GiftData } from './model';
import { prolong, receive } from './money';

/** One payment that came to the account, as the bank wrote it down. */
export interface Transfer {
  day: string;
  amount: number;
  title: string;
  from: string;
}
const spaces = (text: string): string => text.replace(/\s+/g, ' ').trim();
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').toLowerCase();
/** A day written the way banks do: 2027-01-31, 31.01.2027, 31-01-2027 or 20270131. */
function dayOf(text: string): string {
  const first = /^(\d{4})[-./]?(\d\d)[-./]?(\d\d)\b/.exec(text.trim());
  const last = first ? null : /^(\d\d)[-./](\d\d)[-./](\d{4})\b/.exec(text.trim());
  const made = first ? first.slice(1).join('-') : last ? `${last[3]}-${last[2]}-${last[1]}` : '';
  return made && !Number.isNaN(Date.parse(made)) ? made : '';
}
const NAMES = {
  day: [/^data (ksiegowania|operacji|transakcji)/, /^data/, /^booking date|^date/, /^buchung/],
  amount: [/^(kwota|wplyw|uznanie)/, /kwota/, /^amount|^credit/, /^betrag/],
  title: [/^(tytul|opis)/, /(tytul|opis|szczegoly)/, /^(title|description|reference)/, /^verwendungszweck/],
  from: [
    /^(nadawca|dane kontrahenta|kontrahent|nazwa)/,
    /(nadawc|kontrahent|zlecenio)/,
    /^(sender|counterparty|name)/,
    /^(auftraggeber|name)/,
  ],
};
/** Reads a sheet from a bank. Banks put lines of their own above the names of columns, so those are looked for. */
function readSheet(text: string): Transfer[] {
  for (const sign of [';', ',', '\t']) {
    const rows = parseCsv(text, sign);
    for (const [index, head] of rows.slice(0, 60).entries()) {
      const names = head.map((cell) => plain(spaces(cell.replace(/^#/, ''))));
      const at = (kind: keyof typeof NAMES): number =>
        NAMES[kind].reduce((found, pattern) => (found < 0 ? names.findIndex((name) => pattern.test(name)) : found), -1);
      const [day, amount, title, from] = [at('day'), at('amount'), at('title'), at('from')];
      if (day < 0 || amount < 0 || title < 0 || new Set([day, amount, title]).size < 3) continue;
      return rows.slice(index + 1).flatMap((row): Transfer[] => {
        const cell = (row[amount] ?? '').replace(/[^\d,.+-]/g, '');
        // Only money that came in: a minus means that it went out.
        const cents = cell.startsWith('-') ? null : toCents(cell.replace('+', '').replace(/[.,](?=\d{3}(\D|$))/g, ''));
        const on = dayOf(row[day] ?? '');
        return on && cents && cents > 0 ? [{ day: on, amount: cents, title: spaces(row[title] ?? ''), from: spaces(row[from] ?? '') }] : [];
      });
    }
  }
  return [];
}
/** Reads MT940, the format every bank for firms gives. Field 61 holds the day and the sum, field 86 the description in numbered parts. */
function readMt940(text: string): Transfer[] {
  const list: Transfer[] = [];
  const fields: [code: string, value: string][] = [];
  for (const line of text.split(/\r?\n/)) {
    const [, code, value] = /^:(\d\d[A-Z]?):(.*)$/.exec(line) ?? [];
    if (code) fields.push([code, value]);
    else if (!line.startsWith('-') && !line.startsWith('{')) fields.at(-1)?.splice(1, 1, `${fields.at(-1)![1]}\n${line}`);
  }
  fields.forEach(([code, value], index) => {
    if (code !== '61') return;
    const [, year, month, day, sign, sum] = /^(\d\d)(\d\d)(\d\d)(?:\d{4})?(R?[CD])[A-Z]?(\d+,\d{0,2})/.exec(value) ?? [];
    const cents = sum ? Math.round(Number(sum.replace(',', '.')) * 100) : 0;
    if (sign !== 'C' || !cents) return;
    const next = fields[index + 1];
    const about = next?.[0] === '86' ? next[1].replace(/\n/g, '') : '';
    const mark = /^\d{3}(.)/.exec(about)?.[1] ?? '?';
    const parts = new Map(
      about
        .split(mark)
        .slice(1)
        .map((part): [string, string] => [part.slice(0, 2), part.slice(2)]),
    );
    const join = (from: number, to: number): string =>
      spaces([...parts].flatMap(([key, part]) => (Number(key) >= from && Number(key) <= to ? [part] : [])).join(''));
    list.push({
      day: `20${year}-${month}-${day}`,
      amount: cents,
      title: join(20, 26) || spaces(about.replace(/^\d{3}.?/, '')),
      from: spaces(`${join(27, 29)} ${join(32, 33)}`),
    });
  });
  return list;
}
export function readStatement(text: string): Transfer[] {
  const list = /^:61:/m.test(text) ? readMt940(text) : readSheet(text);
  if (!list.length) throw new Error('W tym pliku nie ma wpływów, które umiemy odczytać. Pobierz z banku historię jako CSV albo MT940.');
  return list.slice(0, 5000);
}
export type Guess = { kind: 'known' } | { kind: 'gift'; id: number } | { kind: 'fee'; id: number } | { kind: 'new' };
export interface Row extends Transfer {
  key: string;
  guess: Guess;
}
/** The same payment read twice, also from another file, has the same key. Two equal ones on one day differ by their turn. */
export function keysOf(list: Transfer[]): string[] {
  const seen = new Map<string, number>();
  return list.map((one) => {
    const text = [one.day, one.amount, plain(one.title), plain(one.from)].join('|');
    const turn = (seen.get(text) ?? 0) + 1;
    seen.set(text, turn);
    return `bank:${createHash('sha256').update(`${text}|${turn}`).digest('hex').slice(0, 40)}`;
  });
}
/** Says what each payment is: a gift somebody promised, a fee of a member, one already written down, or a new gift. */
export async function matchTransfers(list: Transfer[]): Promise<Row[]> {
  const keys = keysOf(list);
  const known = new Set<string>();
  for (let at = 0; at < keys.length; at += 300) {
    const part = keys.slice(at, at + 300);
    for (const row of await all(`SELECT make_key FROM {gv_gifts} WHERE make_key IN (${part.map(() => '?').join(', ')})`, ...part))
      known.add(row.make_key);
    for (const row of await all(
      `SELECT ref FROM {plugin_records} WHERE plugin = 'giving' AND kind = 'transfer' AND ref IN (${part.map(() => '?').join(', ')})`,
      ...part,
    ))
      known.add(row.ref);
  }
  const waiting = await all<{ id: number; amount: number; number: string }>(
    "SELECT g.id, g.amount, o.number FROM {gv_gifts} g JOIN {shop_orders} o ON o.id = g.order_id WHERE g.status IN ('waiting', 'cancelled') ORDER BY g.id DESC LIMIT 5000",
  );
  const members = await all<{ id: number; number: string; name: string; fee: number }>(
    "SELECT id, number, name, fee FROM {gv_members} WHERE status = 'active' AND fee > 0",
  );
  const used = new Set<number>();
  return list.map((one, index): Row => {
    const [title, from] = [plain(one.title), plain(one.from)];
    const has = (word: string): boolean =>
      !!word && new RegExp(`(^|[^\\p{L}\\d])${plain(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\d])`, 'u').test(title);
    const row = (guess: Guess): Row => ({ ...one, key: keys[index], guess });
    if (known.has(keys[index])) return row({ kind: 'known' });
    // The sum has to agree as well, because nobody may get a paper for more than what came.
    const gift = waiting.find((item) => !used.has(Number(item.id)) && Number(item.amount) === one.amount && has(item.number));
    if (gift) {
      used.add(Number(gift.id));
      return row({ kind: 'gift', id: Number(gift.id) });
    }
    if (/skladk|fee|beitrag/.test(title)) {
      const words = (name: string): string => plain(name).split(' ').filter(Boolean).sort().join(' ');
      const member =
        members.find((item) => item.number && has(item.number)) ??
        members.find((item) => from && words(from).includes(words(item.name))) ??
        members.find((item) => title.includes(plain(item.name)));
      if (member && Number(member.fee) === one.amount) return row({ kind: 'fee', id: Number(member.id) });
    }
    return row({ kind: 'new' });
  });
}
/** Writes chosen payments down. Each has a key of its own, so pressing twice or reading the same file again adds nothing. */
export async function takeTransfers(
  rows: Row[],
  choices: Map<string, string>,
  remember: (key: string) => Promise<unknown>,
): Promise<number> {
  let taken = 0;
  for (const row of rows) {
    const choice = choices.get(row.key) ?? '';
    if (!choice || row.guess.kind === 'known') continue;
    const day = row.day > today() ? today() : row.day;
    const [kind, id] = [choice.split(':')[0], Number(choice.split(':')[1]) || 0];
    if (kind === 'gift') {
      const gift = await findGift(id);
      if (!gift || gift.amount !== row.amount || !['waiting', 'cancelled'].includes(gift.status)) continue;
      await remember(row.key);
      if (await receive(gift, day)) taken++;
      const order = gift.order_id ? await findOrder(gift.order_id) : null;
      if (order?.status === 'new') await moveOrder(order, 'paid', null);
      continue;
    }
    const member = kind === 'fee' ? await findMember(id) : null;
    if (kind === 'fee' && !member) continue;
    const post = kind === 'new' ? id || null : null;
    const data: GiftData = { language: option('language'), street: '', postcode: '', city: '', nip: '', contact: false, page: post ?? 0 };
    const made = await insert('gv_gifts', {
      make_key: row.key,
      post_id: post,
      plan_id: null,
      member_id: null,
      order_id: null,
      kind: member ? 'fee' : 'gift',
      status: 'waiting',
      amount: row.amount,
      name: (member?.name ?? row.from).slice(0, 190) || '-',
      email: '',
      shown: '',
      message: '',
      way: 'Przelew',
      paid_on: null,
      year: null,
      number: null,
      receipt: null,
      told: 1,
      data: JSON.stringify(data),
      created_at: now(),
    }).catch(() => 0);
    if (!made) continue;
    await receive((await findGift(made))!, day);
    if (member) await prolong(member.id, made);
    taken++;
  }
  return taken;
}
export const savedRows = async (id: number): Promise<Row[]> => {
  const row = await get("SELECT data FROM {plugin_records} WHERE plugin = 'giving' AND kind = 'statement' AND id = ?", id);
  return json<Row[]>(row?.data ?? null, []);
};
/** Statements hold names of people from the bank, so they do not stay longer than the work with them. */
export const dropStatements = (before: string): Promise<unknown> =>
  run("DELETE FROM {plugin_records} WHERE plugin = 'giving' AND kind = 'statement' AND created_at < ?", before);
