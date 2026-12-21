import { AsyncLocalStorage } from 'node:async_hooks';
import { labels, t } from './i18n.ts';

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

const store = globalThis as unknown as { __pressaOwner?: AsyncLocalStorage<string>; __pressaNeeds?: Map<string, Needs>; __pressaFetch?: typeof fetch };
const scope = (store.__pressaOwner ??= new AsyncLocalStorage());
const declared = (): Map<string, Needs> => (store.__pressaNeeds ??= new Map());
/** Parts of the site itself, which the list does not concern. */
const TRUSTED = ['core', 'site', 'theme'];

export const declareNeeds = (owner: string, needs: Needs | undefined): void => void declared().set(owner, needs ?? {});
export const forgetNeeds = (owner: string): void => void declared().delete(owner);
/** Runs code of a plugin so that everything it starts is known to be its own. */
export const asOwner = <T>(owner: string, work: () => T): T => (TRUSTED.includes(owner) ? scope.exit(work) : scope.run(owner, work));

export function allowsHost(list: string[], host: string): boolean {
  const name = host.toLowerCase();
  return list.some((item) => item === '*' || item.toLowerCase() === name || (item.startsWith('*.') && name.endsWith(item.slice(1).toLowerCase())));
}
const refuse = (owner: string, what: string): Error => new Error(t('Wtyczka {name} nie zadeklarowała, że potrzebuje: {what}.', { name: owner, what }));
export const NEED_LABELS: Record<Exclude<Kind, 'network'>, string> = labels({ mail: 'wysyłanie e-maili', files: 'zapis plików', schedule: 'zadania w tle', accounts: 'lista kont' });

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
    if (owner) {
      const host = new URL(input instanceof Request ? input.url : String(input)).hostname;
      if (!allowsHost(declared().get(owner)?.network ?? [], host)) throw refuse(owner, t('połączenie z {host}', { host }));
    }
    return original(input, init);
  };
}
/** Needs in the words of the panel. */
export const describeNeeds = ({ network = [], ...needs }: Needs = {}): string[] => [
  ...(network.includes('*') ? [t('połączenia z serwerami podanymi w ustawieniach')] : network.length ? [t('połączenia z: {hosts}', { hosts: network.join(', ') })] : []),
  ...(Object.keys(NEED_LABELS) as (keyof typeof NEED_LABELS)[]).filter((kind) => needs[kind]).map((kind) => NEED_LABELS[kind]),
];
