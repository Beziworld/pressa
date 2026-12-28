import { hasCloudflare, tryCloudflare } from './cloudflare.ts';
import { all, run } from './db.ts';
import { clearEdge, EDGES, foreignLayers, hasEdge, purgeEdge, type Layer } from './edge.ts';
import { clearLiteSpeed, hasLiteSpeed, mayUseLiteSpeed, tryLiteSpeed } from './litespeed.ts';
import { option } from './options.ts';
import { clearPages, touchContent } from './page-cache.ts';
import { askSelf } from './self.ts';

/**
 * A finished page may wait in up to three places: in a network close to the visitor, in the web
 * server of the hosting and in the application itself. This file treats them as one way that a
 * page goes, so they can be shown, cleared and tried together.
 */
export type StepKind = 'network' | 'server' | 'own';
export interface Step {
  kind: StepKind;
  name: string;
  on: boolean;
}
/** Places of this installation, from the visitor to the application. */
export const steps = (): Step[] => [
  ...(hasEdge() ? [{ kind: 'network' as const, name: EDGES[option('edge')], on: option('edge') !== 'cloudflare' || hasCloudflare() }] : []),
  ...(mayUseLiteSpeed() || option('litespeed') ? [{ kind: 'server' as const, name: 'LiteSpeed', on: hasLiteSpeed() }] : []),
  { kind: 'own', name: 'Pressa', on: option('cache_pages') },
];
/** What has happened in one place; without `fault` everything went well. */
export interface Result {
  kind: StepKind;
  name: string;
  fault?: string;
}
async function each(works: Partial<Record<StepKind, () => Promise<unknown>>>, together: boolean): Promise<Result[]> {
  const one = async ({ kind, name }: Step): Promise<Result> => {
    try {
      await works[kind]!();
      return { kind, name };
    } catch (error) {
      return { kind, name, fault: (error as Error).message };
    }
  };
  const list = steps().filter(({ kind }) => works[kind]);
  if (together) return Promise.all(list.map(one));
  const results: Result[] = [];
  for (const step of list.reverse()) results.unshift(await one(step));
  return results;
}

/**
 * Forgets the pages everywhere. The nearest place goes first, because the next one asks it for new
 * pages at once. A place that refuses does not keep the others from being cleared.
 */
export async function clearEverything(): Promise<Result[]> {
  const earlier = await all<{ id: number }>("SELECT id FROM {jobs} WHERE kind = 'edge' AND status IN ('waiting', 'failed')");
  const results = await each(
    {
      own: async () => {
        await touchContent(false);
        clearPages();
      },
      ...(hasLiteSpeed() ? { server: () => clearLiteSpeed(null) } : {}),
      ...(hasEdge() ? { network: () => clearEdge(null) } : {}),
    },
    false,
  );
  // Orders given before are fulfilled now. After a failure they stay, and one more tries everything again.
  if (results.some(({ fault }) => fault)) purgeEdge(null);
  else for (const { id } of earlier) await run("DELETE FROM {jobs} WHERE id = ? AND status IN ('waiting', 'failed')", id);
  return results;
}
/** Why the last change has not reached the places outside, or null when it has. */
export async function lateOrder(): Promise<{ note: string; failed: boolean } | null> {
  const [last] = await all<{ status: string; note: string }>(
    "SELECT status, note FROM {jobs} WHERE kind = 'edge' ORDER BY id DESC LIMIT 1",
  );
  return last?.note && ['waiting', 'failed'].includes(last.status) ? { note: last.note, failed: last.status === 'failed' } : null;
}

/** Name of the place an answer has come from, the nearest to the visitor first; empty when the page was made for this request. */
export const answeredBy = (headers: Headers): string =>
  foreignLayers(headers).find((layer) => layer.keeps)?.name ?? (headers.get('x-pressa-cache')?.startsWith('hit') ? 'Pressa' : '');
/** Whether the application clears this place after a change. */
const isTold = (layer: Layer): boolean =>
  (hasEdge() && (option('edge') === 'url' || layer.name === EDGES[option('edge')])) || (layer.name === 'LiteSpeed Cache' && hasLiteSpeed());
export interface Look {
  results: Result[];
  /** The place that has given the front page to a visitor, and how long it took. */
  by: string;
  time: number;
  /** Places nobody has connected. */
  others: Layer[];
  packed: boolean;
  /** Whether styles and scripts are compressed; null when there is nothing to look at. */
  files: boolean | null;
}
async function ownKeeps(): Promise<void> {
  await askSelf('/');
  const said = (await askSelf('/')).headers.get('x-pressa-cache') ?? '';
  if (!said.startsWith('hit'))
    throw new Error('Strona główna powstaje przy każdym wejściu. Coś na niej zależy od odwiedzającego albo wyłączono dla niej kopie.');
}
/** Looks at the living site the way a visitor does and tries each place that is turned on. */
export async function lookAround(): Promise<Look> {
  const ask = (path: string): ReturnType<typeof askSelf> => askSelf(path, { outside: true, headers: { 'Accept-Encoding': 'gzip, br' } });
  // The first request may be the one that makes the copy.
  const first = await ask('/').catch(() => null);
  const started = performance.now();
  const home = first && (await ask('/').catch(() => null));
  if (!home) throw new Error('Serwer nie może otworzyć publicznego adresu witryny. Sprawdź adres w ustawieniach.');
  const time = Math.round(performance.now() - started);
  const file = /<(?:script|link)\b[^>]*\s(?:src|href)="([^"]*\/_astro\/[^"]+\.(?:js|css))"/.exec(home.body.toString())?.[1];
  const other = file ? await ask(file).catch(() => null) : null;
  const results = await each(
    {
      ...(option('cache_pages') ? { own: ownKeeps } : {}),
      ...(hasLiteSpeed() ? { server: tryLiteSpeed } : {}),
      // Without a way to look inside, an order for one page tells at least whether the key works.
      ...(hasEdge() ? { network: hasCloudflare() ? () => tryCloudflare() : () => clearEdge(['/']) } : {}),
    },
    true,
  );
  return {
    results,
    time,
    by: answeredBy(home.headers),
    packed: !!home.headers.get('content-encoding'),
    files: other ? !!other.headers.get('content-encoding') : null,
    others: foreignLayers(home.headers).filter((layer) => !isTold(layer)),
  };
}
