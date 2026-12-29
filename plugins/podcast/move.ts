import { XMLParser } from 'fast-xml-parser';
import { all } from '@/core/db';
import { t } from '@/core/i18n';
import { holdActions } from '@/core/hooks';
import { MIME, storeFile, type Media } from '@/core/media';
import { option, setOption } from '@/core/options';
import { requestOutside } from '@/core/outside';
import { savePost } from '@/core/posts';
import { JobStop } from '@/core/queue';
import { siteUrl } from '@/core/render';
import { cleanHtml, escapeHtml, plain, slugify } from '@/core/util';
import { CATEGORIES, EPISODE, episodesOf, feedGuid, feedUrl, guidOf, movesOf, MOVES, type Move, type Show } from './feed';
import { readCues, secondsFrom, toVtt } from './sound';

/** A podcast read from the feed of another place. */
export interface OldEpisode {
  guid: string;
  title: string;
  html: string;
  summary: string;
  date: string | null;
  file: string;
  bytes: number;
  mime: string;
  length: string;
  explicit: boolean;
  kind: string;
  season: number;
  number: number;
  image: string;
  chapters: string;
  transcript: string;
  people: { name: string; role: string; url: string }[];
}
export interface OldShow {
  name: string;
  about: string;
  author: string;
  email: string;
  cover: string;
  category: string;
  language: string;
  explicit: boolean;
  serial: boolean;
  copyright: string;
  guid: string;
  locked: boolean;
  episodes: OldEpisode[];
}
const FEED_LIMIT = 30 * 1048576;
const WAIT = 60_000;
/** A recording of a few hours over a slow line still has to arrive. */
const FILE_WAIT = 600_000;
const rows = (value: unknown): any[] => (value === undefined || value === '' ? [] : [value].flat());
const word = (value: unknown): string => {
  const one = rows(value)[0];
  return String(one && typeof one === 'object' ? (one['#text'] ?? '') : (one ?? '')).trim();
};
const mark = (value: unknown, name: string): string => String(rows(value)[0]?.[`@${name}`] ?? '').trim();
const yes = (value: unknown): boolean => /^(yes|true|explicit)$/i.test(word(value));
const web = (address: string): string => (/^https?:\/\//i.test(address) && URL.canParse(address) ? address : '');

/** Reads a feed of a podcast. Throws when it is something else, so nobody waits for an import of nothing. */
export function readFeed(source: string, address: string): OldShow {
  if (/<!DOCTYPE|<!ENTITY/i.test(source.slice(0, 5000))) throw new Error('Plik zawiera niedozwolone deklaracje.');
  let channel: any;
  try {
    channel = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, htmlEntities: true }).parse(source)
      ?.rss?.channel;
  } catch {
    /* said below */
  }
  const episodes = rows(channel?.item).flatMap((item): OldEpisode[] => {
    const file = web(mark(item.enclosure, 'url'));
    if (!file) return [];
    const html = word(item['content:encoded']) || word(item.description) || word(item['itunes:summary']);
    const date = Date.parse(word(item.pubDate));
    return [
      {
        guid: word(item.guid) || file,
        title: plain(word(item.title) || word(item['itunes:title'])) || t('Odcinek'),
        html: cleanHtml(
          /<\w+[\s/>]/.test(html)
            ? html
            : html
                .split(/\n{2,}/)
                .filter((part) => part.trim())
                .map((part) => `<p>${escapeHtml(part.trim()).replace(/\n/g, '<br>')}</p>`)
                .join('\n'),
        ),
        summary: plain(word(item['itunes:subtitle'])).slice(0, 500),
        date: Number.isNaN(date) ? null : new Date(date).toISOString(),
        file,
        bytes: Number(mark(item.enclosure, 'length')) || 0,
        mime: mark(item.enclosure, 'type').toLowerCase(),
        length: secondsFrom(word(item['itunes:duration'])) === null ? '' : word(item['itunes:duration']),
        explicit: yes(item['itunes:explicit']),
        kind: ['trailer', 'bonus'].includes(word(item['itunes:episodeType'])) ? word(item['itunes:episodeType']) : 'full',
        season: Math.max(0, Math.trunc(Number(word(item['itunes:season'])) || 0)),
        number: Math.max(0, Math.trunc(Number(word(item['itunes:episode'])) || 0)),
        image: web(mark(item['itunes:image'], 'href')),
        chapters: web(mark(item['podcast:chapters'], 'url')),
        transcript: web(
          String(
            rows(item['podcast:transcript']).find((one) => /vtt|srt|subrip/i.test(`${one?.['@type']} ${one?.['@url']}`))?.['@url'] ?? '',
          ),
        ),
        people: rows(item['podcast:person'])
          .map((one) => ({ name: plain(word(one)), role: String(one?.['@role'] ?? ''), url: web(String(one?.['@href'] ?? '')) }))
          .filter((one) => one.name && !/^(host|co-host)$/i.test(one.role))
          .slice(0, 30),
      },
    ];
  });
  if (!channel || !episodes.length) throw new Error('Pod tym adresem nie ma kanału podcastu z odcinkami.');
  const category = mark(channel['itunes:category'], 'text');
  return {
    name: plain(word(channel.title)) || new URL(address).host,
    about: plain(word(channel.description) || word(channel['itunes:summary'])).slice(0, 4000),
    author: plain(word(channel['itunes:author'])),
    email: word(rows(channel['itunes:owner'])[0]?.['itunes:email']),
    cover: web(mark(channel['itunes:image'], 'href')) || web(word(rows(channel.image)[0]?.url)),
    category: Object.hasOwn(CATEGORIES, category) ? category : 'Society & Culture',
    language: word(channel.language).slice(0, 10),
    explicit: yes(channel['itunes:explicit']),
    serial: word(channel['itunes:type']) === 'serial',
    copyright: plain(word(channel.copyright)),
    // The name of a podcast goes with it from place to place; one that has none gets it from its first address.
    guid: /^[0-9a-f-]{36}$/i.test(word(channel['podcast:guid'])) ? word(channel['podcast:guid']).toLowerCase() : feedGuid(address),
    locked: word(channel['podcast:locked']) === 'yes',
    episodes,
  };
}
async function fetchBytes(address: string, limit: number, wait: number): Promise<{ body: Buffer; type: string }> {
  const answer = await requestOutside(address, { limit, signal: AbortSignal.timeout(wait) });
  if (answer.status !== 200) throw new Error(t('serwer odpowiedział {status}', { status: answer.status }));
  return { body: answer.body, type: (answer.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() };
}
export async function fetchFeed(address: string): Promise<OldShow> {
  if (!web(address)) throw new Error('Podaj pełny adres kanału, na przykład https://example.com/feed.xml.');
  return readFeed((await fetchBytes(address, FEED_LIMIT, WAIT)).body.toString(), address);
}

export const saveMove = async (slug: string, move: Move): Promise<void> => {
  await setOption(MOVES, { ...movesOf(), [slug]: move });
};
const EXTENSIONS: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'video/mp4': 'mp4',
  'video/x-m4v': 'mp4',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
/** A file of another place in the library. One brought earlier is used again. */
async function bring(address: string, type: string, author: number, title: string): Promise<Media> {
  const [known] = await all<Media>('SELECT * FROM {media} WHERE source_url = ? AND trashed_at IS NULL ORDER BY id LIMIT 1', address);
  if (known) return known;
  const { body, type: said } = await fetchBytes(address, option('upload_max_mb') * 1048576, FILE_WAIT);
  const place = new URL(address).pathname;
  let last = place.split('/').at(-1) ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    /* the name stays as it is */
  }
  const extension = last.split('.').at(-1)!.toLowerCase();
  const kind = Object.hasOwn(MIME, extension) && last.includes('.') ? extension : (EXTENSIONS[type] ?? EXTENSIONS[said] ?? 'mp3');
  return storeFile(`${(slugify(title) || 'odcinek').slice(0, 80)}.${kind}`, body, author, { title, source_url: address });
}

