import { createHash, createPrivateKey, sign } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readBad } from '../src/core/bad-versions.ts';
import type { Catalog, CatalogEntry, CatalogTheme } from '../src/core/catalog.ts';
import { checkPlugin } from '../src/box/kit.ts';
import { newer, open } from '../src/box/package.ts';
import { openTheme } from '../src/box/theme-package.ts';

/**
 * Makes the public catalogue out of submissions: `node scripts/catalog.ts`. A submission is a
 * file catalog/plugins/<slug>.json with the address of a package and the key of its author. Each
 * package is downloaded, its signature compared with the key, and the plugin run and marked. A
 * package with another key stops the work, because a new owner has to be confirmed by a person.
 * With `--sign` nothing is checked and the finished index gets its signature, so the key is never
 * in the same process as the plugins.
 */
const root = path.join(import.meta.dirname, '../catalog');
if (process.argv.includes('--sign')) {
  if (!process.env.RELEASE_KEY) throw new Error('RELEASE_KEY is empty.');
  writeFileSync(
    path.join(root, 'index.json.sig'),
    sign(null, readFileSync(path.join(root, 'index.json')), createPrivateKey(process.env.RELEASE_KEY)).toString('base64'),
  );
  process.exit();
}
interface Submission {
  url: string;
  key: string;
  /** The version that closes a hole; sites do not wait with it. */ security?: string;
  /** The key before the present one, with the pull request where the change was agreed. */ formerKeys?: { key: string; agreed: string }[];
}
const before: Catalog | null = existsSync(path.join(root, 'index.json'))
  ? JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'))
  : null;
const hashOf = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
/** Sites wait by this day, so another file under the same number is a new version for them. */
const firstDay = (known: Pick<CatalogTheme, 'version' | 'hash' | 'updated'> | undefined, version: string, data: Buffer): string =>
  known?.updated && known.version === version && known.hash === hashOf(data) ? known.updated : new Date().toISOString().slice(0, 10);
const plugins: CatalogEntry[] = [];
const problems: string[] = [];
mkdirSync(path.join(root, 'packages'), { recursive: true });
for (const file of globSync('plugins/*.json', { cwd: root }).sort()) {
  const slug = path.basename(file, '.json');
  try {
    const { url, key, security, formerKeys = [] } = JSON.parse(readFileSync(path.join(root, file), 'utf8')) as Submission;
    const local = path.join(root, 'packages', `${slug}.pressa`);
    const data = /^https:\/\//.test(url)
      ? Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).arrayBuffer())
      : readFileSync(path.resolve(root, url));
    const found = open(data);
    if (found.manifest.slug !== slug) throw new Error(`paczka ma nazwę ${found.manifest.slug}`);
    if (found.key !== key) throw new Error('paczkę podpisał ktoś inny, niż mówi zgłoszenie');
    const known = before?.plugins.find((item) => item.slug === slug);
    if (known && known.key !== key && !formerKeys.some((item) => item.key === known.key && /^https:\/\//.test(item.agreed)))
      throw new Error('klucz jest inny niż w katalogu, a w formerKeys nie ma poprzedniego z odnośnikiem do zgody');
    if (known && newer(known.version, found.manifest.version)) throw new Error('wersja jest starsza niż w katalogu');
    writeFileSync(local, data);
    const { report } = await checkPlugin(local);
    const { manifest } = found;
    const folder = path.join(root, 'translations', slug);
    plugins.push({
      slug,
      name: manifest.name,
      description: manifest.description,
      author: manifest.author,
      version: manifest.version,
      pressa: manifest.pressa,
      key,
      url: `packages/${slug}.pressa`,
      hash: hashOf(data),
      needs: [
        ...(manifest.needs.network ?? []),
        ...Object.entries(manifest.needs)
          .filter(([name, value]) => name !== 'network' && value)
          .map(([name]) => name),
      ],
      ...(manifest.homepage ? { homepage: manifest.homepage } : {}),
      updated: firstDay(known, manifest.version, data),
      ...(security === manifest.version ? { security: true } : {}),
      marks: { security: report.security, speed: report.speed, accessibility: report.accessibility, remarks: report.remarks.slice(0, 20) },
      ...(existsSync(folder) ? { languages: readdirSync(folder).flatMap((name) => /^([a-z]{2})\.json$/.exec(name)?.[1] ?? []) } : {}),
    });
    console.log(`${slug} ${manifest.version}: ${report.security} / ${report.speed} / ${report.accessibility}`);
  } catch (error) {
    problems.push(`${slug}: ${(error as Error).message}`);
  }
}
const themes: CatalogTheme[] = [];
for (const file of globSync('themes/*.json', { cwd: root }).sort()) {
  const slug = path.basename(file, '.json');
  try {
    const told = JSON.parse(readFileSync(path.join(root, file), 'utf8'));
    if (!told.url) {
      themes.push({ slug, ...told });
      continue;
    }
    const { url, key, security, formerKeys = [] } = told as Submission;
    const data = /^https:\/\//.test(url)
      ? Buffer.from(await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).arrayBuffer())
      : readFileSync(path.resolve(root, url));
    const { manifest, key: found, files } = openTheme(data);
    if (manifest.slug !== slug) throw new Error(`paczka ma nazwę ${manifest.slug}`);
    if (plugins.some((item) => item.slug === slug)) throw new Error('taką nazwę ma już wtyczka');
    if (found !== key) throw new Error('paczkę podpisał ktoś inny, niż mówi zgłoszenie');
    const known = before?.themes.find((item) => item.slug === slug);
    if (known?.key && known.key !== key && !formerKeys.some((item) => item.key === known.key && /^https:\/\//.test(item.agreed)))
      throw new Error('klucz jest inny niż w katalogu, a w formerKeys nie ma poprzedniego z odnośnikiem do zgody');
    if (known?.version && newer(known.version, manifest.version)) throw new Error('wersja jest starsza niż w katalogu');
    writeFileSync(path.join(root, 'packages', `${slug}.pressa`), data);
    const shot = [...files.keys()].find((name) => name.startsWith('screenshot.'));
    if (shot) writeFileSync(path.join(root, 'packages', `${slug}-${shot}`), files.get(shot)!);
    themes.push({
      slug,
      name: manifest.name,
      description: manifest.description,
      author: manifest.author,
      ...(manifest.homepage ? { homepage: manifest.homepage } : {}),
      ...(manifest.parent ? { parent: manifest.parent } : {}),
      version: manifest.version,
      pressa: manifest.pressa,
      key,
      url: `packages/${slug}.pressa`,
      hash: hashOf(data),
      updated: firstDay(known, manifest.version, data),
      ...(security === manifest.version ? { security: true } : {}),
      ...(shot ? { screenshot: `packages/${slug}-${shot}` } : {}),
    });
    console.log(`${slug} ${manifest.version}: motyw`);
  } catch (error) {
    problems.push(`${slug}: ${(error as Error).message}`);
  }
}
const told = existsSync(path.join(root, 'bad.json')) ? JSON.parse(readFileSync(path.join(root, 'bad.json'), 'utf8')) : [];
const bad = readBad(told);
if (bad.length !== told.length) problems.push('bad.json: wpis bez nazwy, zakresu wersji albo powodu po angielsku');
const same = before && JSON.stringify([before.plugins, before.themes, before.bad ?? []]) === JSON.stringify([plugins, themes, bad]);
if (!same)
  writeFileSync(
    path.join(root, 'index.json'),
    `${JSON.stringify({ format: 1, made: new Date().toISOString().slice(0, 10), plugins, themes, bad } satisfies Catalog, null, 2)}\n`,
  );
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
