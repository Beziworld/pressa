import { gzipSync } from 'node:zlib';
import { option, setOption, siteAddress } from './options.ts';
import { requestOutside } from './outside.ts';
import { popularPages } from './page-cache.ts';
import { permalink, queryPosts } from './posts.ts';
import { askSelf } from './self.ts';
import { WEIGH, weighKey, type Added } from './weight-notes.ts';

/**
 * What a visitor with a phone downloads to see a page: the document, styles, scripts, fonts and
 * pictures, each weighed the way it travels. Pictures further down count as well, but are named
 * apart, because they come only when somebody scrolls to them.
 */
export type Kind = 'page' | 'style' | 'script' | 'font' | 'picture' | 'frame';
export interface Part {
  kind: Kind;
  url: string;
  bytes: number;
  /** A plugin that has added it, or the host it comes from. */ owner: string;
  later: boolean;
  plain?: boolean;
}
export interface Weight {
  path: string;
  made: string;
  total: number;
  first: number;
  parts: Part[];
}

/** A phone 390 points wide with two dots for each point. */
const SCREEN = 780;
const attribute = (tag: string, name: string): string => (new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '').replace(/&amp;/g, '&');
/** The file a phone picks from the list of sizes. */
export function pickSource(tag: string): string {
  const list = attribute(tag, 'srcset')
    .split(/,\s+/)
    .map((item) => /^(\S+)\s+(\d+)w$/.exec(item.trim()))
    .filter((item) => !!item)
    .map((item) => ({ url: item[1], width: Number(item[2]) }))
    .sort((a, b) => a.width - b.width);
  return (list.find((item) => item.width >= SCREEN) ?? list.at(-1))?.url ?? attribute(tag, 'src');
}
const RANGE = /unicode-range:([^;}]*)/i;
/** Files of typefaces a page needs: those for its letters, not for every alphabet the typeface knows. */
export function fontsOf(css: string, extended = false): string[] {
  const needed = (face: string): boolean => {
    const range = RANGE.exec(face)?.[1];
    return !range || /U\+0{1,4}-0{0,2}FF|U\+0{0,2}\?\?/i.test(range) || (extended && /U\+0?10[0-9A-F]-/i.test(range));
  };
  return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)]
    .map((match) => match[1])
    .filter(needed)
    .map((face) => /url\(["']?([^"')]+\.woff2[^"')]*)/.exec(face)?.[1] ?? '')
    .filter(Boolean);
}
/** Scripts another script needs at once; those it may ask for later are left out. */
const importsOf = (code: string): string[] =>
  [...code.matchAll(/(?:^|[;}\s])(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["']([^"']+\.js)["']/g)].map((match) => match[1]);

export async function weighPage(address: string): Promise<Weight> {
  const answer = await askSelf(address, { headers: { [WEIGH]: weighKey(decodeURI(address)) } });
  if (answer.status !== 200) throw new Error('Tej strony nie da się teraz zważyć.');
  const html = answer.body.toString();
  let added: Record<string, Added> = {};
  try {
    added = JSON.parse(decodeURIComponent(answer.headers.get(WEIGH) ?? ''));
  } catch {
    /* an older answer */
  }
  const site = `${siteAddress()}/`;
  const ownerOf = (url: string): string => {
    const name = Object.keys(added).find((plugin) =>
      added[plugin].files.some((file) => URL.canParse(file, site) && new URL(file, site).href === url),
    );
    return name ?? (new URL(url).host === new URL(site).host ? '' : new URL(url).host);
  };
  const seen = new Map<string, Promise<{ bytes: number; body: string; plain: boolean }>>();
  const load = (url: string): Promise<{ bytes: number; body: string; plain: boolean }> => {
    let work = seen.get(url);
    if (!work) {
      work = (async () => {
        const own = new URL(url).host === new URL(site).host;
        const headers = { Accept: 'image/avif,image/webp,*/*', 'Accept-Encoding': 'gzip' };
        const {
          status,
          headers: got,
          body,
        } = own
          ? await askSelf(new URL(url).pathname + new URL(url).search, { headers })
          : await requestOutside(url, { headers, limit: 8 * 1048576, signal: AbortSignal.timeout(8000) }).then((item) => ({
              ...item,
              headers: new Headers(item.headers),
            }));
        if (status >= 400) return { bytes: 0, body: '', plain: false };
        const text = /^(text|application\/(javascript|json))/.test(got.get('content-type') ?? '');
        const packed = !!got.get('content-encoding');
        // Whether files leave compressed is up to the server in front, which this request goes around, so texts are weighed compressed.
        return {
          bytes: text && !packed ? gzipSync(body).length : body.length,
          body: text && !packed ? body.toString() : '',
          plain: text && !packed,
        };
      })().catch(() => ({ bytes: 0, body: '', plain: false }));
      seen.set(url, work);
    }
    return work;
  };
  const parts: Part[] = [{ kind: 'page', url: address, bytes: gzipSync(html).length, owner: '', later: false }];
  const listed = new Set<string>();
  const add = async (
    kind: Kind,
    source: string,
    base = site,
    later = false,
    owner?: string,
  ): Promise<{ url: string; body: string } | null> => {
    if (!source || source.startsWith('data:') || !URL.canParse(source, base)) return null;
    const url = new URL(source, base).href;
    if (listed.has(url) || listed.size > 300) return null;
    listed.add(url);
    const { bytes, body } = await load(url);
    if (bytes)
      parts.push({ kind, url: url.startsWith(site) ? `/${url.slice(site.length)}` : url, bytes, owner: owner ?? ownerOf(url), later });
    return { url, body };
  };
  const page = new URL(address, site).href;
  const styles = [...html.matchAll(/<link\b[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => /\srel="[^"]*stylesheet/.test(tag))
    .map((tag) => attribute(tag, 'href'));
  // Letters such as ą or ő live in a file of their own.
  const extended = /[\u0100-\u024F]/.test(html);
  const fonts: [string, string][] = [];
  for (const style of styles) {
    const found = await add('style', style, page);
    if (found?.body) for (const font of fontsOf(found.body, extended)) fonts.push([font, found.url]);
  }
  for (const [, css] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g))
    for (const font of fontsOf(css, extended)) fonts.push([font, page]);
  for (const [font, base] of fonts) await add('font', font, base);
  const walk = async (source: string, base: string, owner?: string): Promise<void> => {
    const found = await add('script', source, base, false, owner);
    if (found?.body) for (const next of importsOf(found.body)) await walk(next, found.url, ownerOf(found.url) || owner);
  };
  for (const [tag] of html.matchAll(/<script\b[^>]*\ssrc="[^"]+"[^>]*>/g)) await walk(attribute(tag, 'src'), page);
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) await add('picture', pickSource(tag), page, /\sloading="lazy"/.test(tag));
  for (const [tag] of html.matchAll(/<iframe\b[^>]*>/g)) {
    const source = attribute(tag, 'src');
    if (URL.canParse(source, page) && new URL(source, page).host !== new URL(site).host)
      parts.push({ kind: 'frame', url: source, bytes: 0, owner: new URL(source, page).host, later: /\sloading="lazy"/.test(tag) });
  }
  for (const [name, item] of Object.entries(added))
    if (item.bytes > 2000)
      parts.push({ kind: 'page', url: address, bytes: Math.round(item.bytes / 4), owner: name, later: false, plain: true });
  // Texts a plugin puts into the page are a part of the page already, so they are shown and not added twice.
  const counted = parts.filter((part) => !part.plain);
  const total = counted.reduce((sum, part) => sum + part.bytes, 0);
  return {
    path: address,
    made: new Date().toISOString(),
    total,
    first: counted.filter((part) => !part.later).reduce((sum, part) => sum + part.bytes, 0),
    parts: parts.sort((a, b) => b.bytes - a.bytes).slice(0, 60),
  };
}

