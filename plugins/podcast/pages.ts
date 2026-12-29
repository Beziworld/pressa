import { mayRead } from '@/core/closed';
import { language, t } from '@/core/i18n';
import { findMedia, imageTag, mediaUrl } from '@/core/media';
import { findPost, formatDate, permalink, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { escapeHtml, safeUrl } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { episodeOf, episodesOf, feedUrl, personKey, showOf, showsOf, type Episode, type Show } from './feed';
import { clock, readCues } from './sound';

const say = (text: string, values?: Record<string, string | number>): string => escapeHtml(t(text, values));
const placeOf = (episode: Episode): string =>
  [
    Number(episode.fields.pc_season) ? t('Sezon {number}', { number: Number(episode.fields.pc_season) }) : '',
    Number(episode.fields.pc_number) ? t('Odcinek {number}', { number: Number(episode.fields.pc_number) }) : '',
  ]
    .filter(Boolean)
    .join(', ');
/** Address the browser asks for. It stays on this site, so the counting of plays needs no foreign script. */
const source = (episode: Episode): string => `/pressa/podcast/play/${episode.post.id}.mp3`;
export async function playerHtml(episode: Episode): Promise<string> {
  const { post, chapters, seconds } = episode;
  const image = await findMedia(post.featured_id || showOf(episode.fields)?.cover);
  const data = {
    id: post.id,
    title: post.title,
    url: await permalink(post),
    image: image ? mediaUrl(image, 'medium') : '',
    chapters: chapters.map(({ at, title }) => ({ at, title })),
  };
  return `<div class="pc-player" data-plugin="podcast" data-pc="${escapeHtml(JSON.stringify(data))}"><audio controls preload="none" src="${source(episode)}" aria-label="${escapeHtml(post.title)}"></audio><div class="pc-more" hidden><label>${say('Szybkość')} <select data-pc-speed>${[0.8, 1, 1.2, 1.5, 1.8, 2].map((speed) => `<option value="${speed}"${speed === 1 ? ' selected' : ''}>${speed.toLocaleString(language())}×</option>`).join('')}</select></label><button type="button" class="ghost" data-pc-jump="-15">${say('15 s wstecz')}</button><button type="button" class="ghost" data-pc-jump="30">${say('30 s dalej')}</button><button type="button" class="ghost" data-pc-window>${say('W osobnym oknie')}</button></div>${seconds ? `<p class="pc-note">${say('Długość: {time}', { time: clock(seconds) })}</p>` : ''}</div>`;
}
async function linksHtml(show: Show): Promise<string> {
  const links = [
    [show.apple, 'Apple Podcasts'],
    [show.spotify, 'Spotify'],
    ...String(show.other ?? '')
      .split('\n')
      .map((line) => /^\s*(\S+)\s+(.+?)\s*$/.exec(line))
      .flatMap((found): [string, string][] => (found ? [[found[1], found[2]]] : [])),
  ].filter(([url]) => /^https?:/.test(safeUrl(url ?? '')));
  return `<p class="pc-links">${say('Słuchaj też w:')} ${[...links.map(([url, name]) => `<a href="${escapeHtml(url)}" rel="noopener">${escapeHtml(name)}</a>`), `<a href="${escapeHtml(feedUrl(show))}">RSS</a>`].join(' ')}</p>`;
}
/** Player, chapters, guests and the text of what is said. Stands on the page of an episode. */
export async function episodeHtml(post: Post): Promise<string> {
  const episode = await episodeOf(post);
  if (!episode) return currentVisit()?.user ? `<p class="pc-message">${say('Dodaj plik z nagraniem w polach odcinka.')}</p>` : '';
  if (!(await mayRead(post, currentVisit()?.user))) return '';
  const show = showOf(episode.fields);
  const { chapters, guests } = episode;
  const cues = readCues(String(episode.fields.pc_transcript ?? ''));
  // Sentences said within half a minute stand together, or the page would be a ladder of short lines.
  const parts: { from: number; text: string }[] = [];
  for (const cue of cues) {
    const last = parts.at(-1);
    if (last && cue.from - last.from < 30) last.text += ` ${cue.text}`;
    else parts.push({ from: cue.from, text: cue.text });
  }
  const people = await Promise.all(
    guests.map(
      async (guest) =>
        `<li>${guest.photo ? await imageTag(guest.photo, { size: 'medium', sizes: '64px', alt: '' }) : ''}<span>${guest.url ? `<a href="${escapeHtml(safeUrl(guest.url))}" rel="noopener">${escapeHtml(guest.name)}</a>` : `<b>${escapeHtml(guest.name)}</b>`}${guest.role ? `<br><small>${escapeHtml(guest.role)}</small>` : ''}</span></li>`,
    ),
  );
  const facts = {
    '@context': 'https://schema.org',
    '@type': 'PodcastEpisode',
    url: siteUrl(await permalink(post)),
    name: post.title,
    datePublished: post.published_at,
    description: post.excerpt || undefined,
    ...(episode.seconds ? { timeRequired: `PT${Math.floor(episode.seconds / 60)}M${episode.seconds % 60}S` } : {}),
    ...(post.closed
      ? { isAccessibleForFree: false }
      : { associatedMedia: { '@type': 'MediaObject', contentUrl: siteUrl(source(episode)) } }),
    ...(show ? { partOfSeries: { '@type': 'PodcastSeries', name: show.name, url: siteUrl('/') } } : {}),
  };
  return `<section class="pc" id="listen" aria-label="${say('Odcinek podcastu')}">${placeOf(episode) ? `<p class="pc-note">${escapeHtml(placeOf(episode))}</p>` : ''}${await playerHtml(episode)}${chapters.length ? `<h2>${say('Rozdziały')}</h2><ol class="pc-chapters">${chapters.map((chapter) => `<li><button type="button" class="ghost" data-pc-at="${chapter.at}" disabled>${clock(chapter.at)}</button> ${chapter.url ? `<a href="${escapeHtml(safeUrl(chapter.url))}" rel="noopener">${escapeHtml(chapter.title)}</a>` : escapeHtml(chapter.title)}</li>`).join('')}</ol>` : ''}${people.length ? `<h2>${say('Goście')}</h2><ul class="pc-guests">${people.join('')}</ul>` : ''}${show ? await linksHtml(show) : ''}${parts.length ? `<details class="pc-words"><summary>${say('Zapis rozmowy')}</summary>${parts.map((part) => `<p><button type="button" class="ghost" data-pc-at="${Math.floor(part.from)}" disabled>${clock(part.from)}</button> ${escapeHtml(part.text)}</p>`).join('')}</details>` : ''}<script type="application/ld+json">${JSON.stringify(facts).replace(/</g, '\\u003c')}</script></section>`;
}
export async function listHtml(slug: string, count: number, season: number): Promise<string> {
  const show = showsOf().find((one) => one.slug === slug) ?? showsOf()[0];
  if (!show) return currentVisit()?.user ? `<p class="pc-message">${say('Dodaj podcast w ustawieniach wtyczki.')}</p>` : '';
  const user = currentVisit()?.user;
  const list = (await episodesOf(show)).filter((episode) => !season || Number(episode.fields.pc_season) === season).slice(0, count);
  const items = await Promise.all(
    list.map(async (episode) => {
      const open = await mayRead(episode.post, user);
      return `<li><h3><a href="${escapeHtml(await permalink(episode.post))}">${escapeHtml(episode.post.title)}</a></h3><p class="pc-note">${escapeHtml([placeOf(episode), formatDate(episode.post.published_at!, { dateStyle: 'medium' }), episode.seconds ? clock(episode.seconds) : ''].filter(Boolean).join(' · '))}</p>${open ? await playerHtml(episode) : `<p class="pc-note">${say('Odcinek dla wspierających')}</p>`}</li>`;
    }),
  );
  return `<section class="pc"><div class="pc-show">${show.cover ? await imageTag(show.cover, { size: 'medium', sizes: '180px', alt: '' }) : ''}<div><h2>${escapeHtml(show.name)}</h2><p>${escapeHtml(show.about ?? '').replace(/\n/g, '<br>')}</p>${await linksHtml(show)}</div></div><ol class="pc-list">${items.join('')}</ol></section>`;
}
/** The address a supporter pastes into a program for podcasts. Only its owner sees it. */
export async function privateHtml(slug: string): Promise<string> {
  const user = currentVisit()?.user;
  const show = showsOf().find((one) => one.slug === slug) ?? showsOf()[0];
  if (!show) return '';
  if (!user)
    return `<section class="pc"><p>${say('Zaloguj się, aby dostać własny adres kanału z odcinkami dla wspierających.')}</p><p><a class="button" href="/admin/login">${say('Zaloguj się')}</a></p></section>`;
  const url = feedUrl(show, await personKey(user));
  return `<section class="pc" data-plugin="podcast"><h2>${say('Twój kanał')}</h2><p>${say('Wklej ten adres w programie do podcastów. Nie przekazuj go nikomu, bo otwiera odcinki tylko dla Ciebie.')}</p><p><input class="pc-address" readonly value="${escapeHtml(url)}" aria-label="${say('Adres kanału')}"></p><p><a class="button" href="${escapeHtml(url.replace(/^https?:/, 'podcast:'))}">${say('Otwórz w programie')}</a></p><form method="post" action="/pressa/podcast/key"><p class="pc-note">${say('Ktoś poznał Twój adres? Zmień go. Dotychczasowy przestanie działać, a nowy wkleisz w programie jeszcze raz.')}</p><p><button class="ghost">${say('Zmień adres')}</button></p></form></section>`;
}
export const findEpisode = async (id: number): Promise<Episode | null> => {
  const post = await findPost(id);
  return post?.status === 'publish' && !post.password ? episodeOf(post) : null;
};
