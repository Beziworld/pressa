import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { newTheme, packThemeTo } from '../src/box/kit.ts';
import { makeKeys, open, seal } from '../src/box/package.ts';
import { cssProblem, openTheme, sealTheme, type ThemeManifest } from '../src/box/theme-package.ts';
import { applyFiles } from '../src/core/deploy.ts';
import { fontFaces } from '../src/core/fonts.ts';
import { lookVariables } from '../src/core/look.ts';
import { storeFile } from '../src/core/media.ts';
import { option, setOption } from '../src/core/options.ts';
import { cardHtml, placeHtml } from '../src/core/parts.ts';
import { savePost } from '../src/core/posts.ts';
import { dropWaiting, exportTheme, goBackVersion, installTheme, proposeTheme, removeTheme } from '../src/core/theme-install.ts';
import { installedThemes, readThemeFile, WAITING } from '../src/core/theme-store.ts';
import {
  activeTheme,
  findTheme,
  goBackTheme,
  saveLook,
  styleSheets,
  switchTheme,
  themeBefore,
  themeMarks,
  themeOptions,
  themes,
} from '../src/core/themes.ts';
import { PART } from '../src/core/types.ts';
import { freshSite } from './setup.ts';

const { privateKey } = makeKeys();
const font = readFileSync('node_modules/@fontsource-variable/fraunces/files/fraunces-latin-ext-wght-normal.woff2');
const block = (name: string, settings = {}): string =>
  `<div class="block-dynamic" data-block="${name}" data-attrs="${JSON.stringify(settings).replaceAll('"', '&quot;')}"></div>`;
const about = (more: Partial<ThemeManifest> = {}): ThemeManifest => ({
  format: 1,
  slug: 'dawn',
  name: 'Świt',
  version: '1.0.0',
  author: 'Anna',
  description: 'Jasny motyw',
  pressa: '>=1.0',
  parent: 'paper',
  ...more,
});
const make = (more: Partial<ThemeManifest> = {}, files: Record<string, string | Buffer> = {}, key = privateKey): Buffer =>
  sealTheme(
    about(more),
    new Map(Object.entries({ 'style.css': '.site-head { color: red; }', ...files }).map(([name, data]) => [name, Buffer.from(data)])),
    key,
  );
