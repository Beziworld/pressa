import { AsyncLocalStorage } from 'node:async_hooks';
import { labels, t } from './i18n.ts';
import { mark } from './watchdog.ts';

/**
 * What a plugin needs beyond the content of the site. The list is shown before it is switched on,
 * and a request that is not on it fails. It catches mistakes and surprises of honest plugins; it
 * is not a sandbox, because a plugin is code that runs inside of the application.
 */
export interface Needs {
  /** Hosts the plugin connects to, such as `api.example.com` or `*.example.com`; `*` when the owner enters them in its settings. */
  network?: string[];
  mail?: boolean;
  /** Own files in the data folder. */
  files?: boolean;
  schedule?: boolean;
  accounts?: boolean;
}
type Kind = keyof Needs;

const store = globalThis as unknown as {
  __pressaOwner?: AsyncLocalStorage<string>;
  __pressaNeeds?: Map<string, Needs>;
  __pressaFetch?: typeof fetch;
  __pressaTimes?: Map<string, number>;
  __pressaVisits?: number;
  __pressaMuted?: AsyncLocalStorage<Set<string>>;
  __pressaUses?: Map<string, number>;
};
const scope = (store.__pressaOwner ??= new AsyncLocalStorage());
const declared = (): Map<string, Needs> => (store.__pressaNeeds ??= new Map());
/** Parts of the site itself, which the list does not concern. */
const TRUSTED = ['core', 'site', 'theme'];

export const declareNeeds = (owner: string, needs: Needs | undefined): void => void declared().set(owner, needs ?? {});
export const forgetNeeds = (owner: string): void => void declared().delete(owner);
/** Runs code of a plugin so that everything it starts is known to be its own. */
export function asOwner<T>(owner: string, work: () => T): T {
  if (TRUSTED.includes(owner)) return scope.exit(work);
  const before = mark(owner);
  try {
    return scope.run(owner, work);
  } finally {
    mark(before);
  }
}

const muted = (store.__pressaMuted ??= new AsyncLocalStorage());
/** Runs work as if the given plugins were switched off, for this request alone. */
export const withoutPlugins = <T>(slugs: string[], work: () => T): T => (slugs.length ? muted.run(new Set(slugs), work) : work());
export const isMuted = (owner: string | undefined): boolean => !!owner && !!muted.getStore()?.has(owner);
export const mutedPlugins = (): string[] => [...(muted.getStore() ?? [])];

const useful = (): Map<string, number> => (store.__pressaUses ??= new Map());
/** Notes that a plugin has done something people can notice, so one that never does can be pointed out. */
export const noteUse = (owner: string | undefined): void => {
  if (owner && !TRUSTED.includes(owner)) useful().set(owner, Date.now());
};
export function takeUses(): Map<string, number> {
  const list = new Map(useful());
  useful().clear();
  return list;
}

const times = (): Map<string, number> => (store.__pressaTimes ??= new Map());
/** Like `asOwner`, for work done while somebody waits for a page; adds up how long it took. */
export function timed<T>(owner: string, work: () => T): T {
  if (TRUSTED.includes(owner) || scope.getStore() === owner) return asOwner(owner, work);
  const start = performance.now();
  const stop = (): void => void times().set(owner, (times().get(owner) ?? 0) + performance.now() - start);
  let result: T;
  try {
    result = asOwner(owner, work);
  } catch (error) {
    stop();
    throw error;
  }
  if (result instanceof Promise) result.then(stop, stop);
  else stop();
  return result;
}
export const countVisit = (): void => {
  store.__pressaVisits = (store.__pressaVisits ?? 0) + 1;
};
/** Average milliseconds a plugin adds to one request since the server started; null before there is anything to divide by. */
export const timeOf = (owner: string): number | null => (store.__pressaVisits ? (times().get(owner) ?? 0) / store.__pressaVisits : null);

export function allowsHost(list: string[], host: string): boolean {
  const name = host.toLowerCase();
  return list.some(
    (item) => item === '*' || item.toLowerCase() === name || (item.startsWith('*.') && name.endsWith(item.slice(1).toLowerCase())),
  );
}
const refuse = (owner: string, what: string): Error =>
  new Error(t('Wtyczka {name} nie zadeklarowała, że potrzebuje: {what}.', { name: owner, what }));
export const NEED_LABELS: Record<Exclude<Kind, 'network'>, string> = labels({
  mail: 'wysyłanie e-maili',
  files: 'zapis plików',
  schedule: 'zadania w tle',
  accounts: 'lista kont',
});

/** Stops the plugin whose code is running now, unless it has declared the need. */
export function demand(kind: Exclude<Kind, 'network'>, owner = scope.getStore()): void {
  if (owner && !TRUSTED.includes(owner) && !declared().get(owner)?.[kind]) throw refuse(owner, NEED_LABELS[kind]);
}
/** Every request over the network passes here, also one made with the global `fetch`. */
export function guardNetwork(): void {
  if (store.__pressaFetch) return;
  const original = (store.__pressaFetch = globalThis.fetch);
  globalThis.fetch = async (input, init) => {
    const owner = scope.getStore();
    const list = owner ? (declared().get(owner)?.network ?? []) : ['*'];
    if (!owner || list.includes('*')) return original(input, init);
    let request = new Request(input, init);
    const follow = request.redirect === 'follow';
    for (let hop = 0; hop < 6; hop++) {
      const host = new URL(request.url).hostname;
      if (!allowsHost(list, host)) throw refuse(owner, t('połączenie z {host}', { host }));
      const next = request.clone();
      const response = await original(request, { redirect: follow ? 'manual' : request.redirect });
      const target = response.headers.get('location');
      if (!follow || !target || ![301, 302, 303, 307, 308].includes(response.status)) return response;
      // The next address is checked like the first one, so a listed server cannot hand the plugin over to another.
      await response.body?.cancel();
      const url = new URL(target, next.url);
      const plain = response.status === 303 || (response.status < 303 && next.method === 'POST');
      const headers = new Headers(next.headers);
      if (url.origin !== new URL(next.url).origin) for (const name of ['authorization', 'cookie']) headers.delete(name);
      if (plain) for (const name of ['content-type', 'content-length']) headers.delete(name);
      request = new Request(url, {
        method: plain ? 'GET' : next.method,
        headers,
        signal: next.signal,
        body: plain || ['GET', 'HEAD'].includes(next.method) ? undefined : await next.arrayBuffer(),
      });
    }
    throw new TypeError('Too many redirects.');
  };
}
/** Needs in the words of the panel. */
export const describeNeeds = ({ network = [], ...needs }: Needs = {}): string[] => [
  ...(network.includes('*')
    ? [t('połączenia z serwerami podanymi w ustawieniach')]
    : network.length
      ? [t('połączenia z: {hosts}', { hosts: network.join(', ') })]
      : []),
  ...(Object.keys(NEED_LABELS) as (keyof typeof NEED_LABELS)[]).filter((kind) => needs[kind]).map((kind) => NEED_LABELS[kind]),
];
