import { labels } from './i18n.ts';

/** Parts of the site a key may be limited to. A key without any list works in all of them. */
export const AREAS = labels({
  content: 'Wpisy, strony i inne treści',
  terms: 'Kategorie i tagi',
  media: 'Biblioteka plików',
  menus: 'Menu',
  comments: 'Komentarze',
  hooks: 'Powiadomienia dla innych programów',
  plugins: 'Dane wtyczek: sklep, rezerwacje, formularze, statystyki',
});
export type Area = keyof typeof AREAS;
/** How far a key goes: it reads, prepares things nobody sees yet, or does everything its account may. */
export const LEVELS = labels({
  read: 'Tylko odczyt',
  draft: 'Odczyt i szkice',
  write: 'Wszystko, co może to konto',
});
export type Level = keyof typeof LEVELS;

export const isLevel = (value: unknown): value is Level => typeof value === 'string' && Object.hasOwn(LEVELS, value);
/** Known areas from outside data; all of them at once mean no limit, so that areas added later are covered. */
export function cleanAreas(value: unknown): Area[] {
  const wanted = new Set([value ?? []].flat().map(String));
  const known = (Object.keys(AREAS) as Area[]).filter((name) => wanted.has(name));
  return known.length === Object.keys(AREAS).length ? [] : known;
}
export const levelOfKey = (key: { writes: number | boolean; drafts?: number | boolean }): Level =>
  !key.writes ? 'read' : key.drafts ? 'draft' : 'write';
