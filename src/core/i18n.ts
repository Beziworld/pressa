import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, globSync, readFileSync } from 'node:fs';
import type { Field } from './fields.ts';
import { option, setOption } from './options.ts';
import { cleanHtml, slugify } from './util.ts';

/** Languages offered for the site, under their own names. */
export const LANGUAGES: Record<string, string> = {
  pl: 'Polski',
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  it: 'Italiano',
  pt: 'Português',
  nl: 'Nederlands',
  cs: 'Čeština',
  sk: 'Slovenčina',
  uk: 'Українська',
  lt: 'Lietuvių',
  lv: 'Latviešu',
  et: 'Eesti',
  sv: 'Svenska',
  da: 'Dansk',
  nb: 'Norsk',
  fi: 'Suomi',
  hu: 'Magyar',
  ro: 'Română',
  bg: 'Български',
  hr: 'Hrvatski',
  sl: 'Slovenščina',
  el: 'Ελληνικά',
  tr: 'Türkçe',
  ja: '日本語',
  ko: '한국어',
  zh: '中文',
  ar: 'العربية',
  he: 'עברית',
  fa: 'فارسی',
  ur: 'اردو',
};
/** Languages written from right to left. */
const BACKWARDS = new Set(['ar', 'he', 'fa', 'ur']);
export const directionOf = (code: string): 'rtl' | 'ltr' => (BACKWARDS.has(code) ? 'rtl' : 'ltr');
export const isLanguage = (code: unknown): code is string => typeof code === 'string' && Object.hasOwn(LANGUAGES, code);
/** Language in which texts are written in the code; it needs no catalogue. */
export const SOURCE = 'pl';
/** Languages in which the panel is available. */
export const PANEL = ['pl', 'en', 'de', 'uk', 'cs', 'fr', 'es', 'it'];
/** Languages in which a text without a translation stays as it was written. */
const PLAIN = new Set([SOURCE, 'en', 'de']);
/** The first language of the browser that the panel speaks. */
export const languageOfBrowser = (header: string | null): string | undefined =>
  (header ?? '')
    .split(',')
    .map((part) => {
      const [code, weight] = part.trim().split(/;\s*q=/);
      return { code: code.slice(0, 2).toLowerCase(), weight: Number(weight ?? 1) };
    })
    .filter((one) => PANEL.includes(one.code) && one.weight > 0)
    .sort((a, b) => b.weight - a.weight)[0]?.code;

const store = globalThis as unknown as {
  __pressaLanguage?: AsyncLocalStorage<{ language: string; site: boolean }>;
  __pressaStrings?: Map<string, { source: () => string[]; owner: string }>;
};
const scope = (store.__pressaLanguage ??= new AsyncLocalStorage());
/** Runs the work in a language. On the public site it also limits lists of entries to that language. */
export const withLanguage = <T>(code: string, site: boolean, work: () => T): T => scope.run({ language: code, site }, work);

export const mainLanguage = (): string => option('language');
export const siteLanguages = (): string[] => [...new Set([mainLanguage(), ...option('languages').filter(isLanguage)])];
export const isMultilingual = (): boolean => siteLanguages().length > 1;
export const language = (): string => scope.getStore()?.language ?? mainLanguage();
/** Language that limits lists on the public site; the panel and background tasks see everything. */
export const siteLanguage = (): string | null => (scope.getStore()?.site ? language() : null);

/** Language for addresses and texts of the site; the language of the panel does not affect them. */
const placeLanguage = (): string => siteLanguage() ?? mainLanguage();

type Catalogue = Record<string, string>;
/**
 * Texts of the application, themes and plugins. A built site has one file for each language, read when
 * somebody first needs it, so the languages nobody uses take no memory. From the source they are read
 * where they were written. Command line tools load this module without the bundler and work with the source texts.
 */
