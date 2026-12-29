import { randomUUID } from 'node:crypto';
import { labels, t } from '@/core/i18n';
import { option } from '@/core/options';
import { fits } from '@/core/page-cache';
import type { PageContext } from '@/core/hooks';
import { contentTypes } from '@/core/types';

/** Named pieces of code, each with the place, the purpose and the pages it is meant for. */
export const PLACES = labels({
  head: 'W nagłówku strony, w sekcji head',
  body: 'Na początku strony, tuż po otwarciu body',
  footer: 'Na końcu strony, przed zamknięciem body',
});
export const PURPOSES = labels({ '': 'Niezbędny, działa zawsze', statistics: 'Statystyki', marketing: 'Marketing' });
export const STATES = labels({ off: 'Wyłączony', trial: 'Próba, tylko dla administratorów', on: 'Działa' });
export const WHERE = labels({ all: 'Wszystkie strony', only: 'Tylko wybrane', except: 'Wszystkie oprócz wybranych' });
export const WHO = labels({ all: 'Wszyscy', out: 'Tylko niezalogowani', in: 'Tylko zalogowani' });
export interface Snippet {
  id: string;
  name: string;
  state: keyof typeof STATES;
  place: keyof typeof PLACES;
  purpose: keyof typeof PURPOSES;
  code: string;
  where: keyof typeof WHERE;
  /** Addresses such as `/shop/*`. */ paths: string[];
  /** Kinds of pages: `front`, `list` or the name of a content type. */ kinds: string[];
  who: keyof typeof WHO;
  /** First and last day, or empty. */ from: string;
  to: string;
  order: number;
}
export const OPTION = 'insert_code_snippets';
export const snippets = (): Snippet[] =>
  [...(option(OPTION as never, [] as never) as Snippet[])].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
export const kinds = (): Record<string, string> => ({
  front: t('Strona główna'),
  ...Object.fromEntries(contentTypes().map((type) => [type.name, type.label])),
  list: t('Listy, archiwa i wyniki wyszukiwania'),
});
export const today = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: option('timezone') });
const inTime = (item: Snippet, day: string): boolean => (!item.from || item.from <= day) && (!item.to || item.to >= day);
/** Snippets that may be on pages today. A change of this list makes the kept pages out of date. */
export const running = (day = today()): string =>
  snippets()
    .filter((item) => item.state !== 'off' && inTime(item, day))
    .map((item) => item.id)
    .join(' ');

function kindOf(context: PageContext): string {
  const query = context.query;
  if (!query) return '';
  if (query.root && query.page === 1) return 'front';
  return query.kind === 'single' || query.kind === 'page' ? (query.post?.type ?? query.kind) : 'list';
}
export function isMeant(item: Snippet, context: PageContext, person: { signed: boolean; boss: boolean }, day = today()): boolean {
  if (item.state === 'off' || (item.state === 'trial' && !person.boss) || !inTime(item, day)) return false;
  if (item.who !== 'all' && (item.who === 'in') !== person.signed) return false;
  if (item.where === 'all') return true;
  const address = decodeURI(context.url?.pathname ?? '/');
  const chosen = item.kinds.includes(kindOf(context)) || item.paths.some((rule) => fits(rule, address));
  return chosen === (item.where === 'only');
}

const oneOf = <T extends string>(list: Record<T, string>, value: unknown, otherwise: T): T =>
  Object.hasOwn(list, String(value ?? '')) ? (String(value ?? '') as T) : otherwise;
const day = (value: unknown): string => {
  const text = String(value ?? '').trim();
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) throw new Error('Podaj poprawną datę.');
  return text;
};
/** Checks what the form has sent. */
export function readSnippet(form: FormData, id: string = randomUUID()): Snippet {
  const read = (name: string): string => String(form.get(name) ?? '').trim();
  const item: Snippet = {
    id,
    name: read('name').slice(0, 100),
    state: oneOf(STATES, form.get('state'), 'off'),
    place: oneOf(PLACES, form.get('place'), 'footer'),
    purpose: oneOf(PURPOSES, form.get('purpose'), ''),
    code: String(form.get('code') ?? '')
      .replace(/\r\n/g, '\n')
      .trim(),
    where: oneOf(WHERE, form.get('where'), 'all'),
    paths: [
      ...new Set(
        read('paths')
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      ),
    ],
    kinds: form
      .getAll('kinds')
      .map(String)
      .filter((name) => Object.hasOwn(kinds(), name)),
    who: oneOf(WHO, form.get('who'), 'all'),
    from: day(form.get('from')),
    to: day(form.get('to')),
    order: Math.min(999, Math.max(0, Math.trunc(Number(form.get('order')) || 0))),
  };
  if (!item.name) throw new Error('Podaj nazwę.');
  if (!item.code) throw new Error('Wklej kod.');
  if (item.code.length > 60_000) throw new Error('Kod jest za długi. Najwyżej 60 000 znaków.');
  if (item.paths.length > 100 || item.paths.some((line) => !line.startsWith('/') || line.length > 300))
    throw new Error('Każdy adres zacznij od ukośnika i wpisz w osobnym wierszu, najwyżej 100.');
  if (item.where !== 'all' && !item.paths.length && !item.kinds.length)
    throw new Error('Wybierz rodzaj stron albo wpisz przynajmniej jeden adres.');
  if (item.from && item.to && item.from > item.to) throw new Error('Ostatni dzień jest wcześniejszy niż pierwszy.');
  return item;
}
