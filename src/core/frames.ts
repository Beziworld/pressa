import { FRAME_HOSTS } from './embed.ts';
import { t } from './i18n.ts';
import { option } from './options.ts';
import { sign } from './render.ts';
import { escapeHtml } from './util.ts';

/**
 * Films and maps of other services weigh more than the whole page around them, and tell those
 * services who is reading. Until somebody clicks, a picture stands in their place, kept on this
 * server. Without scripts there is a plain link instead.
 */
const FILM = /^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})|^https:\/\/player\.vimeo\.com\/video\/(\d+)/;
export const filmOf = (source: string): { kind: 'youtube' | 'vimeo'; id: string } | null => {
  const found = FILM.exec(source);
  return found ? { kind: found[1] ? 'youtube' : 'vimeo', id: found[1] ?? found[2] } : null;
};
export const posterUrl = (kind: string, id: string): string =>
  `/pressa/poster?film=${kind}:${id}&key=${sign(`poster:${kind}:${id}`).slice(0, 20)}`;

export function laterFrames(html: string): string {
  if (!option('frames_later') || !html.includes('<iframe')) return html;
  return html.replace(/<iframe\b([^>]*)>\s*<\/iframe>/g, (whole, attributes: string) => {
    const source = /\ssrc="([^"]*)"/.exec(attributes)?.[1]?.replace(/&amp;/g, '&') ?? '';
    if (!URL.canParse(source) || !FRAME_HOSTS.includes(new URL(source).hostname)) return whole;
    const film = filmOf(source);
    const title = /\stitle="([^"]*)"/.exec(attributes)?.[1];
    const name = film ? (film.kind === 'youtube' ? 'YouTube' : 'Vimeo') : /spotify/.test(source) ? 'Spotify' : 'Google Maps';
    const outside = film
      ? film.kind === 'youtube'
        ? `https://www.youtube.com/watch?v=${film.id}`
        : `https://vimeo.com/${film.id}`
      : source;
    const label = film ? t('Odtwórz film') : /spotify/.test(source) ? t('Pokaż odtwarzacz') : t('Pokaż mapę');
    const picture = film ? `<img src="${escapeHtml(posterUrl(film.kind, film.id))}" alt="" loading="lazy" decoding="async">` : '';
    return `<div class="frame-later${film ? ' is-film' : ''}" data-use="frame" data-src="${escapeHtml(source)}" data-title="${title ?? escapeHtml(label)}">${picture}<a class="frame-open" href="${escapeHtml(outside)}" target="_blank" rel="noopener"><span class="frame-mark" aria-hidden="true"></span><span>${escapeHtml(label)}</span></a><small>${escapeHtml(t('Połączysz się wtedy z serwisem {name}.', { name }))}</small></div>`;
  });
}
