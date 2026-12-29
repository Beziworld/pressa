import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { all, get, insert, json, now, run } from '@/core/db';
import { mayRead } from '@/core/closed';
import { localFile } from '@/core/file-store';
import { labels, t } from '@/core/i18n';
import { findMedia, mediaUrl, type Media } from '@/core/media';
import { option } from '@/core/options';
import { version } from '@/core/page-cache';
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
/**
 * Newest episodes of one podcast. The podcast is chosen before the number, because a busy one next to
 * it would otherwise take all the places.
 */
export async function episodesOf(show: Show, limit = 1000): Promise<Episode[]> {
  const own = (
    await all<{ id: number; chosen: string | null }>(
      "SELECT p.id, m.value AS chosen FROM {posts} p LEFT JOIN {post_meta} m ON m.post_id = p.id AND m.name = 'pc_show' WHERE p.type = ? AND p.status = 'publish' AND p.password IS NULL ORDER BY p.published_at DESC, p.id DESC",
      EPISODE,
    )
  ).filter((row) => showOf({ pc_show: json<string>(row.chosen, '') })?.slug === show.slug);
  const list: Episode[] = [];
  const size = Math.min(200, limit);
  for (let at = 0; at < own.length && list.length < limit; at += size) {
    const part = own.slice(at, at + size);
    const posts = new Map(
      (await all<Post>(`SELECT * FROM {posts} WHERE id IN (${part.map(() => '?').join(', ')})`, ...part.map((row) => row.id))).map(
        (post) => [post.id, post],
      ),
    );
    const found = await Promise.all(part.map(async (row) => (posts.has(row.id) ? episodeOf(posts.get(row.id)!) : null)));
    list.push(...found.filter((one): one is Episode => !!one));
  }
  return list.slice(0, limit);
}
/** Where a podcast has come from and where it has gone. */
export interface Move {
  /** Name of the podcast from its first place, which stays the same everywhere. */ guid?: string;
  from?: string;
  to?: string;
  /** Whether another place may take the podcast over. */ open?: boolean;
}
export const MOVES = 'pc_moves';
export const movesOf = (): Record<string, Move> => option<Record<string, Move>>(MOVES, {});
/** Mark programs know an episode by. An episode brought from another place keeps the one it had there. */
export const guidOf = ({ fields, post }: Pick<Episode, 'fields' | 'post'>): string =>
  typeof fields._pc_guid === 'string' && fields._pc_guid.includes(':')
    ? fields._pc_guid.slice(fields._pc_guid.indexOf(':') + 1)
    : post.uuid;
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
/** How many times the address of a person has been changed. Every change makes the addresses before it useless. */
const turnOf = async (id: number): Promise<number> =>
  json<number>(
    (
      await get(
        "SELECT data FROM {plugin_records} WHERE plugin = 'podcast' AND kind = 'key' AND ref = ? ORDER BY id DESC LIMIT 1",
        String(id),
      )
    )?.data,
    0,
  );
const markOf = (id: number, turn: number): string => sign(`podcast-feed:${id}${turn ? `:${turn}` : ''}`).slice(0, 32);
export const personKey = async (user: Pick<User, 'id'>): Promise<string> => `${user.id}.${markOf(user.id, await turnOf(user.id))}`;
export const personOf = async (key: string): Promise<number> => {
  const [, id, mark] = /^(\d{1,10})\.([\w-]{32})$/.exec(key) ?? [];
  return id && timingSafeEqual(Buffer.from(mark), Buffer.from(markOf(Number(id), await turnOf(Number(id))))) ? Number(id) : 0;
};
/** Closes every address a person has had so far. The next one is made when the person looks at the page again. */
export async function renewKey(id: number): Promise<void> {
  const turn = (await turnOf(id)) + 1;
  const made = await insert('plugin_records', {
    plugin: 'podcast',
    kind: 'key',
    ref: String(id),
    data: JSON.stringify(turn),
    created_at: now(),
  });
  await run("DELETE FROM {plugin_records} WHERE plugin = 'podcast' AND kind = 'key' AND ref = ? AND id < ?", String(id), made);
}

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
interface Item {
  post: Post;
  xml: string;
}
/** Stands for the key of a person in items made once for everybody. */
const KEY = `key-${randomBytes(12).toString('hex')}`;
const FRESH = 600_000;
const store = globalThis as unknown as { __pressaFeeds?: Map<string, { mark: string; until: number; items: Promise<Item[]> }> };
/**
 * Items of a feed, remembered until something on the site changes. Programs ask for a feed every few
 * minutes, and each of them would otherwise have hundreds of episodes written out from the beginning.
 */
