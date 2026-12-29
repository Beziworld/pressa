import { AsyncLocalStorage } from 'node:async_hooks';
import type { ThemeLayout } from '../box/theme-package.ts';
import { all, get, json } from './db.ts';
import type { Field } from './fields.ts';
import { addFilter, type PageContext } from './hooks.ts';
import { contactPath, labels, language, mainLanguage, t } from './i18n.ts';
import type { Post } from './posts.ts';
import { activeTheme } from './themes.ts';
import { PART } from './types.ts';
import { escapeHtml } from './util.ts';
import { currentVisit } from './visit.ts';

/** Places of a site that the owner can lay out in the editor instead of taking them from the theme. */
export const PLACES = labels({
  header: 'Nagłówek strony',
  footer: 'Stopka',
  list: 'Lista wpisów',
  single: 'Strona wpisu',
  card: 'Karta wpisu na listach',
  lost: 'Strona błędu 404',
  login: 'Logowanie',
  works: 'Prace techniczne',
  popup: 'Okno',
  bar: 'Pasek',
});
export type Place = keyof typeof PLACES;
/** Places where one part replaces what the theme would show. Windows and bars may be many at once. */
export const isSingle = (place: Place): boolean => place !== 'popup' && place !== 'bar';
/** Places that are the same everywhere, so rules about pages mean nothing there. */
const ALONE: Place[] = ['lost', 'login', 'works'];
export interface Rule {
  where: 'front' | 'posts' | 'pages' | 'lists' | 'chosen' | 'term';
  chosen?: number[];
  term?: number | null;
}
export interface Part {
  post: Post;
  place: Place;
  rules: Rule[];
  except: Rule[];
  settings: Record<string, any>;
}

export const RULE: Field[] = [
  {
    name: 'where',
    label: 'Gdzie',
    type: 'select',
    required: true,
    default: 'front',
    options: {
      front: 'Strona główna',
      posts: 'Wpisy',
      pages: 'Strony',
      lists: 'Listy, kategorie i wyszukiwanie',
      term: 'Wybrana kategoria i jej wpisy',
      chosen: 'Wybrane treści',
    },
  },
  { name: 'chosen', label: 'Treści', type: 'relationship', when: { field: 'where', is: ['chosen'] } },
  { name: 'term', label: 'Kategoria lub tag', type: 'term', when: { field: 'where', is: ['term'] } },
];
/** Settings of a part next to its text in the editor. */
export const partFields = (): Field[] => {
  const open = { field: 'part_place', is: ['popup', 'bar'] };
  const somewhere = { field: 'part_place', is: (Object.keys(PLACES) as Place[]).filter((place) => !ALONE.includes(place)) };
  return [
    { name: 'part_place', label: 'Miejsce na stronie', type: 'select', required: true, default: 'header', options: PLACES },
    {
      name: 'part_rules',
      label: 'Gdzie pokazać',
      type: 'repeater',
      button: 'Dodaj miejsce',
      max: 30,
      fields: RULE,
      when: somewhere,
      help: 'Puste: wszędzie. Gdy pasuje kilka części, wygrywa ta, która mówi najdokładniej.',
    },
    {
      name: 'part_except',
      label: 'Gdzie nie pokazywać',
      type: 'repeater',
      button: 'Dodaj wyjątek',
      max: 30,
      fields: RULE,
      when: somewhere,
    },
    { name: 'part_sticky', label: 'Przyklejony do góry', type: 'toggle', when: { field: 'part_place', is: ['header'] } },
    { name: 'part_over', label: 'Nakładany na pierwszą sekcję', type: 'toggle', when: { field: 'part_place', is: ['header'] } },
    {
      name: 'open_on',
      label: 'Kiedy pokazać',
      type: 'select',
      required: true,
      default: 'time',
      options: {
        time: 'Po czasie',
        scroll: 'Po przewinięciu strony',
        leave: 'Gdy kursor wychodzi ze strony',
        click: 'Po kliknięciu odnośnika #okno-numer',
      },
      when: open,
    },
    {
      name: 'open_after',
      label: 'Po ilu sekundach',
      type: 'number',
      default: 15,
      min: 0,
      max: 600,
      when: { field: 'open_on', is: ['time'] },
      help: 'Okno nie pojawi się wcześniej niż po 5 sekundach, żeby dało się zacząć czytać. Pasek może być od razu.',
    },
    {
      name: 'open_depth',
      label: 'Po przewinięciu (%)',
      type: 'number',
      default: 50,
      min: 5,
      max: 95,
      when: { field: 'open_on', is: ['scroll'] },
    },
    { name: 'open_again', label: 'Po zamknięciu pokaż znowu za (dni)', type: 'number', default: 30, min: 1, max: 365, when: open },
    {
      name: 'open_device',
      label: 'Na urządzeniach',
      type: 'select',
      required: true,
      default: 'all',
      options: { all: 'Na wszystkich', wide: 'Tylko na dużych', phone: 'Tylko na telefonach' },
      when: open,
    },
    {
      name: 'open_who',
      label: 'Dla kogo',
      type: 'select',
      required: true,
      default: 'all',
      options: { all: 'Dla wszystkich', guests: 'Dla niezalogowanych', members: 'Dla zalogowanych' },
      when: open,
    },
    {
      name: 'bar_side',
      label: 'Gdzie na ekranie',
      type: 'select',
      required: true,
      default: 'bottom',
      options: { top: 'Na górze', bottom: 'Na dole' },
      when: { field: 'part_place', is: ['bar'] },
    },
  ];
};

