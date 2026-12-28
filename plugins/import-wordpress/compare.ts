import { requestOutside } from '@/core/outside';
import { askSelf } from '@/core/self';
import { plain } from '@/core/util';
import { readPage } from './sources';

/** One page on the old site and on the new one. */
export interface Compared {
  old: string;
  path: string;
  status: [number, number];
  /** Where the old address leads now: straight, by a redirect, or nowhere. */ way: 'same' | 'moved' | 'lost';
  /** Share of the words of the old page that are on the new one. */ words: number;
  images: [number, number];
  title: [string, string];
  grade: 'good' | 'look' | 'bad';
}
const wordsOf = (html: string): string[] =>
  plain(html)
    .toLocaleLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu) ?? [];
/** How much of one text is in the other, counting every word as many times as it stands there. */
export function kept(before: string, after: string): number {
  const [old, now] = [wordsOf(before), new Map<string, number>()];
  if (!old.length) return 1;
  for (const word of wordsOf(after)) now.set(word, (now.get(word) ?? 0) + 1);
  let found = 0;
  for (const word of old) {
    const left = now.get(word) ?? 0;
    if (left) {
      found++;
      now.set(word, left - 1);
    }
  }
  return found / old.length;
}
const pictures = (html: string): number => (html.match(/<img\b/g) ?? []).length;
export function judge(
  old: { status: number; html: string },
  now: { status: number; html: string },
  way: Compared['way'],
  address: string,
  path: string,
): Compared {
  const [before, after] = [readPage(old.html, address), readPage(now.html, address)];
  const words = before ? kept(before.html, `${after?.html ?? ''} ${after?.title ?? ''}`) : 1;
  const images: [number, number] = [pictures(before?.html ?? ''), pictures(after?.html ?? '')];
  // A page the old site no longer has says nothing about the new one.
  const grade =
    now.status !== 200 || way === 'lost'
      ? 'bad'
      : old.status !== 200
        ? 'look'
        : words < 0.6
          ? 'bad'
          : words < 0.95 || images[1] < images[0]
            ? 'look'
            : 'good';
  return {
    old: address,
    path,
    status: [old.status, now.status],
    way,
    words: Math.round(words * 100) / 100,
    images,
    title: [before?.title ?? '', after?.title ?? ''],
    grade,
  };
}
/** Opens both pages and the old address on the new site. */
export async function comparePage(address: string, path: string): Promise<Compared> {
  const old = await requestOutside(address, {
    headers: { Accept: 'text/html' },
    signal: AbortSignal.timeout(20_000),
    limit: 8 * 1048576,
  }).then(
    (answer) => ({ status: answer.status, html: answer.body.toString() }),
    () => ({ status: 0, html: '' }),
  );
  const now = await askSelf(encodeURI(decodeURI(path))).then((answer) => ({ status: answer.status, html: answer.body.toString() }));
  const before = new URL(address);
  let way: Compared['way'] = 'same';
  if (decodeURI(before.pathname).replace(/\/+$/, '') !== decodeURI(path).replace(/\/+$/, '')) {
    const answer = await askSelf(`${before.pathname}${before.search}`);
    way = answer.status >= 300 && answer.status < 400 ? 'moved' : answer.status === 200 ? 'same' : 'lost';
  }
  return judge(old, now, way, address, path);
}
