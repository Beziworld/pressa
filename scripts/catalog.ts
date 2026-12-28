import { createHash, createPrivateKey, sign } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Catalog, CatalogEntry } from '../src/core/catalog.ts';
import { checkPlugin } from '../src/box/kit.ts';
import { newer, open } from '../src/box/package.ts';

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
  /** The key before the present one, with the pull request where the change was agreed. */ formerKeys?: { key: string; agreed: string }[];
}
const before: Catalog | null = existsSync(path.join(root, 'index.json'))
  ? JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'))
  : null;
const plugins: CatalogEntry[] = [];
const problems: string[] = [];
mkdirSync(path.join(root, 'packages'), { recursive: true });
for (const file of globSync('plugins/*.json', { cwd: root }).sort()) {
  const slug = path.basename(file, '.json');
  try {
    const { url, key, formerKeys = [] } = JSON.parse(readFileSync(path.join(root, file), 'utf8')) as Submission;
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
      hash: createHash('sha256').update(data).digest('hex'),
      needs: [
        ...(manifest.needs.network ?? []),
        ...Object.entries(manifest.needs)
          .filter(([name, value]) => name !== 'network' && value)
          .map(([name]) => name),
      ],
      ...(manifest.homepage ? { homepage: manifest.homepage } : {}),
      updated: known?.version === manifest.version ? known.updated : new Date().toISOString().slice(0, 10),
      marks: { security: report.security, speed: report.speed, accessibility: report.accessibility, remarks: report.remarks.slice(0, 20) },
      ...(existsSync(folder) ? { languages: readdirSync(folder).flatMap((name) => /^([a-z]{2})\.json$/.exec(name)?.[1] ?? []) } : {}),
    });
    console.log(`${slug} ${manifest.version}: ${report.security} / ${report.speed} / ${report.accessibility}`);
  } catch (error) {
    problems.push(`${slug}: ${(error as Error).message}`);
  }
}
const themes = globSync('themes/*.json', { cwd: root })
  .sort()
  .map((file) => ({ slug: path.basename(file, '.json'), ...JSON.parse(readFileSync(path.join(root, file), 'utf8')) }));
const same = before && JSON.stringify([before.plugins, before.themes]) === JSON.stringify([plugins, themes]);
if (!same)
  writeFileSync(
    path.join(root, 'index.json'),
    `${JSON.stringify({ format: 1, made: new Date().toISOString().slice(0, 10), plugins, themes } satisfies Catalog, null, 2)}\n`,
  );
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
