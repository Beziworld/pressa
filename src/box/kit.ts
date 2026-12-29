import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check } from './check.ts';
import { build, pack } from './pack.ts';
import { fingerprint, makeKeys, open, publicOf, SLUG } from './package.ts';
import { packTheme } from './theme-package.ts';

/** Commands for authors of plugins. The same functions stand behind `npm run pressa plugin:…` and behind the separate kit. */
/** Every command works in a new folder of its own: nobody else can foresee its name, put files there or be in the way. */
async function inWork<T>(job: (work: string) => Promise<T>): Promise<T> {
  const work = mkdtempSync(path.join(tmpdir(), 'pressa-kit-'));
  try {
    return await job(work);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
const KEY = '.pressa-key';
/** The key of the author: from the variable PRESSA_KEY, as in a workflow, or from the file next to the plugin. */
export function keyOf(folder: string): string {
  const given = process.env.PRESSA_KEY?.trim();
  if (given) return given;
  for (const place of [folder, process.cwd()])
    if (existsSync(path.join(place, KEY))) return readFileSync(path.join(place, KEY), 'utf8').trim();
  throw new Error(`Nie ma klucza. Utwórz go poleceniem key i zachowaj plik ${KEY}: bez niego nie wydasz następnej wersji.`);
}
export function newKey(folder: string): string {
  const file = path.join(folder, KEY);
  if (existsSync(file)) throw new Error(`Klucz już jest: ${file}. Nowy oznaczałby nowego właściciela wtyczki.`);
  const { privateKey, publicKey } = makeKeys();
  writeFileSync(file, `${privateKey}\n`, { mode: 0o600 });
  const ignore = path.join(folder, '.gitignore');
  const list = existsSync(ignore) ? readFileSync(ignore, 'utf8') : '';
  if (!list.split(/\r?\n/).includes(KEY)) writeFileSync(ignore, `${list}${list && !list.endsWith('\n') ? '\n' : ''}${KEY}\n`);
  return fingerprint(publicKey);
}
export async function packPlugin(folder: string, out = ''): Promise<{ file: string; key: string }> {
  const key = keyOf(folder);
  const { data, manifest } = await inWork((work) => pack(folder, key, work));
  const file = out || path.join(folder, 'dist', `${manifest.slug}-${manifest.version}.pressa`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
  return { file, key: fingerprint(publicOf(key)) };
}
export function packThemeTo(folder: string, out = ''): { file: string; key: string } {
  const key = keyOf(folder);
  const { data, manifest } = packTheme(folder, key);
  const file = out || path.join(folder, 'dist', `${manifest.slug}-${manifest.version}.pressa`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
  return { file, key: fingerprint(publicOf(key)) };
}
/** Begins a theme without code: a description, styles, one layout and a key. */
export function newTheme(folder: string, parent: string): { slug: string; key: string } {
  const slug = path.basename(path.resolve(folder));
  if (!SLUG.test(slug)) throw new Error('Nazwa katalogu może mieć małe litery, cyfry i myślniki.');
  if (existsSync(path.join(folder, 'theme.json'))) throw new Error('W tym katalogu jest już motyw.');
  mkdirSync(path.join(folder, 'layouts'), { recursive: true });
  const about = {
    format: 1,
    slug,
    name: slug[0].toUpperCase() + slug.slice(1).replaceAll('-', ' '),
    version: '1.0.0',
    author: 'Autor',
    description: 'Opis widoczny na ekranie Motywy.',
    pressa: '>=1.2 <2',
    ...(parent && parent !== 'none' ? { parent } : {}),
    palette: { light: { bg: '#ffffff', band: '#f3f4f7' }, dark: { bg: '#10131b', band: '#1a1f2b' } },
    defaults: { accent: '#0a6b4d', look_button: 'soft' },
    options: [
      {
        title: 'Karty',
        fields: [{ name: 'card_line', label: 'Grubość ramki', type: 'range', default: 1, min: 0, max: 6, css: '--card-line', unit: 'px' }],
      },
    ],
    layouts: [{ place: 'card', title: 'Karta wpisu' }],
  };
  writeFileSync(path.join(folder, 'theme.json'), `${JSON.stringify(about, null, 2)}\n`);
  writeFileSync(
    path.join(folder, 'style.css'),
    '.part-card {\n  padding: 20px;\n  border: var(--card-line) solid var(--line);\n  border-radius: var(--radius);\n}\n',
  );
  const block = (name: string, settings = {}): string =>
    `<div class="block-dynamic" data-block="${name}" data-attrs="${JSON.stringify(settings).replaceAll('"', '&quot;')}"></div>`;
  writeFileSync(
    path.join(folder, 'layouts', 'card.html'),
    `${[block('entry-image', { link: true }), block('entry-title', { link: true, level: '3' }), block('entry-excerpt')].join('\n')}\n`,
  );
  return { slug, key: newKey(folder) };
}
/** Checks a folder with a plugin or a finished file. */
export const checkPlugin = (target: string): Promise<{ text: string; good: boolean; report: Awaited<ReturnType<typeof check>> }> =>
  inWork((work) => checkIn(target, work));
async function checkIn(target: string, work: string): ReturnType<typeof checkPlugin> {
  const found = target.endsWith('.pressa') ? open(readFileSync(target)) : { ...(await build(target, work)), key: '', publicKey: '' };
  const place = path.join(work, `check-${process.pid}-${Date.now()}`);
  for (const [name, data] of found.files) {
    mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
    writeFileSync(path.join(place, name), data);
  }
  const report = await check(found, place, work);
  const { manifest } = found;
  return {
    report,
    good: report.security > 0 && report.accessibility >= 90 && report.speed >= 60,
    text: [
      `${manifest.name} ${manifest.version}`,
      `Bezpieczeństwo: ${report.security}`,
      `Szybkość: ${report.speed}`,
      `Dostępność: ${report.accessibility}`,
      ...Object.entries(report.times).map(([name, time]) => `  ${name}: ${time} ms`),
      ...(report.remarks.length ? ['', ...report.remarks.map((text) => `- ${text}`)] : ['', 'Bez uwag.']),
    ].join('\n'),
  };
}
/** Collects texts of a plugin that people see into files of languages, and says how many wait for a translation. */
export async function collectStrings(folder: string, languages: string[]): Promise<string[]> {
  const { files, manifest } = await inWork((work) => build(folder, work));
  const texts = new Set<string>();
  for (const [, , text] of files
    .get('plugin.mjs')!
    .toString()
    .matchAll(/\.t\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g))
    texts.add(text.replace(/\\(.)/g, '$1'));
  const visit = (value: unknown, name = ''): void => {
    if (typeof value === 'string') {
      if (
        ['label', 'title', 'help', 'description', 'button', 'placeholder', 'name'].includes(name) &&
        /\p{L}{2}/u.test(value) &&
        !/^[a-z0-9_-]+$/.test(value)
      )
        texts.add(value);
      return;
    }
    if (Array.isArray(value)) value.forEach((item) => visit(item, name));
    else if (value && typeof value === 'object')
      for (const [key, item] of Object.entries(value))
        if (name === 'options' && typeof item === 'string') texts.add(item);
        else visit(item, key);
  };
  visit({ name: manifest.name, description: manifest.description, settings: manifest.settings, things: manifest.things });
  mkdirSync(path.join(folder, 'lang'), { recursive: true });
  const all = new Set([
    ...languages,
    ...readdirSync(path.join(folder, 'lang')).flatMap((file) => /^([a-z]{2})\.json$/.exec(file)?.[1] ?? []),
  ]);
  return [...all].map((code) => {
    const file = path.join(folder, 'lang', `${code}.json`);
    const known: Record<string, string> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    writeFileSync(
      file,
      `${JSON.stringify(Object.fromEntries([...texts].sort((a, b) => a.localeCompare(b, 'pl')).map((text) => [text, known[text] ?? ''])), null, 2)}\n`,
    );
    return `${code}: ${[...texts].filter((text) => known[text]).length} / ${texts.size}`;
  });
}

const PLUGIN = (slug: string, name: string): string => `import { definePlugin } from 'pressa-kit';

export default definePlugin({
  slug: '${slug}', name: '${name}', version: '1.0.0', author: 'Twoja nazwa', license: 'MIT', pressa: '>=1.0 <2',
  description: 'Jedno zdanie o tym, co robi wtyczka.',
  settings: [{ title: 'Ustawienia', fields: [{ name: 'greeting', label: 'Powitanie', type: 'text', default: 'Dzień dobry' }] }],
  register(api) {
    api.addBlock({
      name: '${slug}', label: '${name}', icon: 'plug', category: 'dynamic', description: 'Pokazuje powitanie z ustawień.',
      fields: [{ name: 'name', label: 'Imię', type: 'text' }],
      render: ({ name }) => \`<p>\${api.escape(api.settings().greeting)}\${name ? \`, \${api.escape(name)}\` : ''}!</p>\`,
    });
  },
});
`;
const TEST = (slug: string): string => `import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPlugin } from 'pressa-kit/testing';

let plugin;
before(async () => { plugin = await startPlugin(import.meta.dirname); });
after(() => plugin.stop());

test('greets with the text from the settings', async () => {
  assert.equal(await plugin.block('${slug}'), '<p>Dzień dobry!</p>');
  plugin.site.settings.greeting = 'Cześć';
  assert.equal(await plugin.block('${slug}', { name: 'Ola <b>' }), '<p>Cześć, Ola &lt;b&gt;!</p>');
});
`;
const WORKFLOW = `# Tests every change, and publishes a package when a tag such as v1.0.0 is pushed.
name: Plugin
on:
  push:
    branches: [main]
    tags: ['v*']
  pull_request:
permissions:
  contents: write
jobs:
  plugin:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 26
      - run: npm ci
      - run: npm test
      - run: npm run check
      - name: Publish the package
        if: startsWith(github.ref, 'refs/tags/v')
        env:
          PRESSA_KEY: \${{ secrets.PRESSA_KEY }}
          GH_TOKEN: \${{ github.token }}
        run: |
          test -n "$PRESSA_KEY"
          npm run pack
          gh release create "$GITHUB_REF_NAME" dist/*.pressa --generate-notes
`;
/** Address of the kit that belongs to a version of Pressa. */
export const KIT = 'https://github.com/Beziworld/pressa/releases/latest/download/pressa-kit.tgz';
/** Starts a repository of a plugin: code, a test, a workflow and a key. */
export function newPlugin(folder: string, kit = KIT): { slug: string; key: string } {
  const slug = path.basename(path.resolve(folder)).toLowerCase();
  if (!SLUG.test(slug)) throw new Error('Nazwa katalogu ma być nazwą wtyczki: małe litery, cyfry i myślniki, na przykład moja-wtyczka.');
  if (existsSync(folder) && readdirSync(folder).some((name) => name !== '.git')) throw new Error(`Katalog ${folder} nie jest pusty.`);
  const name = slug.replace(/-/g, ' ').replace(/^./, (letter) => letter.toUpperCase());
  const files: Record<string, string> = {
    'plugin.ts': PLUGIN(slug, name),
    'plugin.test.mjs': TEST(slug),
    '.github/workflows/plugin.yml': WORKFLOW,
    '.gitignore': 'node_modules/\ndist/\n',
    'package.json': `${JSON.stringify({ name: slug, version: '1.0.0', private: true, type: 'module', scripts: { test: 'node --test', check: 'pressa-kit check .', pack: 'pressa-kit pack .', strings: 'pressa-kit strings . en de' }, devDependencies: { 'pressa-kit': kit } }, null, 2)}\n`,
    'tsconfig.json': `${JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'es2024', lib: ['es2024', 'dom'], noEmit: true, skipLibCheck: true } }, null, 2)}\n`,
    'README.md': `# ${name}\n\nWtyczka do Pressy.\n\n\`\`\`bash\nnpm install\nnpm test        # testy w tym samym zamkniętym procesie co na stronie\nnpm run check   # bezpieczeństwo, szybkość i dostępność\nnpm run pack    # podpisany plik w katalogu dist\n\`\`\`\n\nPlik \`.pressa\` z katalogu \`dist\` wgraj w panelu: Wtyczki, Dodaj wtyczkę.\n\nPlik \`.pressa-key\` podpisuje wydania. Zachowaj jego kopię i nie umieszczaj go w repozytorium. Do wydań z GitHuba wpisz jego treść jako sekret \`PRESSA_KEY\`, zmień numer wersji i wypchnij znacznik \`v1.0.0\`.\n`,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  }
  return { slug, key: newKey(folder) };
}
/** The program of the kit. */
export async function runKit([name = '', target = '.', ...rest]: string[]): Promise<number> {
  switch (name) {
    case 'new': {
      const { slug, key } = newPlugin(target);
      console.log(
        `Wtyczka ${slug} jest gotowa do pracy.\nKlucz: ${key}. Zachowaj kopię pliku .pressa-key.\n\ncd ${target}\nnpm install\nnpm test`,
      );
      return 0;
    }
    case 'key':
      console.log(`Klucz: ${newKey(target)}. Zachowaj kopię pliku .pressa-key.`);
      return 0;
    case 'pack': {
      const { file, key } = await packPlugin(target, rest[0]);
      console.log(`${file}\nKlucz: ${key}`);
      return 0;
    }
    case 'check': {
      const { text, good } = await checkPlugin(target);
      console.log(text);
      return good ? 0 : 1;
    }
    case 'strings':
      console.log((await collectStrings(target, rest)).join('\n'));
      return 0;
    default:
      console.log(
        'pressa-kit new <katalog>             nowa wtyczka z testami i wydawaniem\npressa-kit check <katalog|plik>      bezpieczeństwo, szybkość i dostępność\npressa-kit pack <katalog> [plik]     podpisana paczka\npressa-kit strings <katalog> [en de] teksty do tłumaczenia\npressa-kit key <katalog>             klucz autora',
      );
      return name ? 1 : 0;
  }
}
