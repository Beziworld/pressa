import { labels, t } from '@/core/i18n';
import { byFact, whereFact } from '@/core/facts';
import type { Field } from '@/core/fields';
import { findMedia, imageTag, mediaUrl } from '@/core/media';
import type { Plugin } from '@/core/plugins';
import { permalink } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml } from '@/core/util';
import { option } from '@/core/options';
import { around, dayText, describe, entries, facts, isDay, say, styled, today } from '../shared/entry';

const WORK = 'work';
const KINDS: Record<string, string> = labels({
  book: 'Książka',
  album: 'Album',
  single: 'Utwór',
  film: 'Film',
  show: 'Spektakl',
  other: 'Inne',
});
const FIELDS: Field[] = [
  { name: 'wk_kind', label: 'Rodzaj', type: 'select', required: true, default: 'book', options: KINDS },
  { name: 'wk_who', label: 'Autor albo wykonawca', type: 'text', help: 'Kilka osób rozdziel przecinkami. Puste: nazwa witryny.' },
  { name: 'wk_day', label: 'Premiera', type: 'date' },
  { name: 'wk_by', label: 'Wydawca albo wytwórnia', type: 'text' },
  { name: 'wk_with', label: 'Z kim', type: 'text' },
  { name: 'wk_code', label: 'ISBN albo numer', type: 'text', when: { field: 'wk_kind', is: ['book', 'album', 'single'] } },
  { name: 'wk_pages', label: 'Liczba stron', type: 'number', min: 1, max: 20000, when: { field: 'wk_kind', is: ['book'] } },
  {
    name: 'wk_links',
    label: 'Gdzie kupić albo posłuchać',
    type: 'repeater',
    button: 'Dodaj miejsce',
    max: 30,
    fields: [
      { name: 'name', label: 'Nazwa', type: 'text', required: true },
      { name: 'url', label: 'Adres', type: 'url', required: true },
    ],
  },
  {
    name: 'wk_tracks',
    label: 'Lista utworów',
    type: 'repeater',
    button: 'Dodaj utwór',
    max: 100,
    when: { field: 'wk_kind', is: ['album', 'single'] },
    fields: [
      { name: 'title', label: 'Tytuł', type: 'text', required: true },
      { name: 'length', label: 'Czas', type: 'text', placeholder: '3:45' },
      { name: 'sound', label: 'Fragment do posłuchania', type: 'file' },
    ],
  },
  {
    name: 'wk_press',
    label: 'Recenzje',
    type: 'repeater',
    button: 'Dodaj cytat',
    max: 40,
    fields: [
      { name: 'text', label: 'Cytat', type: 'textarea', required: true },
      { name: 'who', label: 'Kto napisał', type: 'text', required: true },
      { name: 'url', label: 'Adres', type: 'url' },
    ],
  },
];
const rows = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const web = (value: unknown): string => (/^https?:\/\//.test(String(value ?? '')) ? escapeHtml(value) : '');
/** Who made a work. A site of one artist does not have to write its own name every time. */
const makers = (values: Record<string, any>): string[] => {
  const names = String(values.wk_who ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return names.length ? names : [option('site_title')];
};
const one = <T>(list: T[]): T | T[] => (list.length === 1 ? list[0] : list);
const span = (text: unknown): string | undefined => {
  const [, minutes, seconds] = /^(\d{1,3}):(\d\d)$/.exec(String(text ?? '').trim()) ?? [];
  return minutes ? `PT${Number(minutes)}M${Number(seconds)}S` : undefined;
};

export default {
  slug: 'works',
  name: 'Twórczość',
  version: '1.0.0',
  author: 'Beziworld Custom Development',
  description:
    'Książki, albumy, filmy i spektakle z premierą, listą utworów, recenzjami i miejscami, gdzie je kupić. Trasy prowadzi wtyczka Rezerwacje i wydarzenia, a materiały dla prasy Dokumenty do pobrania.',
  register(api) {
    api.addType({
      name: WORK,
      label: t('Dzieła'),
      singular: t('Dzieło'),
      slug: 'tworczosc',
      archive: true,
      supports: ['editor', 'excerpt', 'thumbnail', 'revisions'],
      taxonomies: [],
    });
    api.addPostFields('Dzieło', FIELDS, { types: [WORK] });
    styled(
      api,
      '.wk-tracks{display:grid;gap:10px;padding-left:1.4em}.wk-tracks audio{display:block;width:100%;max-width:420px;margin-top:6px}.wk-buy{display:flex;flex-wrap:wrap;gap:10px}',
    );
    around(api, WORK, async (_, values) => {
      const coming = isDay(values.wk_day) && values.wk_day > today(option('timezone'));
      const tracks = await Promise.all(
        rows(values.wk_tracks).map(async (row) => {
          const sound = await findMedia(Number([row?.sound].flat()[0]) || null);
          return row?.title
            ? `<li><b>${escapeHtml(row.title)}</b>${row.length ? ` <small>${escapeHtml(row.length)}</small>` : ''}${sound?.mime.startsWith('audio/') ? `<audio controls preload="none" src="${escapeHtml(mediaUrl(sound))}" aria-label="${escapeHtml(row.title)}"></audio>` : ''}</li>`
            : '';
        }),
      );
      return {
        before: `${coming ? `<p class="kit-note"><strong>${say('Premiera {date}', { date: dayText(values.wk_day) })}</strong></p>` : ''}${await facts(FIELDS.slice(0, 7), values)}<div class="wk-buy">${rows(
          values.wk_links,
        )
          .map((row) => (web(row?.url) ? `<a class="kit-button" href="${web(row.url)}" rel="noopener">${escapeHtml(row.name)}</a>` : ''))
          .join('')}</div>`,
        after: `${tracks.some(Boolean) ? `<h2>${say('Lista utworów')}</h2><ol class="wk-tracks">${tracks.join('')}</ol>` : ''}${
          rows(values.wk_press).length
            ? `<h2>${say('Recenzje')}</h2>${rows(values.wk_press)
                .map(
                  (row) =>
                    `<blockquote><p>${escapeHtml(row?.text ?? '')}</p><p><cite>${web(row?.url) ? `<a href="${web(row.url)}" rel="noopener">${escapeHtml(row.who)}</a>` : escapeHtml(row?.who ?? '')}</cite></p></blockquote>`,
                )
                .join('')}`
            : ''
        }`,
      };
    });
    describe(api, WORK, (post, values, url, image) => {
      const by = { '@id': `${siteUrl('/')}#organization` };
      const base = {
        name: post.title,
        url,
        description: post.excerpt || undefined,
        ...(image ? { image } : {}),
        ...(isDay(values.wk_day) ? { datePublished: values.wk_day } : {}),
      };
      if (values.wk_kind === 'book')
        return {
          '@type': 'Book',
          ...base,
          author: one(makers(values).map((name) => ({ '@type': 'Person', name }))),
          isbn: values.wk_code || undefined,
          numberOfPages: Number(values.wk_pages) || undefined,
          publisher: values.wk_by ? { '@type': 'Organization', name: values.wk_by } : undefined,
        };
      if (values.wk_kind === 'album' || values.wk_kind === 'single')
        return {
          '@type': values.wk_kind === 'album' ? 'MusicAlbum' : 'MusicRecording',
          ...base,
          byArtist: one(makers(values).map((name) => ({ '@type': 'MusicGroup', name }))),
          ...(values.wk_kind === 'album'
            ? {
                track: rows(values.wk_tracks)
                  .filter((row) => row?.title)
                  .map((row) => ({ '@type': 'MusicRecording', name: row.title, duration: span(row.length) })),
              }
            : {}),
        };
      return {
        '@type': values.wk_kind === 'film' ? 'Movie' : 'CreativeWork',
        ...base,
        creator: values.wk_who ? one(makers(values).map((name) => ({ '@type': 'Person', name }))) : by,
      };
    });
    api.addBlock({
      name: 'works-list',
      label: 'Dzieła',
      icon: 'star',
      category: 'dynamic',
      description: 'Okładki książek, płyt i filmów, od najnowszych.',
      keywords: 'książki albumy muzyka artysta autor',
      fields: [
        { name: 'kind', label: 'Rodzaj', type: 'select', default: '', options: { '': 'Wszystkie', ...KINDS } },
        { name: 'who', label: 'Tylko autor', type: 'text', help: 'Imię i nazwisko tak jak przy dziele. Puste: wszyscy.' },
      ],
      render: async (attributes) => {
        const who = String(attributes.who ?? '').trim();
        const list = await entries(WORK, 500, {
          only: [
            ...(attributes.kind ? [whereFact('wk_kind', { is: [attributes.kind] })] : []),
            ...(who ? [whereFact('wk_who', { has: who })] : []),
          ],
          by: byFact('wk_day', 'word', true),
        });
        return list.length
          ? `<ul class="kit-cards">${(
              await Promise.all(
                list.map(async ({ post, values }) => {
                  const href = escapeHtml(await permalink(post));
                  return `<li>${post.featured_id ? `<a href="${href}" tabindex="-1" aria-hidden="true">${await imageTag(post.featured_id, { size: 'medium', sizes: '300px', alt: '' })}</a>` : ''}<h3><a href="${href}">${escapeHtml(post.title)}</a></h3><p><small>${escapeHtml([String(values.wk_who ?? '').trim(), t(KINDS[values.wk_kind] ?? ''), isDay(values.wk_day) ? values.wk_day.slice(0, 4) : ''].filter(Boolean).join(', '))}</small></p></li>`;
                }),
              )
            ).join('')}</ul>`
          : `<p>${say('Nie ma tu jeszcze żadnych dzieł.')}</p>`;
      },
    });
  },
} satisfies Plugin;