/** Adds the podcast to the settings under a name of its own and returns that name. */
export async function addShow(old: OldShow, address: string, wanted: string, author: number): Promise<string> {
  const settings = option<Record<string, any>>('plugin_podcast', {});
  const shows: Show[] = Array.isArray(settings.shows) ? settings.shows : [];
  const earlier = Object.entries(movesOf()).find(([slug, move]) => move.from === address && shows.some((show) => show.slug === slug));
  if (earlier) return earlier[0];
  const base =
    slugify(wanted || old.name)
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 50) || 'podcast';
  let slug = base;
  for (let suffix = 2; shows.some((show) => show.slug === slug); suffix++) slug = `${base}-${suffix}`;
  if (shows.length >= 20) throw new Error('Możesz mieć najwyżej 20 podcastów.');
  const cover = old.cover ? await bring(old.cover, 'image/jpeg', author, old.name).catch(() => null) : null;
  const show = {
    name: old.name,
    slug,
    about: old.about,
    cover: cover?.id ?? null,
    author: old.author,
    email: old.email,
    category: old.category,
    language: old.language,
    explicit: old.explicit,
    serial: old.serial,
    copyright: old.copyright,
    apple: '',
    spotify: '',
    other: '',
  };
  await setOption('plugin_podcast', { ...settings, shows: [...shows, show] });
  await saveMove(slug, { guid: old.guid, from: address });
  return slug;
}
export interface Moving {
  at?: number;
  made?: number;
  problems?: string[];
}
/**
 * Brings episodes one after another until the time is over. Everything already here is recognised by
 * its mark, so work that was cut short goes on where it stopped. Returns true when nothing is left.
 */
