import { all, dialect, run } from './db.ts';
import { isKept, MASKED } from './keep.ts';
import { ownTableNames } from './own-tables.ts';
import { roles } from './roles.ts';
import { TABLES } from './schema.ts';

/**
 * Hides people on a copy for tests. Whoever works on the site keeps their account; customers,
 * readers and donors turn into numbered persons, the same one everywhere, so orders still belong
 * to somebody and lists still look like lists.
 */
const EMAIL = /[^\s@<>,;:"'()[\]]+@[^\s@<>,;:"'()[\]]+\.[a-z]{2,}/gi;
const PHONE = /(?<![\w-])\+?\d(?:[\s-]?\d){8,13}(?![\w-])/g;
const PERSON = /^(name|author|sender|client|first_name|last_name|shown|signer|contact|login|slug)$/i;
const MAIL = /^(email|recipient|mail|to|to_email|client_email)$/i;
const CALL = /^(phone|tel|telephone)$/i;
const PLACE = /^(street|address|postcode|city|zip|ip|user_agent|nip|company|tax_id|point|bank|iban|pesel|birth)$/i;
const WORDS = /^(value|text|body|message|note|notes|question|answer|content|subject|title|label_text|reason|search|query)$/i;
/** Left out as a whole: letters and logs are of no use without the people in them. */
const EMPTY = [
  'mail_log',
  'spam_log',
  'spam_marks',
  'searches',
  'outbox',
  'push_devices',
  'api_events',
  'st_search',
  'nl_sends',
  'nl_hits',
];
/** Public by nature, or about the team. */
const OPEN = [
  'comments.content',
  'shop_reviews.content',
  'hd_incidents',
  'hd_checks',
  'bk_sources',
  'nl_issues',
  'nl_lists',
  'gv_costs',
  'gv_shifts',
  'st_notes',
  'hub_sites',
  'nr_live',
  'mb_codes',
  'shop_codes',
  'doc_folders',
  'activity',
];

export function masker(staff: Set<string>): (table: string, column: string, value: unknown) => unknown {
  const people = new Map<string, number>();
  const number = (key: string): number => {
    const known = key.trim().toLowerCase();
    if (!people.has(known)) people.set(known, people.size + 1);
    return people.get(known)!;
  };
  const mail = (address: string): string =>
    staff.has(address.trim().toLowerCase()) || address.endsWith(MASKED) ? address : `osoba${number(address)}${MASKED}`;
  const free = (text: string): string => text.replace(EMAIL, mail).replace(PHONE, '+48 000 000 000');
  const one = (column: string, text: string): string => {
    if (!text) return text;
    if (MAIL.test(column)) return text.includes('@') ? text.replace(EMAIL, mail) : `osoba${number(text)}${MASKED}`;
    if (CALL.test(column)) return '+48 000 000 000';
    if (PERSON.test(column)) return `Osoba ${number(text)}`;
    if (PLACE.test(column)) return '***';
    if (WORDS.test(column))
      return /^[\d.,\s-]*$/.test(text)
        ? text.replace(PHONE, '000000000')
        : text.includes('@') && !/\s/.test(text)
          ? text.replace(EMAIL, mail)
          : text.replace(/[\p{L}\p{N}]/gu, 'x');
    return free(text);
  };
  const inside = (value: unknown, name: string): unknown =>
    typeof value === 'string'
      ? one(name, value)
      : Array.isArray(value)
        ? value.map((item) => inside(item, name))
        : value && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inside(item, key)]))
          : value;
  return (table, column, value) => {
    if (typeof value !== 'string' || OPEN.includes(table) || OPEN.includes(`${table}.${column}`)) return value;
    if (/^[[{]/.test(value))
      try {
        return JSON.stringify(inside(JSON.parse(value), column));
      } catch {
        /* an ordinary text */
      }
    return one(column, value);
  };
}
/** Numbers, marks and states stay, because the work of plugins depends on them. */
const STAY =
  /(^id$|_id$|_at$|_on$|^at$|^day$|status|^kind$|^type$|^ref$|token|_key$|^key$|^mark$|number|currency|^code$|payment|shipping|^rate$|^sku$|language|^way$|^role$|^password$|^uuid$|^mime$|^hash|digest)/i;

/** Masks everything people have left on the site this copy was made of. */
export async function maskPeople(): Promise<number> {
  const working = new Set(
    Object.entries(roles())
      .filter(([, role]) => role.caps.length > 0)
      .map(([name]) => name),
  );
  // People who only sign texts have nothing here but what the site shows to everybody.
  const users = await all('SELECT id, email, role FROM {users} WHERE no_account = 0');
  const hide = masker(new Set(users.filter((user) => working.has(user.role)).map((user) => String(user.email).toLowerCase())));
  let count = 0;
  for (const user of users)
    if (!working.has(user.role)) {
      const email = String(hide('users', 'email', user.email));
      const name = email.split('@')[0];
      await run(
        "UPDATE {users} SET email = ?, login = ?, slug = ?, name = ?, bio = '', links = NULL, avatar_id = NULL, password = '' WHERE id = ?",
        email,
        `${name}-${user.id}`,
        `${name}-${user.id}`,
        `Osoba ${user.id}`,
        user.id,
      );
      count++;
    }
  for (const table of EMPTY) await run(`DELETE FROM {${table}}`);
  const mysql = (await dialect()) === 'mysql';
  const quote = (name: string): string => (mysql ? `\`${name}\`` : `"${name}"`);
  for (const table of [
    ...TABLES.filter(
      (name) => isKept(name) && !['users', 'two_factor', 'passkeys', 'identities', 'scim_groups', 'scim_members', ...EMPTY].includes(name),
    ),
    ...ownTableNames(),
  ]) {
    for (const row of await all(`SELECT * FROM {${table}}`)) {
      const changed = Object.entries(row).flatMap(([column, value]): [string, unknown][] => {
        if (STAY.test(column)) return [];
        const now = hide(table, column, value);
        return now === value ? [] : [[column, now]];
      });
      if (!changed.length) continue;
      const keys = 'id' in row ? [['id', row.id]] : Object.entries(row).filter(([column]) => STAY.test(column) && row[column] !== null);
      await run(
        `UPDATE {${table}} SET ${changed.map(([column]) => `${quote(column)} = ?`).join(', ')} WHERE ${keys.map(([column]) => `${quote(String(column))} = ?`).join(' AND ')}`,
        ...changed.map(([, value]) => value as string),
        ...keys.map(([, value]) => value as string),
      );
      count++;
    }
  }
  return count;
}
