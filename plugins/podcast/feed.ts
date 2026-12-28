import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { all } from '@/core/db';
import { mayRead } from '@/core/closed';
import { localFile } from '@/core/file-store';
import { labels, t } from '@/core/i18n';
import { findMedia, mediaUrl, type Media } from '@/core/media';
import { option } from '@/core/options';
import { meta, permalink, type Post } from '@/core/posts';
import { contentHtml, sign, siteUrl } from '@/core/render';
import type { User } from '@/core/users';
import { escapeHtml, plain } from '@/core/util';
import { readCues, secondsFrom } from './sound';

export const EPISODE = 'odcinek';
/** Main categories of Apple; feeds with another name are refused. */
export const CATEGORIES = labels({
  Arts: 'Sztuka',
  Business: 'Biznes',
  Comedy: 'Komedia',
  Education: 'Edukacja',
  Fiction: 'Fikcja',
  Government: 'Administracja',
  History: 'Historia',
  'Health & Fitness': 'Zdrowie i forma',
  'Kids & Family': 'Dzieci i rodzina',
  Leisure: 'Czas wolny',
  Music: 'Muzyka',
  News: 'Wiadomości',
  'Religion & Spirituality': 'Religia i duchowość',
  Science: 'Nauka',
  'Society & Culture': 'Społeczeństwo i kultura',
  Sports: 'Sport',
  Technology: 'Technologia',
  'True Crime': 'Kryminalne',
  'TV & Film': 'Telewizja i film',
});
export interface Show {
  slug: string;
  name: string;
  about: string;
  author: string;
  email: string;
  cover: number | null;
  category: string;
  language: string;
  explicit: boolean;
  serial: boolean;
  copyright: string;
  apple: string;
  spotify: string;
  other: string;
}
export const showsOf = (): Show[] => {
  const rows = option<Record<string, any>>('plugin_podcast', {}).shows;
  return (Array.isArray(rows) ? rows : []).filter((row: any) => row?.name && /^[a-z0-9-]{1,60}$/.test(row?.slug ?? '')) as Show[];
};
/** Without a chosen show an episode belongs to the first one, so a site with one podcast has nothing to choose. */
export const showOf = (fields: Record<string, any>): Show | undefined =>
  showsOf().find((show) => show.slug === fields.pc_show) ?? showsOf()[0];
export interface Episode {
  post: Post;
  fields: Record<string, any>;
  sound: Media;
  seconds: number;
  chapters: { at: number; title: string; url: string }[];
  guests: { name: string; role: string; url: string; photo: number | null }[];
}
export async function episodeOf(post: Post): Promise<Episode | null> {
  const fields = await meta(post.id);
  const sound = await findMedia(Number(fields.pc_file) || null);
  if (!sound || !/^audio\/|^video\/mp4/.test(sound.mime)) return null;
  const chapters = (Array.isArray(fields.pc_chapters) ? fields.pc_chapters : [])
    .flatMap((row: any) => {
      const at = secondsFrom(row?.at);
      return at === null || !row?.title ? [] : [{ at, title: String(row.title), url: String(row.url ?? '') }];
    })
    .sort((a: { at: number }, b: { at: number }) => a.at - b.at);
  return {
    post,
    fields,
    sound,
    seconds: secondsFrom(fields.pc_length) ?? (Number(fields._pc_seconds) || 0),
    chapters,
    guests: (Array.isArray(fields.pc_guests) ? fields.pc_guests : []).filter((row: any) => row?.name),
  };
}
export async function episodesOf(show: Show, limit = 1000): Promise<Episode[]> {
  const posts = await all<Post>(
    "SELECT * FROM {posts} WHERE type = ? AND status = 'publish' AND password IS NULL ORDER BY published_at DESC LIMIT ?",
    EPISODE,
    limit,
  );
  return (await Promise.all(posts.map(episodeOf))).filter((one): one is Episode => !!one && showOf(one.fields)?.slug === show.slug);
}
const EXTENSIONS: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
};
/** Address of a recording that counts who has listened. A key opens an episode meant for some people. */
export const playUrl = (episode: Episode, key = ''): string =>
  siteUrl(`/pressa/podcast/play/${episode.post.id}.${EXTENSIONS[episode.sound.mime] ?? 'mp3'}${key ? `?key=${key}` : ''}`);
export const personKey = (user: Pick<User, 'id'>): string => `${user.id}.${sign(`podcast-feed:${user.id}`).slice(0, 32)}`;
export const personOf = (key: string): number => {
  const [id, mark] = key.split('.');
  return /^\d+$/.test(id ?? '') && mark === sign(`podcast-feed:${id}`).slice(0, 32) ? Number(id) : 0;
};