beforeEach(async () => {
  await freshSite();
  for (const name of ['packaged_themes', 'theme_dawn', 'theme_one', 'theme_paper', 'menu_locations']) await setOption(name, {});
  for (const name of ['fonts', 'look_versions_dawn', 'look_versions_one']) await setOption(name, []);
  await setOption('before_theme', null);
  await setOption('theme', 'one');
});
const folder = mkdtempSync(path.join(os.tmpdir(), 'pressa-theme-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

it('opens only a signed package with files a theme may have', () => {
  const data = make();
  expect([openTheme(data).manifest.name, openTheme(data).key.length > 20]).toEqual(['Świt', true]);
  const changed = Buffer.from(data);
  changed[changed.length - 5] ^= 1;
  expect(() => openTheme(changed)).toThrow('podpis');
  expect(() => open(data)).toThrow();
  expect(() => make({}, { 'plugin.js': 'alert(1)' })).toThrow();
  expect(() => make({ slug: 'Dawn!' })).toThrow('slug');
  expect(() => make({ palette: { light: { bg: 'red;}' } } })).toThrow('palette');
  expect(() => make({ options: [{ title: 'A', fields: [{ name: 'a', label: 'A', type: 'html' as 'color' }] }] })).toThrow('options');
  expect(seal).toBeTypeOf('function');
});
it('refuses styles and layouts that reach other servers', () => {
  const files = ['images/a.webp'];
  for (const css of [
    '@import "a.css";',
    '@\\69mport "a.css";',
    'a{background:url(https://x.test/a)}',
    'a{background:url("//x.test/a")}',
    'a{background:u\\72l(https://x.test/a)}',
    'a{background:image-set("https://x.test/a" 1x)}',
    'a{background:url(images/b.webp)}',
    'a{width:expression(1)}',
    '</style><script>',
  ])
    expect(cssProblem(css, files), css).not.toBe('');
  expect(cssProblem('/* https://x.test */ a{background:url("images/a.webp")} b{mask:url(data:image/svg+xml,x)}', files)).toBe('');
  const layout = (content: string) => make({ layouts: [{ place: 'footer', title: 'S', content }] });
  expect(() => layout('<p><img src="https://x.test/a.png" alt=""></p>')).toThrow('footer');
  expect(() => layout('<p><img src="/theme-files/images/none.webp" alt=""></p>')).toThrow('none.webp');
  expect(openTheme(layout('<p onclick="a()">A<script>a()</script></p>')).manifest.layouts![0].content).not.toMatch(/script|onclick/);
});
it.each(['paper', 'studio', undefined])('dresses the site with a theme on %s', async (parent) => {
  await installTheme(
    make(
      {
        parent,
        defaults: { accent: '#123456', look_head: 'display' },
        fonts: [
          { key: 'display', name: 'Display', kind: 'serif', files: [{ file: 'fonts/display.woff2', from: 100, to: 900, italic: false }] },
        ],
        options: [
          {
            title: 'Karty',
            fields: [
              { name: 'line', label: 'Ramka', type: 'range', default: 3, min: 0, max: 9, css: '--card-line', unit: 'px' },
              { name: 'shape', label: 'Kształt', type: 'select', default: 'soft', options: { soft: 'A', sharp: 'B' }, mark: true },
            ],
          },
        ],
        layouts: [
          { place: 'card', title: 'Karta', content: block('entry-title', { link: true }) },
          { place: 'footer', title: 'Stopka', content: '<p>Stopka <img src="/theme-files/images/a.webp" alt=""></p>' },
        ],
      },
      { 'fonts/display.woff2': font, 'images/a.webp': 'x' },
    ),
  );
  expect(option('theme')).toBe('one');
  await switchTheme('dawn');
  const theme = activeTheme();
  const { stamp } = installedThemes().dawn;
  expect([theme.slug, themes().some((item) => item.slug === 'dawn')]).toEqual(['dawn', true]);
  const sheets = styleSheets();
  expect(sheets.at(-1)).toBe(`/pressa/theme/dawn/${stamp}/style.css`);
  expect(sheets.length > 1).toBe(parent !== undefined);
  expect((await readThemeFile('dawn', stamp, 'style.css'))?.toString()).toContain('color: red');
  expect(await readThemeFile('dawn', stamp, '../../secret')).toBeFalsy();
  expect(await readThemeFile('dawn', 'other', 'style.css')).toBeFalsy();
  const options = themeOptions();
  expect([options.accent, options.line, options.look_head]).toEqual(['#123456', 3, 'theme-dawn-display']);
  expect(lookVariables(options, theme)).toMatchObject({ '--card-line': '3px' });
  expect(await fontFaces([options.look_head])).toContain(`/pressa/theme/dawn/${stamp}/fonts/display.woff2`);
  expect(themeMarks(options)).toMatchObject({ 'data-theme-shape': 'soft' });
  const post = await savePost({ type: 'post', status: 'publish', title: 'Tytuł', content: '<p>A</p>' });
  const page = { query: { kind: 'home', posts: [], page: 1, pages: 1, root: true } } as any;
  expect(await cardHtml(post, page, options)).toContain('Tytuł');
  expect(await placeHtml('footer', page, options)).toContain(`/pressa/theme/dawn/${stamp}/images/a.webp`);
  await savePost({ type: PART, title: 'Moja', status: 'publish', content: '<p>własna</p>', meta: { part_place: 'footer' } });
  expect(await placeHtml('footer', page, options)).toContain('własna');
});
it('keeps a new version waiting, takes it and goes back', async () => {
  await installTheme(make());
  await switchTheme('dawn');
  await saveLook('dawn', { accent: '#112233' }, 'Anna');
  const next = make({ version: '1.1.0' }, { 'style.css': 'b { color: blue; }' });
  expect(await installTheme(next)).toEqual({ slug: `dawn${WAITING}`, waiting: true });
  expect([
    activeTheme().version,
    findTheme(`dawn${WAITING}`)?.version,
    themes().filter((item) => item.slug.startsWith('dawn')).length,
  ]).toEqual(['1.0.0', '1.1.0', 1]);
  expect(themeOptions(undefined, findTheme(`dawn${WAITING}`)).accent).toBe('#112233');
  await switchTheme(`dawn${WAITING}`);
  expect([option('theme'), activeTheme().version, themeOptions().accent, installedThemes().dawn.previous]).toEqual([
    'dawn',
    '1.1.0',
    '#112233',
    '1.0.0',
  ]);
  expect(findTheme(`dawn${WAITING}`)).toBeUndefined();
  expect(await goBackVersion('dawn')).toBe('1.0.0');
  expect([activeTheme().version, themeOptions().accent]).toEqual(['1.0.0', '#112233']);
  await installTheme(next);
  await dropWaiting('dawn');
  expect(Object.keys(installedThemes())).toEqual(['dawn']);
});
it('returns to the theme from before with one step', async () => {
  await setOption('menu_locations', { primary: 7 });
  await saveLook('one', { accent: '#445566' }, 'Anna');
  await installTheme(make());
  await switchTheme('dawn');
  await setOption('menu_locations', {});
  expect(themeBefore()?.theme).toBe('one');
  await expect(removeTheme('dawn')).rejects.toThrow('używa');
  await goBackTheme();
  expect([option('theme'), themeOptions().accent, option('menu_locations')]).toEqual(['one', '#445566', { primary: 7 }]);
  await removeTheme('dawn');
  expect([findTheme('dawn'), await readThemeFile('dawn', 'x', 'style.css')].some(Boolean)).toBe(false);
});
it('says what is wrong before anything is installed', async () => {
  const weak = await proposeTheme(
    make(
      {
        defaults: { accent: '#ffff99' },
        layouts: [{ place: 'single', title: 'Wpis', content: `<p><a href="https://x.test/">x</a></p>${block('no-such')}` }],
      },
      { 'style.css': 'a:focus { outline: none } @keyframes a { to { left: 0 } }', 'images/big.webp': Buffer.alloc(600_000) },
    ),
  );
  const text = weak.remarks.join('\n');
  for (const word of ['kontrast', 'big.webp', 'klawiatury', 'ogranicz ruch', 'zrzutu', 'no-such', 'x.test', 'nie pokazuje treści'])
    expect(text, word).toContain(word);
  expect((await proposeTheme(make({ parent: 'nothing' }))).problem).toContain('nothing');
  expect((await proposeTheme(make({ slug: 'one' }))).problem).toContain('częścią Pressy');
  expect((await proposeTheme(make({ pressa: '>=99' }))).problem).toContain('99');
  await installTheme(make());
  const other = make({ version: '1.2.0' }, {}, makeKeys().privateKey);
  expect((await proposeTheme(other)).newKey).toBe(true);
  await expect(installTheme(other)).rejects.toThrow('ktoś inny');
  await installTheme(other, { agreedKey: openTheme(other).key });
  expect((await proposeTheme(make())).problem).toContain('1.2.0');
});
it('packs a folder and takes themes from a repository', async () => {
  const dir = path.join(folder, 'evening');
  newTheme(dir, 'one');
  const { file } = packThemeTo(dir);
  const data = readFileSync(file);
  expect((await proposeTheme(data)).problem).toBe('');
  await applyFiles({ config: [], packages: [{ name: 'evening.pressa', data: data.toString('base64') }] });
  expect([installedThemes().evening?.manifest.version, option('theme')]).toEqual(['1.0.0', 'one']);
  writeFileSync(path.join(dir, 'style.css'), '@import url(a.css);');
  expect(() => packThemeTo(dir)).toThrow('@import');
});
it('turns the look of the site into a theme that works elsewhere', async () => {
  const { default: sharp } = await import('sharp');
  const picture = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#0a0' } })
    .png()
    .toBuffer();
  const media = await storeFile('las.png', picture, null);
  await saveLook('one', { ...themeOptions(), accent: '#335577', footer_text: 'Tajny tekst' }, 'Anna');
  await savePost({
    type: PART,
    title: 'Stopka',
    status: 'publish',
    content: `<p>Dół <img src="/uploads/${media.file}" alt=""></p>`,
    meta: { part_place: 'footer' },
  });
  const { data } = await exportTheme({ slug: 'mine', name: 'Mój', version: '1.0.0', author: 'Ja', description: 'A' }, picture);
  const { manifest, files, key } = openTheme(data);
  expect(manifest).toMatchObject({ parent: 'one', defaults: { accent: '#335577' }, layouts: [{ place: 'footer' }] });
  expect(JSON.stringify(manifest)).not.toMatch(/Tajny|uploads/);
  expect([...files.keys()].filter((name) => /images|screenshot/.test(name)).length).toBe(2);
  expect(openTheme((await exportTheme({ slug: 'mine', name: 'M', version: '1.0.1', author: 'J', description: 'A' })).data).key).toBe(key);
  await freshSite();
  await installTheme(data);
  await switchTheme('mine');
  expect(themeOptions().accent).toBe('#335577');
  const again = openTheme((await exportTheme({ slug: 'second', name: 'D', version: '1.0.0', author: 'J', description: 'A' })).data);
  expect([again.manifest.parent, again.manifest.layouts?.length]).toEqual(['one', 1]);
});