export async function moveEpisodes(
  { slug, address, author, status }: { slug: string; address: string; author: number; status: 'publish' | 'draft' },
  state: Moving,
  until: number,
  report: (done: number, total: number) => Promise<void>,
): Promise<boolean> {
  const old = await fetchFeed(address);
  state.problems ??= [];
  const marks = await all<{ post_id: number; value: string }>("SELECT post_id, value FROM {post_meta} WHERE name = '_pc_guid'");
  const here = new Set(marks.map((row) => row.value));
  const markOf = (guid: string): string => JSON.stringify(`${slug}:${guid}`);
  for (let at = state.at ?? 0; at < old.episodes.length; at++) {
    state.at = at;
    if (Date.now() > until) return false;
    const episode = old.episodes[at];
    if (!here.has(markOf(episode.guid)))
      try {
        await bringEpisode(episode, old, slug, author, status);
        state.made = (state.made ?? 0) + 1;
      } catch (error) {
        if (error instanceof JobStop) throw error;
        if (state.problems.length < 30) state.problems.push(`${episode.title}: ${t((error as Error).message)}`);
      }
    here.add(markOf(episode.guid));
    state.at = at + 1;
    await report(at + 1, old.episodes.length);
  }
  return true;
}
async function bringEpisode(episode: OldEpisode, old: OldShow, slug: string, author: number, status: 'publish' | 'draft'): Promise<void> {
  const sound = await bring(episode.file, episode.mime, author, episode.title);
  if (!/^audio\/|^video\/mp4/.test(sound.mime)) throw new Error('To nie jest nagranie.');
  const extra = async <T>(address: string, read: (text: string) => T, none: T): Promise<T> => {
    try {
      return address ? read((await fetchBytes(address, 5 * 1048576, WAIT)).body.toString()) : none;
    } catch {
      // An episode without its chapters is still an episode.
      return none;
    }
  };
  const [chapters, transcript, image] = await Promise.all([
    extra(
      episode.chapters,
      (text) =>
        rows(JSON.parse(text)?.chapters)
          .filter((one) => Number(one?.startTime) >= 0 && one.title && one.toc !== false)
          .slice(0, 200)
          .map((one) => ({ at: clockOf(Number(one.startTime)), title: plain(String(one.title)), url: web(String(one.url ?? '')) })),
      [] as { at: string; title: string; url: string }[],
    ),
    extra(episode.transcript, (text) => (readCues(text).length ? toVtt(readCues(text)) : ''), ''),
    episode.image && episode.image !== old.cover ? bring(episode.image, 'image/jpeg', author, episode.title).catch(() => null) : null,
  ]);
  await holdActions(() =>
    savePost(
      {
        type: EPISODE,
        status,
        title: episode.title,
        content: episode.html,
        excerpt: episode.summary,
        author_id: author,
        featured_id: image?.id ?? null,
        published_at: episode.date,
        meta: {
          pc_file: sound.id,
          pc_show: slug,
          pc_season: episode.season || null,
          pc_number: episode.number || null,
          pc_kind: episode.kind,
          pc_length: episode.length,
          pc_explicit: episode.explicit,
          pc_chapters: chapters,
          pc_guests: episode.people.map(({ name, role, url }) => ({ name, role: role === 'guest' ? '' : role, url, photo: null })),
          pc_transcript: transcript,
          _pc_guid: `${slug}:${episode.guid}`,
          // Old episodes must not be announced as if they were new.
          social_to: [],
        },
      },
      undefined,
      author,
    ),
  );
}
const clockOf = (seconds: number): string => {
  const whole = Math.floor(seconds);
  return [Math.floor(whole / 3600), Math.floor((whole % 3600) / 60), whole % 60].map((part) => String(part).padStart(2, '0')).join(':');
};

/** Sends programs to a new address, after a look at whether the podcast is really there. Returns how many episodes are missing there. */
export async function leaveFor(show: Show, address: string): Promise<number> {
  if (!web(address)) throw new Error('Podaj pełny adres nowego kanału, na przykład https://example.com/feed.xml.');
  if (new URL(address).host === new URL(siteUrl('/')).host && new URL(address).pathname === new URL(feedUrl(show)).pathname)
    throw new Error('To jest obecny adres tego podcastu.');
  const there = new Set((await fetchFeed(address)).episodes.map((episode) => episode.guid));
  const mine = (await episodesOf(show, 500)).filter((episode) => !episode.post.closed);
  const absent = mine.filter((episode) => !there.has(guidOf(episode))).length;
  if (mine.length && absent === mine.length)
    throw new Error(
      'W nowym kanale nie ma ani jednego z Twoich odcinków pod dotychczasowym oznaczeniem (guid). Słuchacze dostaliby wszystko drugi raz, więc na razie nic nie zmieniamy.',
    );
  await saveMove(show.slug, { ...movesOf()[show.slug], to: address });
  return absent;
}