/** Name of a feed that never changes, made of its address by the rules of Podcasting 2.0. */
export function feedGuid(address: string): string {
  const space = Buffer.from('ead4c236bf5858c6a2c6a6b28d128cb6', 'hex');
  const hash = createHash('sha1')
    .update(space)
    .update(address.replace(/^https?:\/\//, '').replace(/\/+$/, ''))
    .digest()
    .subarray(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hash.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
export const feedUrl = (show: Show, key = ''): string => siteUrl(`/pressa/podcast/feed/${show.slug}.xml${key ? `?key=${key}` : ''}`);
const cdata = (value: string): string => `<![CDATA[${value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
/** Apple shows a few tags in descriptions, and the rest would be printed as text. */
const simple = (html: string): string =>
  html
    .replace(/<(script|style|figure|iframe|form)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?!\/?(p|ol|ul|li|a|b|i|strong|em|br)\b)[^>]*>/gi, '')
    .replace(/\s(?!href=)[a-z-]+="[^"]*"/gi, '')
    .replace(/(\shref=")(\/(?!\/))/g, (_, start: string, slash: string) => `${start}${siteUrl('')}${slash}`)
    .trim()
    .slice(0, 9000);
/** The feed for Apple Podcasts, Spotify and other programs. With a key of a person it also holds episodes this person may hear. */
export async function feedXml(show: Show, person: User | null = null, key = ''): Promise<string> {
  const cover = await findMedia(show.cover);
  const list: Episode[] = [];
  for (const episode of await episodesOf(show, 500))
    if (!episode.post.closed || (person && (await mayRead(episode.post, person)))) list.push(episode);
  const items = await Promise.all(
    list.map(async (episode) => {
      const { post, fields, sound, seconds, chapters, guests } = episode;
      const [image, link] = [await findMedia(post.featured_id), escapeHtml(siteUrl(await permalink(post)))];
      const number = (name: string, tag: string): string =>
        Number(fields[name]) > 0
          ? `<itunes:${tag}>${Math.floor(Number(fields[name]))}</itunes:${tag}><podcast:${tag}>${Math.floor(Number(fields[name]))}</podcast:${tag}>`
          : '';
      const words = simple(await contentHtml({ ...post, content: post.content })) || escapeHtml(post.excerpt || post.title);
      return `<item><title>${escapeHtml(post.title)}</title><itunes:title>${escapeHtml(post.title)}</itunes:title><link>${link}</link><guid isPermaLink="false">${escapeHtml(post.uuid)}</guid><pubDate>${new Date(post.published_at!).toUTCString()}</pubDate><description>${cdata(words)}</description>${post.excerpt ? `<itunes:summary>${escapeHtml(plain(post.excerpt))}</itunes:summary>` : ''}<enclosure url="${escapeHtml(playUrl(episode, post.closed ? key : ''))}" length="${sound.bytes}" type="${sound.mime === 'audio/mp4' ? 'audio/x-m4a' : sound.mime}"/>${seconds ? `<itunes:duration>${seconds}</itunes:duration>` : ''}<itunes:explicit>${fields.pc_explicit ? 'true' : 'false'}</itunes:explicit><itunes:episodeType>${['full', 'trailer', 'bonus'].includes(fields.pc_kind) ? fields.pc_kind : 'full'}</itunes:episodeType>${number('pc_season', 'season')}${number('pc_number', 'episode')}${image && cover ? `<itunes:image href="${escapeHtml(siteUrl(`/pressa/podcast/cover/${image.id}.jpg`))}"/>` : ''}${chapters.length ? `<podcast:chapters url="${escapeHtml(siteUrl(`/pressa/podcast/chapters/${post.id}.json${post.closed ? `?key=${key}` : ''}`))}" type="application/json+chapters"/>` : ''}${readCues(String(fields.pc_transcript ?? '')).length ? `<podcast:transcript url="${escapeHtml(siteUrl(`/pressa/podcast/transcript/${post.id}.vtt${post.closed ? `?key=${key}` : ''}`))}" type="text/vtt"/>` : ''}${(
        await Promise.all(
          guests.map(async (guest) => {
            const photo = await findMedia(guest.photo);
            return `<podcast:person role="guest"${guest.url ? ` href="${escapeHtml(guest.url)}"` : ''}${photo ? ` img="${escapeHtml(siteUrl(mediaUrl(photo, 'medium')))}"` : ''}>${escapeHtml(guest.name)}</podcast:person>`;
          }),
        )
      ).join('')}</item>`;
    }),
  );
  const own = feedUrl(show);
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>${escapeHtml(show.name)}</title><link>${escapeHtml(siteUrl('/'))}</link><atom:link href="${escapeHtml(feedUrl(show, key))}" rel="self" type="application/rss+xml"/><language>${escapeHtml(show.language || option('language'))}</language><description>${escapeHtml(show.about || show.name)}</description><itunes:author>${escapeHtml(show.author || option('site_title'))}</itunes:author>${show.email ? `<itunes:owner><itunes:name>${escapeHtml(show.author || option('site_title'))}</itunes:name><itunes:email>${escapeHtml(show.email)}</itunes:email></itunes:owner>` : ''}${cover ? `<itunes:image href="${escapeHtml(siteUrl(`/pressa/podcast/cover/${cover.id}.jpg`))}"/>` : ''}<itunes:category text="${escapeHtml(show.category in CATEGORIES ? show.category : 'Society & Culture')}"/><itunes:explicit>${show.explicit ? 'true' : 'false'}</itunes:explicit><itunes:type>${show.serial ? 'serial' : 'episodic'}</itunes:type>${show.copyright ? `<copyright>${escapeHtml(show.copyright)}</copyright>` : ''}<podcast:guid>${feedGuid(own)}</podcast:guid><podcast:locked${show.email ? ` owner="${escapeHtml(show.email)}"` : ''}>yes</podcast:locked>${key ? '<itunes:block>Yes</itunes:block>' : ''}${items.join('\n')}</channel></rss>`;
}
/** Covers in the size and kind Apple takes: a square of 1400 to 3000 pixels, a JPEG without transparency. */
export async function coverJpeg(media: Media): Promise<Buffer> {
  const side = Math.min(3000, Math.max(1400, Math.min(media.width ?? 1400, media.height ?? 1400)));
  return sharp(await readFile(await localFile(media)))
    .rotate()
    .resize({ width: side, height: side, fit: 'cover' })
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .jpeg({ quality: 82 })
    .toBuffer();
}
export interface Note {
  good: boolean;
  text: string;
}
/** What the catalogues would refuse, said before anybody sends the feed to them. */
export async function check(show: Show): Promise<Note[]> {
  const notes: Note[] = [];
  const say = (good: boolean, text: string): void => void notes.push({ good, text });
  const cover = await findMedia(show.cover);
  if (!cover) say(false, t('Dodaj okładkę. Bez niej żaden katalog nie przyjmie podcastu.'));
  else if (Math.min(cover.width ?? 0, cover.height ?? 0) < 1400)
    say(false, t('Okładka jest za mała: potrzebuje co najmniej 1400 × 1400 px.'));
  else say(true, cover.width === cover.height ? t('Okładka ma dobry rozmiar.') : t('Okładka nie jest kwadratem, więc ją przytniemy.'));
  say(
    !!show.about && show.about.length > 20,
    show.about && show.about.length > 20 ? t('Podcast ma opis.') : t('Opisz podcast w kilku zdaniach.'),
  );
  say(
    !!show.email,
    show.email
      ? t('Jest adres właściciela, na który Spotify i Apple wyślą kod.')
      : t('Podaj e-mail właściciela. Spotify wyśle na niego kod potwierdzający.'),
  );
  say(show.category in CATEGORIES, show.category in CATEGORIES ? t('Kategoria jest wybrana.') : t('Wybierz kategorię.'));
  const episodes = await episodesOf(show, 300);
  const open = episodes.filter((episode) => !episode.post.closed);
  say(
    open.length > 0,
    open.length ? t('Odcinki w kanale: {count}.', { count: open.length }) : t('Opublikuj co najmniej jeden odcinek dla wszystkich.'),
  );
  for (const episode of open) {
    if (!episode.seconds) say(false, t('{title}: nie znamy długości. Wpisz ją w polach odcinka.', { title: episode.post.title }));
    if (!['audio/mpeg', 'audio/mp4', 'video/mp4'].includes(episode.sound.mime))
      say(false, t('{title}: Apple przyjmuje tylko MP3, M4A i MP4.', { title: episode.post.title }));
    if (episode.sound.access)
      say(false, t('{title}: plik jest zamknięty dla gości. Zmień to w bibliotece.', { title: episode.post.title }));
  }
  if (!siteUrl('/').startsWith('https:')) say(false, t('Strona nie działa przez HTTPS, a katalogi tego wymagają.'));
  return notes;
}