/** Published parts with their settings, in the language of the page when they have such a version. */
export async function parts(place?: Place): Promise<Part[]> {
  const rows = await all<Post & { meta_name: string; meta_value: string }>(
    `SELECT p.*, m.name AS meta_name, m.value AS meta_value FROM {posts} p JOIN {post_meta} m ON m.post_id = p.id WHERE p.type = ? AND p.status = 'publish' ORDER BY p.id`,
    PART,
  );
  const found = new Map<number, Part>();
  for (const { meta_name, meta_value, ...post } of rows) {
    const part = found.get(post.id) ?? { post: post as Post, place: 'header', rules: [], except: [], settings: {} };
    part.settings[meta_name] = json(meta_value, null);
    found.set(post.id, part);
  }
  const list = [...found.values()]
    .map((part) => ({
      ...part,
      place: part.settings.part_place as Place,
      rules: part.settings.part_rules ?? [],
      except: part.settings.part_except ?? [],
    }))
    .filter((part) => part.place in PLACES && (!place || part.place === place));
  const code = language();
  const translated = new Set(
    list.filter((part) => part.post.language === code && part.post.translation).map((part) => part.post.translation),
  );
  return list.filter(
    (part) =>
      part.post.language === code ||
      ((!part.post.language || part.post.language === mainLanguage()) && !(part.post.translation && translated.has(part.post.translation))),
  );
}
const WEIGHT: Record<Rule['where'], number> = { chosen: 5, term: 4, front: 3, posts: 2, pages: 2, lists: 2 };
async function fits(rule: Rule, { query }: PageContext): Promise<boolean> {
  const { kind, post, term, root } = query;
  switch (rule.where) {
    case 'front':
      return root;
    case 'posts':
      return kind === 'single';
    case 'pages':
      return kind === 'page' || kind === 'front';
    case 'lists':
      return ['home', 'archive', 'term', 'author', 'date', 'search'].includes(kind);
    case 'chosen':
      return !!post && (rule.chosen ?? []).includes(post.id);
    case 'term': {
      if (!rule.term) return false;
      if (term) return term.id === rule.term;
      if (!post) return false;
      return !!(await get('SELECT 1 AS found FROM {term_links} WHERE post_id = ? AND term_id = ?', post.id, rule.term));
    }
    default:
      return false;
  }
}
/** How exactly a part speaks of a page: more for a closer rule, 1 for a part shown everywhere, 0 when it does not belong there. */
export async function weightOf(part: Pick<Part, 'place' | 'rules' | 'except'>, context: PageContext): Promise<number> {
  if (ALONE.includes(part.place)) return 1;
  for (const rule of part.except) if (await fits(rule, context)) return 0;
  if (!part.rules.length) return 1;
  let best = 0;
  for (const rule of part.rules) if (await fits(rule, context)) best = Math.max(best, WEIGHT[rule.where]);
  return best;
}
/** The part for a place on a page; of two that fit equally the newer one. */
export async function partFor(place: Place, context: PageContext): Promise<Part | undefined> {
  let best: Part | undefined;
  let most = 0;
  for (const part of await parts(place)) {
    const weight = await weightOf(part, context);
    if (weight && weight >= most) {
      best = part;
      most = weight;
    }
  }
  return best ?? themePart(place, context);
}
const DRAWN = { front: 'front', posts: 'posts', pages: 'pages', lists: 'lists' } as const;
/** The layout that comes with the theme, for a place the owner has left to it. */
async function themePart(place: Place, context: PageContext): Promise<Part | undefined> {
  const visit = currentVisit()?.page;
  let best: Part | undefined;
  let most = 0;
  for (const layout of activeTheme(visit?.theme).layouts ?? []) {
    if (layout.place !== place) continue;
    const part: Part = {
      post: { id: 0, type: PART, title: layout.title, content: layout.content, status: 'publish', language: '' } as Post,
      place,
      rules: (layout.where ?? []).map((where) => ({ where: DRAWN[where] })),
      except: [],
      settings: { part_place: place, part_sticky: layout.sticky, part_over: layout.over },
    };
    const weight = await weightOf(part, context);
    if (weight && weight >= most) [best, most] = [part, weight];
  }
  return best;
}
/** Layouts of the theme for a place, which a new part of the owner starts with. */
export const themeLayouts = (place: Place): ThemeLayout[] => (activeTheme().layouts ?? []).filter((item) => item.place === place);