function filesOf(code: string): (string | URL)[] {
  if (!import.meta.env || !isLanguage(code)) return [];
  const built = ['./', '../'].map((up) => new URL(`${up}lang/${code}.json`, import.meta.url)).find((file) => existsSync(file));
  return import.meta.env.PROD && built
    ? [built]
    : ['src', 'themes/*', 'plugins/*'].flatMap((folder) => globSync(`${folder}/lang/${code}.json`).sort());
}
const shipped = new Map<string, Catalogue>();
/** Texts delivered with the application, themes and plugins. */
export function catalogue(code: string): Catalogue {
  if (!shipped.has(code)) shipped.set(code, Object.assign({}, ...filesOf(code).map((file) => JSON.parse(readFileSync(file, 'utf8')))));
  return shipped.get(code)!;
}
/** Texts changed or added in the panel. */
export const ownStrings = (code: string): Catalogue => option<Catalogue>(`strings_${code}`, {});
export async function saveStrings(code: string, changes: Catalogue): Promise<void> {
  if (!isLanguage(code)) throw new Error('Nieznany język.');
  const next = { ...ownStrings(code) };
  for (const [source, value] of Object.entries(changes)) {
    // Interface texts also land in attributes and markup, so only texts that hold HTML themselves may bring it.
    const text = /<[a-z]/i.test(source)
      ? cleanHtml(value.replace(/\r\n/g, '\n').trim())
      : value.replace(/\r\n/g, '\n').replace(/[<>]/g, '').replace(/"/g, '”').trim();
    if (!text || text === (catalogue(code)[source] ?? (code === SOURCE ? source : ''))) delete next[source];
    else next[source] = text;
  }
  await setOption(`strings_${code}`, next);
}

const fill = (text: string, values?: Record<string, string | number>): string =>
  values ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole)) : text;
const more = globalThis as unknown as { __pressaMoreTexts?: (text: string, code: string) => string | undefined };
/** Another source of texts, asked last: files of plugins installed in the panel. */
export const alsoFrom = (source: (text: string, code: string) => string | undefined): void => {
  more.__pressaMoreTexts = source;
};
const known = (text: string, code: string): string | undefined =>
  ownStrings(code)[text] ?? catalogue(code)[text] ?? (code === SOURCE ? undefined : more.__pressaMoreTexts?.(text, code));
/** Language whose texts and entries stand in for those a language lacks; empty when nothing should. */
export const fallbackLanguage = (code: string): string => {
  const other = option('language_fallback');
  return isLanguage(other) && other !== code && siteLanguages().includes(other) ? other : '';
};
/** A text of the interface nobody has translated is better in English than in the language of the code. */
const find = (text: string, code: string): string =>
  known(text, code) ??
  (PLAIN.has(code) || (option('language') === code && !PANEL.includes(code))
    ? undefined
    : fallbackLanguage(code) && fallbackLanguage(code) !== SOURCE
      ? known(text, fallbackLanguage(code))
      : fallbackLanguage(code)
        ? undefined
        : catalogue('en')[text]) ??
  text;
let source = false;
/**
 * Runs work that only declares things, such as the start of a plugin. Texts stay as they were written,
 * so whoever shows them later can translate them for the person who is looking at that moment.
 */
export function inSource<T>(work: () => T): T {
  const before = source;
  source = true;
  try {
    return work();
  } finally {
    source = before;
  }
}
/** Translates a text of the interface. The text itself is the key: `t('Strona {page} z {pages}', { page, pages })`. */
export const t = (text: string, values?: Record<string, string | number>, code = language()): string =>
  fill(source ? text : find(text, code), values);
/** A map of fixed names whose values come translated into the language of the moment. */
export function labels<T extends Record<string, string>>(names: T): T {
  const map = {};
  for (const [key, text] of Object.entries(names)) Object.defineProperty(map, key, { enumerable: true, get: () => t(text) });
  return map as T;
}
/** Translates a text entered by the site owner, which is written in the main language of the site. */
export const own = (text: string, code = placeLanguage()): string => (text && code !== mainLanguage() ? find(text, code) : text);
/** The same for every text value of a set of declared fields. */
export function ownFields<T extends Record<string, any>>(fields: Field[], values: T): T {
  if (placeLanguage() === mainLanguage()) return values;
  const next: Record<string, any> = { ...values };
  for (const field of fields) {
    const value = next[field.name];
    if (['text', 'textarea', 'wysiwyg'].includes(field.type) && typeof value === 'string') next[field.name] = own(value);
    else if (field.type === 'link' && value?.label) next[field.name] = { ...value, label: own(value.label) };
    else if (field.type === 'group' && value) next[field.name] = ownFields(field.fields ?? [], value);
    else if (field.type === 'repeater' && Array.isArray(value)) next[field.name] = value.map((row) => ownFields(field.fields ?? [], row));
  }
  return next as T;
}
/** Texts of declared fields, listed for translation. */
export const fieldStrings = (fields: Field[], values: Record<string, any>): string[] =>
  fields.flatMap((field) => {
    const value = values?.[field.name];
    if (['text', 'textarea', 'wysiwyg'].includes(field.type)) return typeof value === 'string' ? [value] : [];
    if (field.type === 'link') return value?.label ? [value.label] : [];
    if (field.type === 'group') return fieldStrings(field.fields ?? [], value ?? {});
    return field.type === 'repeater' && Array.isArray(value) ? value.flatMap((row) => fieldStrings(field.fields ?? [], row)) : [];
  });

