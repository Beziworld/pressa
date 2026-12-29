import type { Block } from './blocks.ts';
import { all } from './db.ts';
import { byDistance, byFact, whereFact, type FactTest } from './facts.ts';
import type { Field } from './fields.ts';
import { locate, type Spot } from './geocode.ts';
import { applyFilters } from './hooks.ts';
import { labels, language, t } from './i18n.ts';
import { imageTag } from './media.ts';
import {
  excerpt,
  findPost,
  findTerm,
  formatDate,
  meta,
  permalink,
  postTerms,
  queryPosts,
  terms,
  type Post,
  type QueryArgs,
} from './posts.ts';
import { byWords } from './search.ts';
import { fieldHtml } from './show-field.ts';
import { flatFields, typeFields, valueAt } from './type-fields.ts';
import { contentTypes, taxonomies } from './types.ts';
import { escapeHtml } from './util.ts';
import { currentVisit } from './visit.ts';

/**
 * A list of entries that visitors narrow down and sort, put together in the editor. Choices
 * travel in the address, so a list works without scripts, can be sent to somebody and the back
 * button undoes a choice. A script only replaces the list without loading the whole page.
 */
interface Known {
  path: string;
  label: string;
  field: Field;
}
const NUMBERS = ['number', 'range', 'computed'];
const CHOICES = ['select', 'radio', 'checkbox'];
const LINKS = ['post', 'relationship', 'user', 'term'];
const FILTERED = [...NUMBERS, ...CHOICES, ...LINKS, 'toggle', 'date', 'text', 'place', 'time'];
const SORTS = labels({
  date: 'Od najnowszych',
  '-date': 'Od najstarszych',
  title: 'Od A do Z',
  '-title': 'Od Z do A',
  updated: 'Ostatnio zmienione',
  position: 'Własna kolejność',
});
const open = (fields: Known[]): Known[] => fields.filter(({ field }) => !field.inner && field.type !== 'secret');

/** What can be chosen for each type of content, for the settings of the block in the editor. */
export async function listingChoices(): Promise<Record<'filters' | 'shown' | 'sorts', Record<string, Record<string, string>>>> {
  const result: Record<'filters' | 'shown' | 'sorts', Record<string, Record<string, string>>> = { filters: {}, shown: {}, sorts: {} };
  for (const type of contentTypes()) {
    const fields = open(flatFields(await typeFields(type.name)));
    const pick = (list: Known[]): Record<string, string> => Object.fromEntries(list.map(({ path, label }) => [path, t(label)]));
    const sorted = fields.filter(({ field }) => [...NUMBERS, 'date', 'text', 'select', 'time'].includes(field.type));
    result.filters[type.name] = {
      q: t('Szukanie słów'),
      ...Object.fromEntries(
        type.taxonomies.map((name) => [`term:${name}`, t(taxonomies().find((item) => item.name === name)?.label ?? name)]),
      ),
      ...pick(fields.filter(({ field }) => FILTERED.includes(field.type))),
    };
    result.shown[type.name] = {
      image: t('Obraz'),
      excerpt: t('Zajawka'),
      date: t('Data'),
      ...Object.fromEntries(
        type.taxonomies.map((name) => [`term:${name}`, t(taxonomies().find((item) => item.name === name)?.label ?? name)]),
      ),
      ...pick(fields.filter(({ field }) => !['repeater', 'flexible', 'code'].includes(field.type))),
    };
    result.sorts[type.name] = {
      ...SORTS,
      ...Object.fromEntries(
        sorted.flatMap(({ path, label }) => [
          [path, t('{label}, rosnąco', { label: t(label) })],
          [`-${path}`, t('{label}, malejąco', { label: t(label) })],
        ]),
      ),
      ...(fields.some(({ field }) => field.type === 'place') ? { near: t('Od najbliższych') } : {}),
    };
  }
  return result;
}

const P = 'l_';
const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
const number = (value: string | null): number | null => {
  const text = (value ?? '').trim().replace(',', '.');
  return text !== '' && Number.isFinite(Number(text)) ? Number(text) : null;
};
interface Filter {
  html: string;
  test?: { sql: string; params: any[] } | null;
  active: boolean;
}

