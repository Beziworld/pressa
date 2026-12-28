import { t } from './i18n.ts';
import { option, setOption } from './options.ts';
import { installed } from './packages.ts';
import { fits, newer } from '../box/package.ts';
import { isAuthentic, VERSION } from './updates.ts';
import { isWithin } from './util.ts';

/** What the automatic check has found about a version, from 0 to 100, with plain remarks. */
export interface Marks {
  security: number;
  speed: number;
  accessibility: number;
  remarks: string[];
}
export interface CatalogEntry {
  slug: string;
  name: string;
  description: string;
  author: string;
  version: string;
  pressa: string;
  key: string;
  url: string;
  hash: string;
  needs: string[];
  homepage?: string;
  updated: string;
  marks: Marks;
  languages?: string[];
}
export interface Catalog {
  format: 1;
  made: string;
  plugins: CatalogEntry[];
  themes: { slug: string; name: string; description: string; author: string; homepage: string; screenshot?: string }[];
}
/** The public catalogue. Another one, such as that of an agency, can be named in the settings. */
export const PUBLIC = 'https://raw.githubusercontent.com/Beziworld/pressa/catalog/index.json';
export const catalogUrl = (): string => String(option('catalog_url', '') || PUBLIC);
const memory: { url: string; at: number; value: Catalog | null } = { url: '', at: 0, value: null };
const load = async (url: string, limit: number): Promise<Buffer> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > limit) throw new Error('size');
  return data;
};
/** Reads the catalogue. The public one has to carry the signature of Pressa, so a stolen address cannot put another key next to a known plugin. */
export async function readCatalog(fresh = false): Promise<Catalog> {
  const url = catalogUrl();
  if (!fresh && memory.value && memory.url === url && isWithin(memory.at, 36e5)) return memory.value;
  try {
    const data = await load(url, 5 * 1048576);
    if (url === PUBLIC && !isAuthentic(data, (await load(`${url}.sig`, 1024)).toString())) throw new Error('signature');
    const value = JSON.parse(data.toString()) as Catalog;
    if (value.format !== 1 || !Array.isArray(value.plugins)) throw new Error('format');
    Object.assign(memory, { url, at: Date.now(), value });
    return value;
  } catch (error) {
    throw new Error(t('Katalogu wtyczek nie da się teraz odczytać.'), { cause: error });
  }
}
/** The file of an entry, compared with the hash from the catalogue. */
export async function takePackage(entry: CatalogEntry): Promise<Buffer> {
  const { createHash } = await import('node:crypto');
  const data = await load(new URL(entry.url, catalogUrl()).href, 6 * 1048576).catch((error) => {
    throw new Error(t('Nie udało się pobrać wtyczki.'), { cause: error });
  });
  if (createHash('sha256').update(data).digest('hex') !== entry.hash)
    throw new Error('Pobrany plik różni się od tego z katalogu. Nic nie zmieniono.');
  return data;
}
/** Brings translations made by the community. They come from the same address as the catalogue and hold plain texts only. */
export async function bringTranslations(): Promise<number> {
  const list = installed();
  const { plugins } = await readCatalog(true);
  let count = 0;
  const next = structuredClone(list);
  for (const entry of plugins)
    for (const code of list[entry.slug] ? (entry.languages ?? []) : []) {
      if (!/^[a-z]{2}$/.test(code)) continue;
      const texts = await load(new URL(`translations/${entry.slug}/${code}.json`, catalogUrl()).href, 1048576)
        .then((data) => JSON.parse(data.toString()) as Record<string, unknown>)
        .catch(() => null);
      const good = Object.entries(texts ?? {}).filter(
        (pair): pair is [string, string] => typeof pair[1] === 'string' && !!pair[1] && !/[<>]/.test(pair[1]),
      );
      if (!good.length) continue;
      next[entry.slug].translations = { ...next[entry.slug].translations, [code]: Object.fromEntries(good) };
      count += good.length;
    }
  if (JSON.stringify(next) !== JSON.stringify(list)) await setOption('packages', next);
  return count;
}
/** Newer versions of packaged plugins that work with this Pressa and carry the key known here. */
export async function packageUpdates(): Promise<CatalogEntry[]> {
  const list = installed();
  if (!Object.keys(list).length) return [];
  const { plugins } = await readCatalog();
  return plugins.filter(
    (entry) => list[entry.slug] && newer(entry.version, list[entry.slug].manifest.version) && fits(VERSION, entry.pressa),
  );
}
