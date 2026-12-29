import { parseDocument } from 'htmlparser2';
import { option } from './options.ts';
import { meantFor, whom, type Whom } from './visit.ts';

/**
 * When and for whom a single block is shown, written down in its attribute `data-when`, for example
 * `members;from=2026-12-01T10:00;until=2026-12-24T18:00`. Times are clock times of the site. The
 * block is left out on the server, so it never reaches the browser of somebody it is not meant for.
 */
export interface When {
  who?: Whom;
  from?: string;
  until?: string;
}
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
export function readWhen(value: string): When {
  const found: When = {};
  for (const item of value.split(';')) {
    const [name, time] = item.trim().split('=');
    if (whom(name)) found.who = whom(name);
    else if ((name === 'from' || name === 'until') && TIME.test(time ?? '')) found[name] = time;
  }
  return found;
}
/** Clock time of the site, in the form the conditions use, so that both can be compared as texts. */
export const clockNow = (date = new Date()): string =>
  date
    .toLocaleString('sv-SE', { timeZone: option('timezone') })
    .slice(0, 16)
    .replace(' ', 'T');

/** The text without blocks that are not meant for this moment or for the person who asks; the conditions themselves go too. */
export function shownNow(html: string, isFor: (who: Whom | undefined) => boolean = meantFor): string {
  if (!html.includes('data-when')) return html;
  const now = clockNow();
  const cuts: [number, number, string][] = [];
  const walk = (nodes: ReturnType<typeof parseDocument>['children']): void => {
    for (const node of nodes) {
      if (!('attribs' in node)) continue;
      const value = node.attribs['data-when'];
      if (value !== undefined) {
        const { who, from, until } = readWhen(value);
        const start = node.startIndex!;
        if (!isFor(who) || (from && now < from) || (until && now >= until)) {
          cuts.push([start, node.endIndex! + 1, '']);
          continue;
        }
        const open = start + (/^<(?:[^>"]|"[^"]*")*>/.exec(html.slice(start))?.[0].length ?? 0);
        cuts.push([start, open, html.slice(start, open).replace(/\sdata-when="[^"]*"/, '')]);
      }
      walk(node.children);
    }
  };
  walk(parseDocument(html, { withStartIndices: true, withEndIndices: true }).children);
  return cuts.sort((a, b) => b[0] - a[0]).reduce((result, [from, to, put]) => result.slice(0, from) + put + result.slice(to), html);
}
/** What a visitor without an account gets now; excerpts, the search, maps and descriptions for other programs are made of it. */
export const openText = (html: string): string => shownNow(html, (who) => who !== 'members');
/** Interprets a `datetime-local` value in the time zone of the site. */
export function fromLocalDate(value: string, timeZone: string): string | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return null;
  const guess = new Date(`${value.slice(0, 16)}:00Z`);
  const shift = (date: Date) => Date.parse(`${date.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}Z`) - date.getTime();
  const first = new Date(guess.getTime() - shift(guess));
  return new Date(guess.getTime() - shift(first)).toISOString();
}