const KEPT = 30;
export const weights = (): Weight[] => option<Weight[]>('weight_pages', []);
export const isHeavy = (weight: Weight): boolean => option('weight_budget') > 0 && weight.total > option('weight_budget') * 1000;
async function keep(list: Weight[]): Promise<void> {
  const fresh = new Set(list.map((item) => item.path));
  await setOption(
    'weight_pages',
    [...list, ...weights().filter((item) => !fresh.has(item.path))].sort((a, b) => b.total - a.total).slice(0, KEPT),
  );
}
export async function weighOne(address: string): Promise<Weight> {
  const weight = await weighPage(address);
  await keep([weight]);
  return weight;
}
/** Weighs the front page, the most visited pages and the newest entries. */
export async function weighSite(): Promise<Weight[]> {
  const paths = new Set(['/', ...popularPages(8).map((page) => page.path)]);
  for (const post of (await queryPosts({ total: false, type: ['post', 'page'], perPage: 10, order: 'updated', open: true })).posts)
    if (paths.size < 14) paths.add(await permalink(post));
  const list: Weight[] = [];
  for (const path of paths) {
    const weight = await weighPage(path).catch(() => null);
    if (weight) list.push(weight);
  }
  await setOption('weight_pages', []);
  await keep(list);
  return list;
}

/**
 * Energy of sending and showing one byte, after the fourth version of the Sustainable Web Design
 * Model: kilowatt-hours for a gigabyte in data centres, networks and devices, together with the
 * share of making the equipment, and grams of carbon dioxide for a kilowatt-hour in the world.
 */
const ENERGY = 0.055 / 0.82 + 0.059 / 0.82 + 0.08 / 0.49;
const GRID = 494;
export const carbonOf = (bytes: number): number => (bytes / 1e9) * ENERGY * GRID;

export interface Tip {
  bytes: number;
  what: 'picture' | 'script' | 'font' | 'style' | 'frame' | 'plugin';
  name: string;
  pages: number;
}
/** What to make lighter first: things that weigh the most over all weighed pages. */
export function tips(list = weights()): Tip[] {
  const found = new Map<string, Tip>();
  const note = (what: Tip['what'], name: string, bytes: number): void => {
    const key = `${what} ${name}`;
    const item = found.get(key) ?? { what, name, bytes: 0, pages: 0 };
    found.set(key, { ...item, bytes: Math.max(item.bytes, bytes), pages: item.pages + 1 });
  };
  for (const weight of list) {
    const scripts = new Map<string, number>();
    for (const part of weight.parts) {
      if (part.kind === 'picture' && part.bytes > 150_000) note('picture', part.url, part.bytes);
      if (part.kind === 'script' && part.owner) scripts.set(part.owner, (scripts.get(part.owner) ?? 0) + part.bytes);
      if (part.kind === 'frame' && !part.later) note('frame', part.owner, 500_000);
      if (part.plain && part.bytes > 8000) note('plugin', part.owner, part.bytes);
    }
    for (const [owner, bytes] of scripts) if (bytes > 30_000) note('script', owner, bytes);
    const fonts = weight.parts.filter((part) => part.kind === 'font');
    const bytes = fonts.reduce((sum, part) => sum + part.bytes, 0);
    if (bytes > 150_000) note('font', '', bytes);
  }
  return [...found.values()].sort((a, b) => b.bytes * b.pages - a.bytes * a.pages).slice(0, 12);
}