export interface Scope {
  context: PageContext;
  options: Record<string, any>;
  /** The entry a card is made for. */ card?: Post;
}
const scope = new AsyncLocalStorage<Scope>();
/** What blocks of a part may know about the page. Empty in the editor, where they show an example. */
export const partScope = (): Scope | undefined => scope.getStore();
/** A place in the text of a part that a component of the theme fills in. */
export const piece = (name: string, settings: Record<string, any> = {}): string =>
  `<!--piece:${JSON.stringify({ name, ...settings }).replace(/-->/g, '')}-->`;
export interface Piece {
  html: string;
  piece?: Record<string, any> & { name: string };
}
/** Splits the text of a part into markup and pieces for components. */
export const pieces = (html: string): Piece[] =>
  html
    .split(/(<!--piece:.*?-->)/s)
    .filter(Boolean)
    .map((text) => (text.startsWith('<!--piece:') ? { html: '', piece: JSON.parse(text.slice(10, -3)) } : { html: text }));
export async function renderPart(part: Pick<Part, 'post'>, at: Scope): Promise<string> {
  const { prepareText } = await import('./render.ts');
  const { renderBlocks } = await import('./blocks.ts');
  const { doShortcodes } = await import('./shortcodes.ts');
  const page = at.card ?? at.context.query.post ?? null;
  return scope.run(at, async () => doShortcodes(await renderBlocks(await prepareText(part.post.content), page), page));
}
/** HTML of a place on a page, or an empty string when the theme should show its own. */
export async function placeHtml(place: Place, context: PageContext, options: Record<string, any>): Promise<string> {
  const part = await partFor(place, context);
  return part ? renderPart(part, { context, options }) : '';
}

/** Card of an entry on lists, when the owner has made one. */
export async function cardHtml(post: Post, context: PageContext | undefined, options: Record<string, any>): Promise<string> {
  if (scope.getStore()?.card || !context) return '';
  const part = await partFor('card', context);
  return part ? `<article class="entry part-card">${await renderPart(part, { context, options, card: post })}</article>` : '';
}

const store = globalThis as unknown as { __pressaParts?: boolean };
/** Lets lists of every theme and block show the card of the owner. */
export function watchParts(): void {
  if (store.__pressaParts) return;
  store.__pressaParts = true;
  addFilter(
    'entry.card',
    async (html, post) => {
      const page = currentVisit()?.page;
      return html || !page ? html : cardHtml(post, page.context, page.options);
    },
    5,
    'core',
  );
}

