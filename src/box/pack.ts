import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Box, type Announced } from './box.ts';
import { checkManifest, seal, type Manifest } from './package.ts';

/** Joins the code of a plugin and of the packages it uses into one file. */
export async function bundle(input: string): Promise<string> {
  const { rolldown } = await import('rolldown');
  const build = await rolldown({
    input: path.resolve(input),
    platform: 'neutral',
    external: [/^node:/],
    resolve: { mainFields: ['module', 'main'] },
    logLevel: 'warn',
    plugins: [
      {
        name: 'kit',
        resolveId: (name: string) => (name === 'pressa-kit' ? { id: '\0kit' } : null),
        load: (id: string) => (id === '\0kit' ? 'export const definePlugin = (plugin) => plugin;' : null),
      },
    ],
  });
  const { output } = await build.generate({ format: 'esm', codeSplitting: false });
  return output[0].code;
}
const entryOf = (folder: string): string => {
  const found = ['plugin.ts', 'plugin.js', 'plugin.mjs', 'src/plugin.ts']
    .map((name) => path.join(folder, name))
    .find((file) => existsSync(file));
  if (!found) throw new Error('W katalogu nie ma pliku plugin.ts.');
  return found;
};
export interface Built {
  files: Map<string, Buffer>;
  manifest: Manifest;
}
/** Builds a plugin and starts it once, so that its description says exactly what it does. */
export async function build(folder: string, work: string): Promise<Built> {
  mkdirSync(work, { recursive: true });
  const draft = mkdtempSync(path.join(work, 'build-'));
  try {
    const files = new Map<string, Buffer>([['plugin.mjs', Buffer.from(await bundle(entryOf(folder)))]]);
    for (const name of ['client.js', 'style.css', 'icon.svg', 'README.md'])
      if (existsSync(path.join(folder, name))) files.set(name, readFileSync(path.join(folder, name)));
    if (existsSync(path.join(folder, 'client.ts'))) files.set('client.js', Buffer.from(await bundle(path.join(folder, 'client.ts'))));
    if (existsSync(path.join(folder, 'lang')))
      for (const name of readdirSync(path.join(folder, 'lang')))
        if (/^[a-z]{2}\.json$/.test(name)) files.set(`lang/${name}`, readFileSync(path.join(folder, 'lang', name)));
    writeFileSync(path.join(draft, 'plugin.mjs'), files.get('plugin.mjs')!);
    const box = new Box({
      folder: draft,
      runners: path.join(work, 'runner'),
      answer: async (method) => {
        throw new Error(`Przy starcie wtyczka tylko się zapowiada, a woła ${method}.`);
      },
      log: (text) => console.error(text),
    });
    let announced: Announced;
    try {
      announced = await box.start();
    } finally {
      box.stop();
    }
    const { about, things } = announced;
    const manifest = {
      format: 1,
      slug: about.slug,
      name: about.name,
      version: about.version,
      author: about.author,
      description: about.description,
      ...(about.homepage ? { homepage: about.homepage } : {}),
      ...(about.license ? { license: about.license } : {}),
      pressa: about.pressa,
      needs: about.needs ?? {},
      settings: about.settings ?? [],
      ...(about.provides ? { provides: about.provides } : {}),
      ...(about.tables ? { tables: about.tables } : {}),
      things,
    } as Manifest;
    checkManifest(manifest);
    if ((files.has('client.js') || files.has('style.css')) && !manifest.needs.scripts)
      throw new Error('Plik client.js albo style.css wymaga needs: { scripts: true }.');
    if ((things.tasks.length || things.jobs.length) && !manifest.needs.schedule)
      throw new Error('Zadania w tle wymagają needs: { schedule: true }.');
    files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 1)));
    return { files, manifest };
  } finally {
    rmSync(draft, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
/** Builds, describes and signs a plugin. */
export async function pack(folder: string, privateKey: string, work: string): Promise<{ data: Buffer; manifest: Manifest }> {
  const { files, manifest } = await build(folder, work);
  return { data: seal(files, privateKey), manifest };
}
