import { all } from '@/core/db';
import type { Field } from '@/core/fields';
import { option } from '@/core/options';
import { savePost } from '@/core/posts';
import { sign, signedEquals } from '@/core/render';
import { EMAIL, isDay } from '../shared/entry';

export const COMPANY = 'company';
export const GROUP = 'company_group';
export const FIELDS: Field[] = [
  { name: 'dr_address', label: 'Adres', type: 'text' },
  { name: 'dr_phone', label: 'Telefon', type: 'text' },
  { name: 'dr_mail', label: 'E-mail', type: 'email' },
  { name: 'dr_www', label: 'Strona', type: 'url' },
  { name: 'dr_hours', label: 'Godziny otwarcia', type: 'textarea' },
  { name: 'dr_nip', label: 'NIP', type: 'text' },
  { name: 'dr_place', label: 'Miejsce na mapie', type: 'place' },
  {
    name: 'dr_owner',
    label: 'Konto właściciela',
    type: 'user',
    inner: true,
    help: 'Ta osoba po zalogowaniu zmieni dane na stronie firmy.',
  },
  {
    name: 'dr_owner_mail',
    label: 'E-mail właściciela',
    type: 'email',
    inner: true,
    help: 'Tu wysyłamy link do zmiany danych. Pusty: adres e-mail firmy.',
  },
  {
    name: 'dr_star',
    label: 'Wyróżniona do dnia',
    type: 'date',
    inner: true,
    help: 'Wpisuje się sama po zapłaceniu. Możesz ją też ustawić ręcznie.',
  },
];
export const settingsOf = (): Record<string, any> => option('plugin_directory', {});
export const isStarred = (values: Record<string, any>, day: string): boolean => isDay(values.dr_star) && values.dr_star >= day;
/** The address in words. One chosen on the map may stand only with its place. */
export const addressOf = (values: Record<string, any>): string => String(values.dr_address || values.dr_place?.label || '').trim();
export const ownerMail = (values: Record<string, any>): string => {
  const mail = String(values.dr_owner_mail || values.dr_mail || '')
    .trim()
    .toLowerCase();
  return EMAIL.test(mail) ? mail : '';
};

const DAY = 864e5;
const written = (id: number, until: string, values: Record<string, any>): string => `directory:${id}:${until}:${ownerMail(values)}`;
/** A key to the data of one company for a day. It stops working as soon as the address it went to is changed. */
export function keyFor(id: number, values: Record<string, any>): string {
  const until = String(Date.now() + DAY);
  return `${until}.${sign(written(id, until, values))}`;
}
export function opens(key: string, id: number, values: Record<string, any>): boolean {
  const [until, mark] = key.split('.');
  return /^\d{13}$/.test(until) && Number(until) > Date.now() && signedEquals(written(id, until, values), mark);
}

/**
 * Companies that came through the form of the site used to have their address in the field of the
 * map, without a point. That field cannot keep words alone and would lose them at the next save,
 * so they move to a field of their own.
 */
export const loosePlaces = (): Promise<{ post_id: number; value: string }[]> =>
  all(
    `SELECT m.post_id, m.value FROM {post_meta} m JOIN {posts} p ON p.id = m.post_id WHERE m.name = 'dr_place' AND p.type = ? AND m.value LIKE '%"label"%' AND m.value NOT LIKE '%"lat"%' ORDER BY m.post_id LIMIT 200`,
    COMPANY,
  );
export async function movePlaces(): Promise<void> {
  for (const { post_id, value } of await loosePlaces()) {
    const label = String(JSON.parse(value)?.label ?? '');
    const [own] = await all("SELECT value FROM {post_meta} WHERE post_id = ? AND name = 'dr_address'", post_id);
    const has = !!own && !!JSON.parse(own.value ?? 'null');
    await savePost({ meta: { dr_place: null, ...(has ? {} : { dr_address: label }) } }, post_id);
  }
}
