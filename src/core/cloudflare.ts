import { createHash } from 'node:crypto';
import { domainOf } from './domains.ts';
import { siteLanguages } from './i18n.ts';
import { orderTags, tagsOf, tryCopies } from './litespeed.ts';
import { decrypt, option, setOption, siteAddress } from './options.ts';
import { JobStop } from './queue.ts';

/**
 * Cloudflare keeps no pages until a rule tells it to. The application adds two rules of its own:
 * one lets it keep pages of visitors, the other keeps it away from people who are signed in. Rules
 * are added and removed one by one, so those of the owner are never sent back and cannot be lost.
 */
const API = 'https://api.cloudflare.com/client/v4';
const PHASE = 'http_request_cache_settings';
export const CACHE_TAG = 'Cache-Tag';
/** The most labels one request to clear may name. */
const TAGS = 100;

export interface NetworkError extends Error {
  status?: number;
}
/** Sends a request to a network and turns its refusal into an error with the reason it gave. */
export async function askNetwork(address: string, init: RequestInit): Promise<any> {
  const response = await fetch(address, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  const text = await response.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* some answers are plain */
  }
  const reason =
    data?.errors?.[0]?.message ??
    data?.Message ??
    text
      .slice(0, 20_000)
      .replace(/<[^>]+>/g, ' ')
      .trim()
      .slice(0, 200);
  if (response.status === 401 || response.status === 403)
    throw Object.assign(new JobStop(`Sieć CDN odrzuciła klucz. ${reason}`), { status: response.status });
  if (!response.ok || data?.success === false)
    throw Object.assign(new Error(`Sieć CDN odpowiedziała błędem ${response.status}. ${reason}`), { status: response.status });
  return data;
}
export const isZone = (zone: string): boolean => /^[a-f0-9]{32}$/i.test(zone);
const zoneOf = (): string => option('edge_zone').trim();
const ask = async (path: string, method = 'GET', body?: unknown): Promise<any> =>
  (
    await askNetwork(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${decrypt(option('edge_token'))}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  )?.result;

/** Names of cookies as Cloudflare can look for them: the longest plain piece, because it knows no wildcards. */
const pieces = (cookies: string): string[] => [
  ...new Set([
    'pressa_',
    ...cookies
      .split(/[\n,]/)
      .map((rule) => rule.split(/[^\w-]+/).sort((a, b) => b.length - a.length)[0])
      .filter(Boolean),
  ]),
];
/** What the two rules look at. */
export function expressions(): { own: string; pages: string } {
  const { host, pathname } = new URL(siteAddress());
  const hosts = [
    ...new Set([
      host,
      ...siteLanguages()
        .map(domainOf)
        .filter(Boolean)
        .map((address) => new URL(address).host),
    ]),
  ].map((name) => JSON.stringify(name.replace(/:\d+$/, '')));
  const base = pathname.replace(/\/$/, '');
  const here = `http.host in {${hosts.join(' ')}}${base ? ` and starts_with(http.request.uri.path, ${JSON.stringify(`${base}/`)})` : ''}`;
  const own = `(${pieces(option('cache_skip_cookies'))
    .map((name) => `http.cookie contains "${name}"`)
    .join(' or ')})`;
  return { own: `${here} and ${own}`, pages: `${here} and not ${own}` };
}
/** The zone comes first, so rules written in one zone are not taken for those of another. */
const written = (): string => `${zoneOf()} ${expressions().pages}`;
/** Whether the rules are in place, so that pages leave with labels and are cleared by them. */
export const hasCloudflare = (): boolean =>
  option('edge') === 'cloudflare' && isZone(zoneOf()) && option('cloudflare').startsWith(`${zoneOf()} `);
export const cloudflareHeaders = (marks: Iterable<string>): [string, string][] => (hasCloudflare() ? [[CACHE_TAG, tagsOf(marks)]] : []);

const refs = (): { own: string; pages: string } => {
  const site = `pressa_${createHash('sha256').update(siteAddress()).digest('hex').slice(0, 8)}`;
  return { own: `${site}_own`, pages: `${site}_pages` };
};
const rulesetOf = (zone: string): Promise<any> =>
  ask(`/zones/${zone}/rulesets/phases/${PHASE}/entrypoint`).catch((error: NetworkError) => {
    if (error.status === 404) return null;
    throw error;
  });
async function removeRules(zone: string): Promise<any> {
  const set = await rulesetOf(zone);
  const mine = Object.values(refs());
  for (const rule of set?.rules ?? [])
    if (mine.includes(rule.ref)) await ask(`/zones/${zone}/rulesets/${set.id}/rules/${rule.id}`, 'DELETE');
  return set;
}
/** Later rules win, so these stand at the end. The one that keeps people apart goes first, and there is no moment without it. */
async function writeRules(zone: string): Promise<void> {
  const { own, pages } = expressions();
  const rules = [
    {
      ref: refs().own,
      description: 'Pressa: people who are signed in',
      expression: own,
      action: 'set_cache_settings',
      action_parameters: { cache: false },
    },
    // Answers that do not say they may be kept stay outside.
    {
      ref: refs().pages,
      description: 'Pressa: pages for visitors',
      expression: pages,
      action: 'set_cache_settings',
      action_parameters: { cache: true, edge_ttl: { mode: 'bypass_by_default' }, browser_ttl: { mode: 'respect_origin' } },
    },
  ];
  const set = await removeRules(zone);
  if (!set) await ask(`/zones/${zone}/rulesets`, 'POST', { name: 'default', kind: 'zone', phase: PHASE, rules });
  else for (const rule of rules) await ask(`/zones/${zone}/rulesets/${set.id}/rules`, 'POST', rule);
}
/** Finds the zone by the address of the site, from the longest name to the shortest. */
async function findZone(): Promise<string> {
  if (zoneOf()) {
    if (!isZone(zoneOf())) throw new Error('Podaj identyfikator strefy Cloudflare: 32 znaki z zakładki Overview.');
    return zoneOf();
  }
  const names = new URL(siteAddress()).hostname.split('.');
  for (let from = 0; from < names.length - 1; from++) {
    const [zone] = (await ask(`/zones?name=${encodeURIComponent(names.slice(from).join('.'))}`)) ?? [];
    if (zone?.id) return zone.id;
  }
  throw new Error('Ten klucz nie widzi strefy tej witryny. Dodaj mu prawo Zone Read albo wpisz identyfikator strefy w ustawieniach.');
}
const clearTags = (zone: string, tags: string[]): Promise<any> => ask(`/zones/${zone}/purge_cache`, 'POST', { tags });
/** Clears by the marks of a change, which reaches also pages this process has already forgotten. Returns how many requests it took. */
export async function clearCloudflare(marks: readonly string[]): Promise<number> {
  const tags = orderTags(marks);
  for (let from = 0; from < tags.length; from += TAGS) await clearTags(zoneOf(), tags.slice(from, from + TAGS));
  return Math.ceil(tags.length / TAGS);
}

/** Tries the network on the living site. */
export const tryCloudflare = (zone = zoneOf()): Promise<void> =>
  tryCopies({
    network: true,
    clear: (tag) => clearTags(zone, [tag]),
    check: (answer) => {
      if (!answer.headers.has('cf-ray'))
        throw new Error('Adres witryny nie prowadzi przez Cloudflare. Włącz pomarańczową chmurkę przy rekordzie DNS.');
    },
    idle: new Error('Cloudflare nie trzyma kopii mimo dodanych reguł. Sprawdź, czy na liście Cache Rules nie ma reguły, która to wyłącza.'),
  });
/** Adds the rules, tries them on the living site, and takes them back when anything is wrong. */
export async function startCloudflare(): Promise<void> {
  if (option('edge') !== 'cloudflare' || !decrypt(option('edge_token')))
    throw new Error('Najpierw wybierz Cloudflare i zapisz klucz w ustawieniach.');
  let zone = '';
  try {
    zone = await findZone();
    await writeRules(zone);
    await tryCloudflare(zone);
    await setOption('edge_zone', zone);
    await setOption('cloudflare', written());
  } catch (error) {
    if (zone) await removeRules(zone).catch((other) => console.error('[cloudflare]', other.message));
    if ([401, 403].includes((error as NetworkError).status ?? 0))
      throw new Error('Cloudflare odrzuciło klucz. Potrzebuje praw: Zone Read, Cache Purge i Cache Rules Edit dla tej strefy.');
    throw error;
  }
}
export async function stopCloudflare(): Promise<void> {
  await removeRules(zoneOf());
  await setOption('cloudflare', '');
}
/** Brings the rules up to date with the cookies and addresses from the settings. */
export async function refreshCloudflare(): Promise<void> {
  if (!hasCloudflare() || option('cloudflare') === written()) return;
  await writeRules(zoneOf());
  await setOption('cloudflare', written());
}