async function choicesOf(type: string, { path, field }: Known): Promise<[string, string][]> {
  if (field.options)
    return Object.entries(field.options)
      .filter(([key]) => key)
      .map(([key, label]) => [key, t(label)]);
  const words = (
    await all(
      "SELECT DISTINCT f.word FROM {field_facts} f JOIN {posts} p ON p.id = f.post_id WHERE f.name = ? AND p.type = ? AND p.status = 'publish' AND f.word IS NOT NULL ORDER BY f.word LIMIT 200",
      path,
      type,
    )
  ).map((row) => row.word as string);
  if (!LINKS.includes(field.type)) return words.map((word) => [word, word]);
  const { findUser } = await import('./users.ts');
  const named = await Promise.all(
    words.map(async (word): Promise<[string, string]> => {
      const id = Number(word);
      if (field.type === 'term') return [word, (await findTerm(id))?.name ?? ''];
      if (field.type === 'user') return [word, (await findUser(id))?.name ?? ''];
      const post = await findPost(id);
      return [word, post?.status === 'publish' ? post.title : ''];
    }),
  );
  return named.filter(([, label]) => label).sort((a, b) => a[1].localeCompare(b[1], language()));
}
const chooser = (name: string, label: string, choices: [string, string][], chosen: string[]): string =>
  choices.length <= 6
    ? `<fieldset><legend>${escapeHtml(label)}</legend>${choices.map(([key, text]) => `<label><input type="checkbox" name="${escapeHtml(name)}" value="${escapeHtml(key)}"${chosen.includes(key) ? ' checked' : ''}> ${escapeHtml(text)}</label>`).join('')}</fieldset>`
    : `<label><span>${escapeHtml(label)}</span><select name="${escapeHtml(name)}"><option value="">${say('Wszystkie')}</option>${choices.map(([key, text]) => `<option value="${escapeHtml(key)}"${chosen.includes(key) ? ' selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select></label>`;

async function filterOf(type: string, known: Known, query: URLSearchParams, spot: Spot | null, km: number): Promise<Filter> {
  const { path, field } = known;
  const label = t(known.label);
  const name = `${P}${path}`;
  if (field.type === 'place') {
    const near = query.get(`${P}near`) ?? '';
    return {
      active: !!spot,
      test: spot ? whereFact(path, { near: { ...spot, km } }) : null,
      html: `<label><span>${say('W pobliżu')}</span><input name="${P}near" value="${escapeHtml(near)}" placeholder="${say('Miejscowość albo kod')}" maxlength="120"></label><label><span>${say('Odległość')}</span><select name="${P}km">${[5, 10, 25, 50, 100, 200].map((item) => `<option value="${item}"${item === km ? ' selected' : ''}>${item} km</option>`).join('')}</select></label>${near && !spot ? `<p class="listing-note" role="status">${say('Nie znaleźliśmy tego miejsca.')}</p>` : ''}`,
    };
  }
  if (NUMBERS.includes(field.type) || field.type === 'date') {
    const [low, high] = [query.get(`${name}_min`), query.get(`${name}_max`)];
    const date = field.type === 'date';
    const good = (value: string | null): string =>
      date ? (/^\d{4}-\d\d-\d\d$/.test(value ?? '') ? value! : '') : number(value) === null ? '' : String(number(value));
    const [from, to] = [good(low), good(high)];
    const test: FactTest = date ? { after: from, before: to } : { from: number(from), to: number(to) };
    const input = (end: string, value: string, text: string): string =>
      `<input type="${date ? 'date' : 'number'}" name="${escapeHtml(name)}_${end}" value="${escapeHtml(value)}" step="any" aria-label="${escapeHtml(label)}, ${escapeHtml(text)}" placeholder="${escapeHtml(text)}">`;
    return {
      active: !!(from || to),
      test: from || to ? whereFact(path, test) : null,
      html: `<fieldset class="listing-range"><legend>${escapeHtml(label)}${field.unit ? ` (${escapeHtml(field.unit)})` : ''}</legend>${input('min', from, t('od'))}${input('max', to, t('do'))}</fieldset>`,
    };
  }
  if (field.type === 'toggle') {
    const on = query.get(name) === '1';
    return {
      active: on,
      test: on ? whereFact(path, { is: ['1'] }) : null,
      html: `<label class="listing-tick"><input type="checkbox" name="${escapeHtml(name)}" value="1"${on ? ' checked' : ''}> ${escapeHtml(label)}</label>`,
    };
  }
  const choices = await choicesOf(type, known);
  const chosen = query.getAll(name).filter((value) => choices.some(([key]) => key === value));
  return {
    active: chosen.length > 0,
    test: chosen.length ? whereFact(path, { is: chosen }) : null,
    html: choices.length ? chooser(name, label, choices, chosen) : '',
  };
}
async function termFilter(name: string, query: URLSearchParams): Promise<Filter> {
  const choices = (await terms(name)).slice(0, 300).map((term): [string, string] => [String(term.id), term.name]);
  const key = `${P}term_${name}`;
  const chosen = query.getAll(key).filter((value) => choices.some(([id]) => id === value));
  return {
    active: chosen.length > 0,
    test: chosen.length
      ? {
          sql: `p.id IN (WITH RECURSIVE tree AS (SELECT id FROM {terms} WHERE id IN (${chosen.map(() => '?').join(', ')}) UNION SELECT t.id FROM {terms} t JOIN tree ON t.parent_id = tree.id) SELECT post_id FROM {term_links} WHERE term_id IN (SELECT id FROM tree))`,
          params: chosen.map(Number),
        }
      : null,
    html: choices.length ? chooser(key, t(taxonomies().find((item) => item.name === name)?.label ?? name), choices, chosen) : '',
  };
}

async function render(attributes: Record<string, any>, post: Post | null): Promise<string> {
  const type = contentTypes().find((item) => item.name === attributes.type);
  if (!type) return `<p>${say('Wybierz typ treści w ustawieniach bloku.')}</p>`;
  const url = currentVisit()?.url;
  const query = new URLSearchParams([...(url?.searchParams ?? [])].filter(([name]) => name.startsWith(P)));
  const known = open(flatFields(await typeFields(type.name)));
  const find = (path: string): Known | undefined => known.find((item) => item.path === path);
  const list = (name: string): string[] => (Array.isArray(attributes[name]) ? attributes[name] : []);
  const place = known.find(({ field }) => field.type === 'place');
  const near = (query.get(`${P}near`) ?? '').trim();
  const asked = !!place && !!near && list('filters').includes(place.path);
  const km = Math.min(500, Math.max(1, number(query.get(`${P}km`)) ?? 25));
  const spot = asked ? await locate(near).catch(() => null) : null;

  const words = list('filters').includes('q') ? (query.get(`${P}q`) ?? '').trim().slice(0, 100) : '';
  const filters: Filter[] = [];
  for (const name of list('filters')) {
    if (name === 'q')
      filters.push({
        active: !!words,
        html: `<label><span>${say('Szukaj')}</span><input type="search" name="${P}q" value="${escapeHtml(words)}" maxlength="100"></label>`,
      });
    else if (name.startsWith('term:')) {
      if (type.taxonomies.includes(name.slice(5))) filters.push(await termFilter(name.slice(5), query));
    } else {
      const item = find(name);
      if (item && FILTERED.includes(item.field.type)) filters.push(await filterOf(type.name, item, query, spot, km));
    }
  }
  const choices = (await listingChoices()).sorts[type.name] ?? {};
  const offered = list('sorts').filter((name) => name in choices);
  const wanted = query.get(`${P}sort`) ?? '';
  const sort = offered.includes(wanted) ? wanted : spot && place ? 'near' : attributes.sort in choices ? attributes.sort : 'date';
  const [bare, down] = [sort.replace(/^-/, ''), sort.startsWith('-')];
  const field = find(bare)?.field;
  const order: Partial<QueryArgs> =
    sort === 'near'
      ? spot && place
        ? { by: byDistance(place.path, spot.lat, spot.lng) }
        : {}
      : field
        ? { by: byFact(bare, NUMBERS.includes(field.type) ? 'number' : 'word', down) }
        : {
            order: (['date', 'title', 'updated', 'position'].includes(bare) ? bare : 'date') as QueryArgs['order'],
            direction: bare === 'date' ? (down ? 'asc' : 'desc') : bare === 'updated' ? 'desc' : down ? 'desc' : 'asc',
          };
  const page = Math.max(1, Math.floor(number(query.get(`${P}page`)) ?? 1));
  const only = filters.flatMap((filter) => (filter.test ? [filter.test] : []));
  const args = await byWords({
    type: type.name,
    perPage: attributes.count,
    page,
    search: words,
    term: attributes.term || undefined,
    exclude: post ? [post.id] : [],
    only,
    ...order,
  });
  const result = await queryPosts(args);
  const shown = list('shown');
  const table = attributes.layout === 'table';
  const extra = shown.filter((name) => !['image', 'excerpt', 'date'].includes(name));
  const labelOf = (name: string): string =>
    name.startsWith('term:') ? t(taxonomies().find((item) => item.name === name.slice(5))?.label ?? '') : t(find(name)?.label ?? '');
  const cell = async (item: Post, values: Record<string, any>, name: string): Promise<string> => {
    if (name.startsWith('term:')) return (await postTerms(item.id, name.slice(5))).map((term) => escapeHtml(term.name)).join(', ');
    const one = find(name);
    return one ? fieldHtml(one.field, valueAt(values, name)) : '';
  };
  const rows = await Promise.all(
    result.posts.map(async (item) => {
      // The values of a closed entry are not for everybody, so such an entry shows only its name.
      const values = item.password || item.closed ? {} : await meta(item.id);
      const href = escapeHtml(await permalink(item));
      if (table)
        return `<tr><th scope="row"><a href="${href}">${escapeHtml(item.title)}</a></th>${(await Promise.all(shown.filter((name) => name !== 'image').map(async (name) => `<td data-label="${escapeHtml(name === 'date' ? t('Data') : name === 'excerpt' ? t('Opis') : labelOf(name))}">${name === 'date' ? formatDate(item.published_at) : name === 'excerpt' ? escapeHtml(await excerpt(item, 20)) : await cell(item, values, name)}</td>`))).join('')}</tr>`;
      const card = attributes.layout === 'grid' && !extra.length ? await applyFilters('entry.card', '', item) : '';
      if (card) return card;
      const facts = (
        await Promise.all(
          extra.map(async (name) => {
            const html = await cell(item, values, name);
            return html && `<div><dt>${escapeHtml(labelOf(name))}</dt><dd>${html}</dd></div>`;
          }),
        )
      ).join('');
      return `<article>${shown.includes('image') && item.featured_id ? `<a href="${href}" tabindex="-1" aria-hidden="true">${await imageTag(item.featured_id, { size: 'medium', sizes: '(min-width: 900px) 400px, 100vw', alt: '' })}</a>` : ''}<div><h3><a href="${href}">${escapeHtml(item.title)}</a></h3>${shown.includes('excerpt') ? `<p>${escapeHtml(await excerpt(item, 24))}</p>` : ''}${facts && `<dl class="listing-facts">${facts}</dl>`}${shown.includes('date') && item.published_at ? `<time datetime="${item.published_at}">${formatDate(item.published_at)}</time>` : ''}</div></article>`;
    }),
  );
  const link = (to: number): string => {
    const next = new URLSearchParams(query);
    if (to > 1) next.set(`${P}page`, String(to));
    else next.delete(`${P}page`);
    return escapeHtml(`${url?.pathname ?? ''}${next.size ? `?${next}` : '?'}`);
  };
  const pager =
    result.pages > 1
      ? `<nav class="pager" aria-label="${say('Strony listy')}">${page > 1 ? `<a href="${link(page - 1)}" rel="prev">${say('Poprzednia')}</a>` : ''}<span>${say('Strona {page} z {pages}', { page, pages: result.pages })}</span>${page < result.pages ? `<a href="${link(page + 1)}" rel="next">${say('Następna')}</a>` : ''}</nav>`
      : '';
  const some = filters.some((filter) => filter.active);
  const form =
    filters.some((filter) => filter.html) || offered.length > 1
      ? `<form class="listing-form" action="${escapeHtml(url?.pathname ?? '')}" aria-label="${say('Zawęź listę')}">${filters.map((filter) => filter.html).join('')}${offered.length > 1 ? `<label><span>${say('Kolejność')}</span><select name="${P}sort">${offered.map((name) => `<option value="${escapeHtml(name)}"${name === sort ? ' selected' : ''}>${escapeHtml(choices[name])}</option>`).join('')}</select></label>` : ''}<div class="listing-go"><button>${say('Pokaż')}</button>${some ? `<a href="${escapeHtml(url?.pathname ?? '?')}">${say('Wyczyść')}</a>` : ''}</div></form>`
      : '';
  const total = `<p class="listing-total" role="status">${say('Znaleziono: {count}', { count: result.total })}</p>`;
  const body = !rows.length
    ? `<p>${some || words ? say('Nic nie pasuje do tych filtrów.') : say('Nie ma tu jeszcze żadnych treści.')}</p>`
    : table
      ? `<div class="table-scroll"><table class="listing-table"><thead><tr><th scope="col">${say('Nazwa')}</th>${shown
          .filter((name) => name !== 'image')
          .map(
            (name) =>
              `<th scope="col">${name === 'date' ? say('Data') : name === 'excerpt' ? say('Opis') : escapeHtml(labelOf(name))}</th>`,
          )
          .join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
      : `<div class="block-posts is-${attributes.layout === 'list' ? 'list' : 'grid'}">${rows.join('')}</div>`;
  return `<div class="block-listing" data-use="listing">${form}${form ? total : ''}${attributes.map && place ? await mapOf(args, place.path, spot) : ''}${body}${pager}</div>`;
}
/** The map shows every entry that fits, not only those of this page of the list. */
async function mapOf(args: QueryArgs, path: string, spot: Spot | null): Promise<string> {
  const { posts, total } = await queryPosts({
    ...args,
    page: 1,
    perPage: 500,
    only: [...(args.only ?? []), { sql: 'p.id IN (SELECT post_id FROM {field_facts} WHERE name = ?)', params: [`${path}.lat`] }],
  });
  if (!posts.length) return '';
  const where = new Map<number, [number, number]>();
  const ids = posts.map((post) => post.id);
  for (const row of await all(
    `SELECT a.post_id, a.number AS lat, b.number AS lng FROM {field_facts} a JOIN {field_facts} b ON b.post_id = a.post_id AND b.name = ? WHERE a.name = ? AND a.post_id IN (${ids.map(() => '?').join(', ')})`,
    `${path}.lng`,
    `${path}.lat`,
    ...ids,
  ))
    where.set(row.post_id, [row.lat, row.lng]);
  const points = await Promise.all(
    posts.flatMap((post) => {
      const at = where.get(post.id);
      return at && !post.password && !post.closed ? [(async () => ({ at, title: post.title, url: await permalink(post) }))()] : [];
    }),
  );
  return mapHtml(
    { points, center: spot ? [spot.lat, spot.lng] : undefined },
    total > posts.length ? t('Mapa pokazuje pierwsze {count}.', { count: posts.length }) : '',
  );
}
export interface MapPoint {
  at: [number, number];
  title: string;
  url?: string;
  text?: string;
}
/** A map that asks another server for its pictures only after a click. Without scripts the places are a list of links. */
export function mapHtml({ points, center, zoom }: { points: MapPoint[]; center?: [number, number]; zoom?: number }, note = ''): string {
  return `<div class="block-map" data-use="map" data-map="${escapeHtml(JSON.stringify({ points, center, zoom, words: { show: t('Pokaż mapę'), note: t('Obrazy mapy pochodzą z OpenStreetMap. Zobaczy ono Twój adres IP.'), map: t('Mapa') } }))}"><ul>${points
    .slice(0, 20)
    .map(
      ({ at, title, url, text }) =>
        `<li>${url ? `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>` : `<strong>${escapeHtml(title)}</strong>`}${text ? `, ${escapeHtml(text)}` : ''} <a href="https://www.openstreetmap.org/?mlat=${at[0]}&amp;mlon=${at[1]}#map=16/${at[0]}/${at[1]}" rel="noopener">${escapeHtml(t('na mapie'))}</a></li>`,
    )
    .join('')}</ul>${note ? `<p>${escapeHtml(note)}</p>` : ''}</div>`;
}

export const LISTING: Block = {
  name: 'listing',
  label: 'Lista z filtrami',
  icon: 'filter',
  category: 'dynamic',
  description: 'Treści jednego typu z filtrami, sortowaniem i mapą.',
  keywords: 'katalog lista filtr sortowanie mapa tabela oferty',
  fields: [
    {
      name: 'type',
      label: 'Typ treści',
      type: 'select',
      required: true,
      default: 'post',
      get options() {
        return Object.fromEntries(contentTypes().map((type) => [type.name, type.label]));
      },
    },
    {
      name: 'layout',
      label: 'Układ',
      type: 'select',
      required: true,
      default: 'grid',
      options: { grid: 'Siatka', list: 'Lista', table: 'Tabela' },
    },
    { name: 'count', label: 'Pozycji na stronie', type: 'number', default: 12, min: 1, max: 100 },
    { name: 'shown', label: 'Pokaż', type: 'checkbox', default: ['image', 'excerpt'], from: 'shown' },
    { name: 'filters', label: 'Filtry', type: 'checkbox', default: [], from: 'filters' },
    { name: 'sort', label: 'Kolejność na początku', type: 'select', required: true, default: 'date', from: 'sorts' },
    { name: 'sorts', label: 'Kolejność do wyboru', type: 'checkbox', default: [], from: 'sorts' },
    { name: 'map', label: 'Mapa nad listą', type: 'toggle', default: false, help: 'Potrzebuje pola „Miejsce na mapie”.' },
  ],
  render,
};
