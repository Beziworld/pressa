import { t } from '../t';
import { row, switcher } from './controls';
import { h } from './dom';
import { isLanguage } from './marks';
import { changed } from './pictures';
import type { Tools } from './setup';

export interface Track {
  src: string;
  lang?: string;
}
const LANGUAGES = 'bg cs da de el en es et fi fr hr hu it ja lt lv nb nl pl pt ro ru sk sl sv tr uk zh'.split(' ');
/**
 * The language named in a file of subtitles, such as `film.de.vtt` or `film_en-GB.srt`. The library
 * ends names with a mark of its own, as in `film-de-1a2b3c.vtt`. Only languages from the list
 * count, because words like `to` or `no` look like codes as well.
 */
export function languageOf(address: string): string {
  const code = /[._-]([a-z]{2}(?:-[a-z]{2})?)(?:-[0-9a-f]{6})?\.(?:vtt|srt)$/i.exec(address.split(/[?#]/)[0])?.[1] ?? '';
  return isLanguage(code) && LANGUAGES.includes(code.slice(0, 2).toLowerCase())
    ? code.replace(/-(.+)$/, (_, land: string) => `-${land.toUpperCase()}`)
    : '';
}

/** Settings of a film from the library: the picture before it starts, playing again and subtitles in every language it has. */
export function videoControls(
  attrs: Record<string, any>,
  tools: Pick<Tools, 'pickMedia'>,
  set: (attributes: Record<string, any>) => void,
): HTMLElement[] {
  let tracks: Track[] = Array.isArray(attrs.tracks) ? attrs.tracks : [];
  /** The fields stay on the screen while one of them is in use, so the next change has to start from the latest list. */
  const store = (next: Track[]): void => {
    tracks = next;
    set({ tracks });
  };
  const names = new Intl.DisplayNames([document.documentElement.lang || 'pl'], { type: 'language' });
  const poster = h(
    'button',
    {
      type: 'button',
      onclick: async () => {
        const [item] = await tools.pickMedia('image/');
        if (item?.url) set({ poster: item.url });
      },
    },
    attrs.poster ? t('Zmień plakat') : t('Wybierz plakat'),
  );
  const add = h(
    'button',
    {
      type: 'button',
      onclick: async () => {
        const [item] = await tools.pickMedia('text/vtt');
        if (item?.url) store([...tracks, { src: item.url, lang: languageOf(item.url) }]);
      },
    },
    tracks.length ? t('Dodaj napisy w innym języku') : t('Wybierz plik z napisami'),
  );
  return [
    row(
      t('Plakat'),
      h(
        'div',
        { className: 'fields' },
        ...(attrs.poster ? [h('img', { className: 'ed-poster', src: attrs.poster, alt: '' })] : []),
        h(
          'div',
          { className: 'inline' },
          poster,
          ...(attrs.poster ? [h('button', { type: 'button', className: 'plain', onclick: () => set({ poster: null }) }, t('Usuń'))] : []),
        ),
      ),
      t('Obraz widoczny, zanim film ruszy.'),
    ),
    switcher(t('Odtwarzaj w kółko'), !!attrs.loop, (loop) => set({ loop })),
    row(
      t('Napisy'),
      h(
        'div',
        { className: 'fields' },
        ...tracks.map((track, index) => {
          const list = h(
            'select',
            { 'aria-label': t('Język napisów {value}', { value: index + 1 }) },
            h('option', { value: '' }, t('Język niepodany')),
            ...[...new Set([...LANGUAGES, ...(isLanguage(track.lang) ? [track.lang] : [])])].map((code) =>
              h('option', { value: code, selected: code === track.lang }, names.of(code) ?? code),
            ),
          );
          list.onchange = () => store(changed(tracks, index, { lang: list.value }));
          return h(
            'div',
            { className: 'ed-track' },
            h('small', {}, String(track.src).split('/').at(-1) ?? ''),
            h(
              'div',
              { className: 'inline' },
              list,
              h('button', { type: 'button', className: 'plain', onclick: () => store(tracks.filter((_, at) => at !== index)) }, t('Usuń')),
            ),
          );
        }),
        add,
      ),
      t('VTT albo SRT z biblioteki. Potrzebują ich osoby niesłyszące i każdy, kto ogląda bez dźwięku.'),
    ),
  ];
}
