import { createHmac, randomBytes } from 'node:crypto';
import { all, insert, run } from '@/core/db';
import { botOf } from '@/core/bots';
import { option, setOption } from '@/core/options';
import { addDays, local } from '../booking/time';

/**
 * Counts plays the way the industry does: one for a person, an episode and a day, and none for a
 * program that only looks at the file. Nobody is remembered longer than until midnight, because
 * the secret behind the marks changes every day.
 */
const SALT = 'pc_salt';
const APPS: [RegExp, string][] = [
  [/AppleCoreMedia|Podcasts\/|iTMS|Apple Podcasts/i, 'Apple Podcasts'],
  [/Spotify/i, 'Spotify'],
  [/Overcast/i, 'Overcast'],
  [/PocketCasts|Pocket Casts/i, 'Pocket Casts'],
  [/AntennaPod/i, 'AntennaPod'],
  [/CastBox/i, 'Castbox'],
  [/Podcast ?Addict/i, 'Podcast Addict'],
  [/YouTube/i, 'YouTube Music'],
  [/Amazon ?Music|Alexa/i, 'Amazon Music'],
  [/Mozilla\//i, 'web'],
];
export const appOf = (agent: string): string => APPS.find(([test]) => test.test(agent))?.[1] ?? 'other';
const store = globalThis as unknown as { __pressaPlays?: { day: string; salt: string; seen: Set<string> } };
/** Today on the clocks of the site, so that a day of plays is a day of its listeners. */
export const dayNow = (): string => local(Date.now(), option('timezone')).slice(0, 10);
export async function notePlay(episode: number, request: Request, address: string, day = dayNow()): Promise<boolean> {
  const agent = request.headers.get('user-agent') ?? '';
  // The rest of a file asked for in pieces belongs to a play already counted.
  const start = Number(/^bytes=(\d+)-/.exec(request.headers.get('range') ?? '')?.[1] ?? 0);
  if (
    request.method !== 'GET' ||
    start > 0 ||
    !agent ||
    /bot|crawl|spider|validator|castfeed|preview/i.test(agent) ||
    ['engine', 'search', 'training', 'assistant', 'seo', 'social', 'monitor'].includes(botOf(request.headers)?.kind ?? '')
  )
    return false;
  // Two bytes are asked for by programs that check whether the server gives files in pieces.
  if (/^bytes=0-1$/.test(request.headers.get('range') ?? '')) return false;
  let state = store.__pressaPlays;
  if (state?.day !== day) {
    const known = option<{ day: string; salt: string }>(SALT, { day: '', salt: '' });
    const salt = known.day === day ? known.salt : randomBytes(16).toString('hex');
    if (known.day !== day) await setOption(SALT, { day, salt });
    state = store.__pressaPlays = { day, salt, seen: new Set() };
  }
  const mark = createHmac('sha256', state.salt).update(`${episode}|${address}|${agent}`).digest('base64url').slice(0, 16);
  if (state.seen.has(mark)) return false;
  if (state.seen.size > 200_000) state.seen.clear();
  state.seen.add(mark);
  const app = appOf(agent);
  const add = async (): Promise<number> =>
    (await run('UPDATE {pc_plays} SET plays = plays + 1 WHERE day = ? AND post_id = ? AND app = ?', day, episode, app)).changes;
  if (!(await add())) await insert('pc_plays', { day, post_id: episode, app, plays: 1 }).catch(add);
  return true;
}
export interface Sums {
  total: number;
  episodes: { id: number; title: string; type: string; plays: number; week: number }[];
  apps: { name: string; plays: number }[];
  days: { day: string; plays: number }[];
}
export async function playSums(days: number): Promise<Sums> {
  const [from, week] = [addDays(dayNow(), 1 - days), addDays(dayNow(), -6)];
  const episodes = (
    await all(
      'SELECT p.id, p.title, p.type, SUM(c.plays) AS plays, SUM(CASE WHEN c.day >= ? THEN c.plays ELSE 0 END) AS week FROM {pc_plays} c JOIN {posts} p ON p.id = c.post_id WHERE c.day >= ? GROUP BY p.id, p.title, p.type ORDER BY plays DESC, p.id DESC LIMIT 300',
      week,
      from,
    )
  ).map((row) => ({ id: row.id, title: row.title, type: row.type, plays: Number(row.plays), week: Number(row.week) }));
  const apps = (await all('SELECT app, SUM(plays) AS plays FROM {pc_plays} WHERE day >= ? GROUP BY app ORDER BY plays DESC', from)).map(
    (row) => ({ name: row.app as string, plays: Number(row.plays) }),
  );
  const known = new Map(
    (await all('SELECT day, SUM(plays) AS plays FROM {pc_plays} WHERE day >= ? GROUP BY day', from)).map((row) => [
      row.day as string,
      Number(row.plays),
    ]),
  );
  return {
    total: apps.reduce((sum, app) => sum + app.plays, 0),
    episodes,
    apps,
    days: Array.from({ length: days }, (_, index) => {
      const day = addDays(from, index);
      return { day, plays: known.get(day) ?? 0 };
    }),
  };
}