const providers = (): Map<string, { source: () => string[]; owner: string }> => (store.__pressaStrings ??= new Map());
/** Adds texts entered in the settings of a plugin to the translation screen. */
export const addStrings = (owner: string, source: () => string[]): void => void providers().set(owner, { source, owner });
export const removeStrings = (owner: string): void => void providers().delete(owner);
export const providedStrings = (): string[] => [...providers().values()].flatMap(({ source }) => source());

/** Address parts of the built-in lists; other languages use the English ones. */
const PARTS: Record<string, Record<'search' | 'author' | 'page' | 'archive', string>> = {
  pl: { search: 'szukaj', author: 'autor', page: 'strona', archive: 'archiwum' },
  en: { search: 'search', author: 'author', page: 'page', archive: 'archive' },
  de: { search: 'suche', author: 'autor', page: 'seite', archive: 'archiv' },
};
export const part = (name: keyof (typeof PARTS)['pl'], code = placeLanguage()): string => (PARTS[code] ?? PARTS.en)[name];
export const RESERVED_PARTS = [...new Set([...Object.values(PARTS).flatMap((parts) => Object.values(parts)), ...Object.keys(LANGUAGES)])];

/** Address on the public site: only additional languages have a prefix. */
export const localPath = (path: string, code = placeLanguage()): string => (code === mainLanguage() ? path : `/${code}${path}`);
export const homePath = (code = placeLanguage()): string => localPath('/', code);
export const searchPath = (code = placeLanguage()): string => localPath(`/${part('search', code)}`, code);
export const authorPath = (slug: string, code = placeLanguage()): string => localPath(`/${part('author', code)}/${slug}/`, code);
export const archivePath = (period: string, code = placeLanguage()): string => localPath(`/${part('archive', code)}/${period}/`, code);
/** Where samples and ready sections send people who want to write. */
export const contactPath = (): string => `/${slugify(t('Kontakt'))}/`;
/** The same bases in other languages. Sites made before these existed keep the addresses they have, so an option turns them on. */
const BASES: Record<string, Record<string, string>> = Object.fromEntries(
  Object.entries({
    produkt: 'product produkt',
    'kategoria-produktow': 'product-category produktkategorie',
    wydarzenia: 'events veranstaltungen',
    uslugi: 'services leistungen',
    noclegi: 'stays unterkuenfte',
    plany: 'plans plaene',
    kursy: 'courses kurse',
    lekcje: 'lessons lektionen',
    listy: 'newsletters newsletter-ausgaben',
    zbiorki: 'fundraisers spendenaktionen',
    osoby: 'people personen',
    zespol: 'team team',
    odcinki: 'episodes folgen',
    galeria: 'gallery galerie',
    dania: 'dishes gerichte',
    karta: 'menu speisekarte',
    oferty: 'properties immobilien',
    praca: 'jobs stellen',
    firmy: 'companies firmen',
    branza: 'industry branche',
    druzyny: 'teams mannschaften',
    mecze: 'matches spiele',
    tabele: 'standings tabellen',
    'plan-lekcji': 'timetable stundenplan',
    jadlospis: 'meals speiseplan',
    przetargi: 'tenders ausschreibungen',
    komunikaty: 'notices mitteilungen',
    'do-pobrania': 'downloads downloads',
    dokumenty: 'documents dokumente',
    intencje: 'intentions intentionen',
    tworczosc: 'works werke',
    pomoc: 'help hilfe',
    zmiany: 'changes aenderungen',
    'temat-pomocy': 'help-topic hilfethema',
    'wersja-produktu': 'product-version produktversion',
    seria: 'series serie',
  }).map(([slug, both]) => {
    const [en, de] = both.split(' ');
    return [slug, { pl: slug, en, de }];
  }),
);
/** Base of a content type or taxonomy, such as `kategoria`; it can be translated like any other text. */
export const baseSlug = (slug: string, code = placeLanguage()): string =>
  (option('native_slugs') && BASES[slug]?.[code]) ||
  (option('native_slugs') === 'en' && BASES[slug]?.en) ||
  (slug && code !== mainLanguage() ? slugify(find(slug, code)) || slug : slug);

/** Splits the language prefix off an address. */
export function splitPath(pathname: string): { language: string; path: string } {
  const [, first] = pathname.split('/');
  return siteLanguages().slice(1).includes(first)
    ? { language: first, path: pathname.slice(first.length + 1) || '/' }
    : { language: mainLanguage(), path: pathname };
}