async function itemsOf(show: Show): Promise<Item[]> {
  const kept = (store.__pressaFeeds ??= new Map());
  const newest = await get("SELECT COUNT(*) AS many, MAX(updated_at) AS last FROM {posts} WHERE type = ? AND status = 'publish'", EPISODE);
  const mark = createHash('sha1')
    .update(JSON.stringify([version(), siteUrl('/'), newest?.many, newest?.last, show, KEY]))
    .digest('hex');
  const known = kept.get(show.slug);
  if (known?.mark === mark && known.until > Date.now()) return known.items;
  const items = makeItems(show);
  kept.set(show.slug, { mark, until: Date.now() + FRESH, items });
  // A failure is not worth remembering.
  items.catch(() => kept.delete(show.slug));
  return items;
}
async function makeItems(show: Show): Promise<Item[]> {
  const cover = await findMedia(show.cover);
  const key = KEY;
  return Promise.all(
    (await episodesOf(show, 500)).map(async (episode) => {
      const { post, fields, sound, seconds, chapters, guests } = episode;
      const [image, link] = [await findMedia(post.featured_id), escapeHtml(siteUrl(await permalink(post)))];
      const number = (name: string, tag: string): string =>
        Number(fields[name]) > 0
          ? `<itunes:${tag}>${Math.floor(Number(fields[name]))}</itunes:${tag}><podcast:${tag}>${Math.floor(Number(fields[name]))}</podcast:${tag}>`
          : '';
      // The items are kept for everybody, so they are made as for a guest, whoever asks first.
      const words = simple(await contentHtml(post, null)) || escapeHtml(post.excerpt || post.title);
      const xml = `<item><title>${escapeHtml(post.title)}</title><itunes:title>${escapeHtml(post.title)}</itunes:title><link>${link}</link><guid isPermaLink="false">${escapeHtml(guidOf(episode))}</guid><pubDate>${new Date(post.published_at!).toUTCString()}</pubDate><description>${cdata(words)}</description>${post.excerpt ? `<itunes:summary>${escapeHtml(plain(post.excerpt))}</itunes:summary>` : ''}<enclosure url="${escapeHtml(playUrl(episode, post.closed ? key : ''))}" length="${sound.bytes}" type="${sound.mime === 'audio/mp4' ? 'audio/x-m4a' : sound.mime}"/>${seconds ? `<itunes:duration>${seconds}</itunes:duration>` : ''}<itunes:explicit>${fields.pc_explicit ? 'true' : 'false'}</itunes:explicit><itunes:episodeType>${['full', 'trailer', 'bonus'].includes(fields.pc_kind) ? fields.pc_kind : 'full'}</itunes:episodeType>${number('pc_season', 'season')}${number('pc_number', 'episode')}${image && cover ? `<itunes:image href="${escapeHtml(siteUrl(`/pressa/podcast/cover/${image.id}.jpg`))}"/>` : ''}${chapters.length ? `<podcast:chapters url="${escapeHtml(siteUrl(`/pressa/podcast/chapters/${post.id}.json${post.closed ? `?key=${key}` : ''}`))}" type="application/json+chapters"/>` : ''}${readCues(String(fields.pc_transcript ?? '')).length ? `<podcast:transcript url="${escapeHtml(siteUrl(`/pressa/podcast/transcript/${post.id}.vtt${post.closed ? `?key=${key}` : ''}`))}" type="text/vtt"/>` : ''}${(
        await Promise.all(
          guests.map(async (guest) => {
            const photo = await findMedia(guest.photo);
            return `<podcast:person role="guest"${guest.url ? ` href="${escapeHtml(guest.url)}"` : ''}${photo ? ` img="${escapeHtml(siteUrl(mediaUrl(photo, 'medium')))}"` : ''}>${escapeHtml(guest.name)}</podcast:person>`;
          }),
        )
      ).join('')}</item>`;
      return { post, xml };
    }),
  );
}
/** The feed for Apple Podcasts, Spotify and other programs. With a key of a person it also holds episodes this person may hear. */
export async function feedXml(show: Show, person: User | null = null, key = ''): Promise<string> {
  const cover = await findMedia(show.cover);
  const items: string[] = [];
  for (const { post, xml } of await itemsOf(show))
    if (!post.closed) items.push(xml);
    else if (person && (await mayRead(post, person))) items.push(xml.replaceAll(KEY, key));
  const own = feedUrl(show);
  const move = movesOf()[show.slug] ?? {};
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>${escapeHtml(show.name)}</title><link>${escapeHtml(siteUrl('/'))}</link><atom:link href="${escapeHtml(feedUrl(show, key))}" rel="self" type="application/rss+xml"/><language>${escapeHtml(show.language || option('language'))}</language><description>${escapeHtml(show.about || show.name)}</description><itunes:author>${escapeHtml(show.author || option('site_title'))}</itunes:author>${show.email ? `<itunes:owner><itunes:name>${escapeHtml(show.author || option('site_title'))}</itunes:name><itunes:email>${escapeHtml(show.email)}</itunes:email></itunes:owner>` : ''}${cover ? `<itunes:image href="${escapeHtml(siteUrl(`/pressa/podcast/cover/${cover.id}.jpg`))}"/>` : ''}<itunes:category text="${escapeHtml(show.category in CATEGORIES ? show.category : 'Society & Culture')}"/><itunes:explicit>${show.explicit ? 'true' : 'false'}</itunes:explicit><itunes:type>${show.serial ? 'serial' : 'episodic'}</itunes:type>${show.copyright ? `<copyright>${escapeHtml(show.copyright)}</copyright>` : ''}${move.from && !key ? `<itunes:new-feed-url>${escapeHtml(own)}</itunes:new-feed-url>` : ''}<podcast:guid>${move.guid ?? feedGuid(own)}</podcast:guid><podcast:locked${show.email ? ` owner="${escapeHtml(show.email)}"` : ''}>${move.open ? 'no' : 'yes'}</podcast:locked>${key ? '<itunes:block>Yes</itunes:block>' : ''}${items.join('\n')}</channel></rss>`;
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
