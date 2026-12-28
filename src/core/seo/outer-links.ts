import { all, get, insert, now, run } from '../db.ts';
import { labels } from '../i18n.ts';
import { siteAddress } from '../options.ts';
import { requestOutside } from '../outside.ts';
import { findPost, type Post } from '../posts.ts';

/**
 * Checks links that lead to other sites. Their servers are asked rarely and one at a time, and a
 * link is called broken only when it has failed on different days, because everybody has a bad day.
 */
const AGENT = 'Mozilla/5.0 (compatible; Pressa link checker)';
const DAY = 864e5;
const NOTES = labels({
  name: 'Nie ma takiej domeny.',
  certificate: 'Certyfikat strony jest nieprawidłowy, więc przeglądarka pokaże ostrzeżenie.',
  silent: 'Serwer nie odpowiada.',
});
/** Days between checks: a working link seldom changes, and one that has failed is asked again soon. */
const LATER = { ok: 30, bad: 2, unknown: 14 };
export type LinkState = 'ok' | 'bad' | 'unknown';
export interface OuterLink {
  id: number;
  url: string;
  state: LinkState;
  status: number;
  note: string;
  fails: number;
  checked_at: string | null;
  next_at: string;
}

/** Asks for the head first; many servers refuse that, and then the page itself is asked for. */
export async function askLink(url: string): Promise<{ state: LinkState; status: number; note: string }> {
  const headers = { 'User-Agent': AGENT, Accept: 'text/html,*/*' };
  try {
    let answer = await requestOutside(url, { method: 'HEAD', headers, signal: AbortSignal.timeout(15_000) });
    // Only the beginning is needed, and a page too large to be read is a page that exists.
    if (answer.status >= 400)
      answer = await requestOutside(url, {
        headers: { ...headers, Range: 'bytes=0-1023' },
        signal: AbortSignal.timeout(20_000),
        limit: 3 * 1048576,
      });
    if (answer.status < 400) return { state: 'ok', status: answer.status, note: '' };
    // Sites that turn programs away say nothing about what people would see.
    return { state: [404, 410].includes(answer.status) || answer.status >= 500 ? 'bad' : 'unknown', status: answer.status, note: '' };
  } catch (error) {
    const code = String((error as NodeJS.ErrnoException).code ?? '');
    if ((error as Error).message.includes('za duża')) return { state: 'ok', status: 200, note: '' };
    if (code === 'ENOTFOUND') return { state: 'bad', status: 0, note: NOTES.name };
    if (/CERT|SSL|TLS/.test(code)) return { state: 'bad', status: 0, note: NOTES.certificate };
    if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ETIMEDOUT'].includes(code) || (error as Error).name === 'TimeoutError')
      return { state: 'bad', status: 0, note: NOTES.silent };
    return { state: 'unknown', status: 0, note: (error as Error).message.slice(0, 200) };
  }
}
/** Task: takes up new links, forgets those no entry has, and checks a part of the rest. Addresses of 480 signs may have been cut short in the index, so they are left out. */
export async function checkOuter(limit = 150, ask = askLink, pause = 400): Promise<number> {
  const own = new URL(siteAddress()).host;
  const used = new Set(
    (await all("SELECT DISTINCT l.url FROM {links} l JOIN {posts} p ON p.id = l.post_id AND p.status = 'publish' WHERE l.url LIKE 'http%'"))
      .map((row) => String(row.url))
      .filter((url) => url.length < 480 && URL.canParse(url) && new URL(url).host !== own),
  );
  const known = new Map((await all<OuterLink>('SELECT * FROM {outer_links}')).map((row) => [row.url, row]));
  for (const url of used)
    if (!known.has(url))
      await insert('outer_links', { url, state: 'unknown', status: 0, note: '', fails: 0, checked_at: null, next_at: now() });
  for (const [url, row] of known) if (!used.has(url)) await run('DELETE FROM {outer_links} WHERE id = ?', row.id);
  const due = await all<OuterLink>('SELECT * FROM {outer_links} WHERE next_at <= ? ORDER BY next_at, id LIMIT ?', now(), limit);
  const last = new Map<string, number>();
  for (const row of due) {
    // One server is never asked faster than once in a while, however many links lead to it.
    const host = new URL(row.url).host;
    const wait = (last.get(host) ?? 0) + pause * 5 - Date.now();
    await new Promise((done) => {
      setTimeout(done, Math.max(pause, wait));
    });
    const answer = await ask(row.url);
    last.set(host, Date.now());
    const fails = answer.state === 'bad' ? row.fails + 1 : 0;
    await run(
      'UPDATE {outer_links} SET state = ?, status = ?, note = ?, fails = ?, checked_at = ?, next_at = ? WHERE id = ?',
      answer.state,
      answer.status,
      answer.note,
      fails,
      now(),
      new Date(Date.now() + (fails > 5 ? 14 : LATER[answer.state]) * DAY).toISOString(),
      row.id,
    );
  }
  return due.length;
}
export interface BrokenOuter {
  link: OuterLink;
  posts: Post[];
}
/** Links that have failed at least twice, so on two different days. */
export async function brokenOuter(limit = 200): Promise<BrokenOuter[]> {
  const rows = await all<OuterLink>(
    "SELECT * FROM {outer_links} WHERE state = 'bad' AND fails > 1 ORDER BY fails DESC, url LIMIT ?",
    limit,
  );
  return Promise.all(
    rows.map(async (link) => ({
      link,
      posts: (
        await Promise.all(
          (
            await all(
              "SELECT DISTINCT l.post_id FROM {links} l JOIN {posts} p ON p.id = l.post_id AND p.status = 'publish' WHERE l.url = ? ORDER BY l.post_id LIMIT 10",
              link.url,
            )
          ).map((row) => findPost(row.post_id)),
        )
      ).filter((post): post is Post => !!post),
    })),
  );
}
/** Asks about one link at once, for somebody who has just corrected the other side. */
export async function checkAgain(id: number, ask = askLink): Promise<LinkState> {
  const row = await get<OuterLink>('SELECT * FROM {outer_links} WHERE id = ?', id);
  if (!row) throw new Error('Nie ma takiego odnośnika.');
  const answer = await ask(row.url);
  await run(
    'UPDATE {outer_links} SET state = ?, status = ?, note = ?, fails = ?, checked_at = ?, next_at = ? WHERE id = ?',
    answer.state,
    answer.status,
    answer.note,
    answer.state === 'bad' ? Math.max(2, row.fails) : 0,
    now(),
    new Date(Date.now() + LATER[answer.state] * DAY).toISOString(),
    id,
  );
  return answer.state;
}
export const outerCounts = async (): Promise<{ all: number; waiting: number }> => {
  const row = await get('SELECT COUNT(*) AS every, SUM(CASE WHEN checked_at IS NULL THEN 1 ELSE 0 END) AS waiting FROM {outer_links}');
  return { all: Number(row?.every ?? 0), waiting: Number(row?.waiting ?? 0) };
};