/** Windows and bars of a page. They wait hidden, and a small script opens them when their time comes. */
export async function windowsHtml(context: PageContext, options: Record<string, any>, signedIn: boolean): Promise<string> {
  const made = await Promise.all(
    (await parts())
      .filter((part) => !isSingle(part.place))
      .map(async (part) => {
        const { settings, place, post } = part;
        if (
          (settings.open_who === 'guests' && signedIn) ||
          (settings.open_who === 'members' && !signedIn) ||
          !(await weightOf(part, context))
        )
          return '';
        const html = await renderPart(part, { context, options });
        const data = `data-window="${post.id}" data-on="${escapeHtml(settings.open_on ?? 'time')}" data-after="${Math.max(place === 'popup' ? 5 : 0, Number(settings.open_after ?? 15))}" data-depth="${Number(settings.open_depth) || 50}" data-again="${Number(settings.open_again) || 30}" data-device="${escapeHtml(settings.open_device ?? 'all')}"`;
        const close = `<button type="button" class="window-close" data-window-close aria-label="${escapeHtml(t('Zamknij'))}">×</button>`;
        return place === 'popup'
          ? `<dialog class="site-window" id="okno-${post.id}" aria-label="${escapeHtml(post.title)}" ${data}>${close}<div class="entry-content">${html}</div></dialog>`
          : `<aside class="site-bar is-${settings.bar_side === 'top' ? 'top' : 'bottom'}" id="okno-${post.id}" aria-label="${escapeHtml(post.title)}" hidden ${data}><div class="entry-content">${html}</div>${close}</aside>`;
      }),
  );
  return made.join('');
}

const block = (name: string, settings: Record<string, any> = {}, width = ''): string =>
  `<div class="block-dynamic${width && ` is-${width}`}" data-block="${name}" data-attrs="${escapeHtml(JSON.stringify(settings))}"></div>`;
const columns = (...items: string[]): string =>
  `<div class="block-columns is-wide is-centered">${items.map((item) => `<div class="block-column">${item}</div>`).join('')}</div>`;
/** What a new part starts with, so that nobody meets an empty page. */
export const starter = (place: Place): string =>
  ({
    header: block('site-row', { logo: true, menu: 'primary', search: true, languages: true, mode: true }, 'wide'),
    footer: `<section class="block-group is-full bg-dark pad-m">${columns(`${block('site-logo')}<p class="ink-muted">${escapeHtml(t('Jedno zdanie o tym, czym się zajmujesz.'))}</p>`, block('site-menu', { menu: 'footer', layout: 'column' }))}${block('site-copyright')}</section>`,
    list: `${block('list-title')}${block('list-entries', { layout: 'cards' }, 'wide')}${block('list-pages')}`,
    single: `${block('breadcrumbs')}${block('entry-title')}${block('entry-meta')}${block('entry-image', {}, 'wide')}${block('entry-content')}${block('entry-tags')}${block('entry-comments')}`,
    card: `${block('entry-image', { link: true })}${block('entry-title', { link: true, level: '3' })}${block('entry-excerpt')}${block('entry-meta')}`,
    lost: `<h1>${escapeHtml(t('Nie ma takiej strony'))}</h1><p>${escapeHtml(t('Adres mógł się zmienić albo zawiera literówkę.'))}</p>${block('search')}<h2>${escapeHtml(t('Może to Cię zainteresuje'))}</h2>${block('posts', { count: 3 }, 'wide')}`,
    login: `<h2>${escapeHtml(t('Witaj w panelu'))}</h2><p>${escapeHtml(t('Masz kłopot z logowaniem? Napisz do osoby, która prowadzi witrynę.'))}</p>`,
    works: `<h1>${escapeHtml(t('Trwają prace'))}</h1><p>${escapeHtml(t('Zmieniamy coś na lepsze. Zajrzyj tu za chwilę.'))}</p>`,
    popup: `<h2>${escapeHtml(t('Zanim pójdziesz dalej'))}</h2><p>${escapeHtml(t('Jedno zdanie o tym, co zyska czytelnik.'))}</p><div class="block-buttons"><a class="block-button" href="${contactPath()}">${escapeHtml(t('Napisz do nas'))}</a></div>`,
    bar: `<p>${escapeHtml(t('Krótka wiadomość dla wszystkich.'))} <a href="${contactPath()}">${escapeHtml(t('Zobacz'))}</a></p>`,
  })[place];
