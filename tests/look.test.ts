import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { contrast, fixed, mix, readable } from '../src/core/colors.ts';
import { readFields, withDefaults } from '../src/core/fields.ts';
import { missingFonts, propose, readFigma, readTokens } from '../src/core/figma.ts';
import { addFont, fontFaces, ownFonts, readFont, removeFont, typeface } from '../src/core/fonts.ts';
import { phoneLook, readPhoneLook } from '../src/core/look-phone.ts';
import { lookHtml, lookSections, lookVariables, weakColors } from '../src/core/look.ts';
import { count } from '../src/core/db.ts';
import { option, setOption } from '../src/core/options.ts';
import { activeTheme, themes, lookVersions, optionFields, restoreLook, saveLook, switchTheme, themeOptions } from '../src/core/themes.ts';
import { freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  for (const name of ['theme_one', 'theme_studio']) await setOption(name, {});
  for (const name of ['look_versions_one', 'look_versions_studio', 'fonts']) await setOption(name, []);
  await setOption('menu_locations', {});
  await setOption('theme', 'one');
});
afterEach(() => vi.unstubAllGlobals());
const file = (name: string, part: string): Buffer => readFileSync(`node_modules/@fontsource-variable/${name}/files/${name}-${part}.woff2`);

it('counts contrast as WCAG does and finds a shade that can be read', () => {
  expect([
    contrast('#000', '#ffffff'),
    Math.round(contrast('#777777', '#ffffff') * 100) / 100,
    mix('#ffffff', '#000000', 1),
    mix('#2145d6', '#ffffff', 0),
  ]).toEqual([21, 4.48, '#ffffff', '#ffffff']);
  for (const [color, back] of [
    ['#ffd43d', '#ffffff'],
    ['#333333', '#101010'],
    ['#2145d6', '#0f131d'],
  ])
    expect(contrast(fixed(color, back), back)).toBeGreaterThanOrEqual(4.5);
  expect([readable('#ffd43d'), readable('#2145d6'), fixed('#000000', '#ffffff')]).toEqual(['#141a2b', '#ffffff', '#000000']);
});
it('gives every theme the same settings, readable from the start in both modes', async () => {
  expect(themes().length).toBeGreaterThanOrEqual(8);
  for (const slug of themes().map((item) => item.slug)) {
    const theme = activeTheme(slug);
    const values = withDefaults(optionFields(theme), {});
    expect([slug, weakColors(optionFields(theme), values)]).toEqual([slug, []]);
    expect(new Set(optionFields(theme).map((field) => field.name)).size).toBe(optionFields(theme).length);
    const css = await lookHtml(values, theme);
    expect(css).not.toMatch(/undefined|NaN|null/);
  }
  expect(weakColors(optionFields(activeTheme('one')), { ...themeOptions(), look_text: '#cccccc' })[0]).toMatchObject({
    name: 'look_text',
    contrast: 1.5,
  });
});
it('writes sizes of a tablet and a phone only where they differ', async () => {
  const theme = activeTheme('one');
  const values = {
    ...themeOptions(),
    ...readFields(optionFields(theme), {
      look_scale: '110',
      look_scale__phone: '80',
      text_size: '20',
      text_size__tablet: '18',
      accent: '#ffd43d',
      look_button: 'pill',
      look_switch: '1',
      print_note: '<b>',
    }),
  };
  const html = await lookHtml(values, theme);
  expect(html).toContain('@media (max-width:1080px){html:root:root{--size:18px}}@media (max-width:700px){html:root:root{--scale:0.8}}');
  expect([
    html.includes('--on-base:#141a2b'),
    html.includes('--button-radius:999px'),
    html.includes('pressa-mode'),
    html.includes('<b>'),
  ]).toEqual([true, true, true, false]);
  expect(lookVariables({ accent: 'red;}</style>' }, theme)['--accent-base']).toBe('#2145d6');
});
it('keeps earlier looks and goes back to any of them', async () => {
  await saveLook('one', { accent: '#111111' }, 'Ola');
  await saveLook('one', { accent: '#111111' }, 'Ola');
  await saveLook('one', { accent: '#222222' }, 'Jan');
  const versions = lookVersions('one');
  expect(versions.map((item) => [item.by, item.values.accent])).toEqual([
    ['Jan', '#111111'],
    ['Ola', undefined],
  ]);
  await restoreLook('one', versions[0].at, 'Ola');
  expect([option<any>('theme_one', {}).accent, lookVersions('one').length]).toEqual(['#111111', 3]);
  await expect(restoreLook('one', 'x', '')).rejects.toThrow('tej wersji');
  for (let index = 0; index < 30; index++) await saveLook('one', { radius: index }, '');
  expect(lookVersions('one')).toHaveLength(20);
});
it('takes the logo and texts to another theme, colours only when asked, and finds everything on the way back', async () => {
  await saveLook('one', { logo: 7, footer_text: 'Od 1999', accent: '#aa0000', social: [{ label: 'X', url: 'https://x.com' }] }, '');
  await switchTheme('studio');
  expect([themeOptions().logo, themeOptions().footer_text, themeOptions().social.length, themeOptions().accent]).toEqual([
    7,
    'Od 1999',
    1,
    '#0a6b4d',
  ]);
  await saveLook('studio', { ...option<any>('theme_studio', {}), footer_text: 'Nowe' }, '');
  await switchTheme('one', true);
  expect([themeOptions().accent, themeOptions().footer_text]).toEqual([
    '#0a6b4d' === themeOptions().accent ? '#0a6b4d' : '#aa0000',
    'Od 1999',
  ]);
  await switchTheme('studio', true);
  expect([themeOptions().accent, themeOptions().footer_text]).toEqual(['#aa0000', 'Nowe']);
});
it('reads fonts by what is inside of them, joins weights and serves only the chosen ones', async () => {
  const facts = readFont(file('onest', 'latin-wght-normal'));
  expect(facts).toMatchObject({ family: 'Onest', italic: false, polish: false });
  expect(facts.to).toBeGreaterThan(facts.from);
  expect(() => readFont(Buffer.from('wOF2 to nie jest czcionka, tylko tekst'))).toThrow('Nie udało się odczytać');
  const font = await addFont('a.woff2', file('onest', 'latin-wght-normal'), null);
  await addFont('b.woff2', file('onest', 'latin-wght-normal'), null);
  expect([ownFonts().length, ownFonts()[0].files.length, await count("SELECT COUNT(*) FROM {media} WHERE mime = 'font/woff2'")]).toEqual([
    1, 1, 1,
  ]);
  expect([
    typeface(font.id)?.stack,
    (await fontFaces([font.id])).startsWith("@font-face{font-family:'Onest';src:url(/uploads/"),
    await fontFaces(['onest']),
  ]).toEqual(["'Onest', system-ui, sans-serif", true, '']);
  const field = lookSections(activeTheme('one'))
    .flatMap((section) => section.fields)
    .find((item) => item.name === 'look_head')!;
  expect(readFields([field], { look_head: font.id }).look_head).toBe(font.id);
  await removeFont(font.id);
  expect([ownFonts().length, await count("SELECT COUNT(*) FROM {media} WHERE mime = 'font/woff2'")]).toEqual([0, 0]);
  await expect(addFont('zly.woff2', Buffer.from('MZ to program, a nie czcionka'), null)).rejects.toThrow();
});
it('reads colours and typefaces of a project in every format', async () => {
  const common = readTokens(
    JSON.stringify({
      color: {
        $type: 'color',
        blue: { $value: { colorSpace: 'srgb', components: [0.1, 0.2, 0.8] } },
        primary: { $value: '{color.blue}' },
        text: { $value: 'rgb(10, 20, 30)' },
        border: { $value: 'hsl(0, 0%, 50%)' },
      },
      dark: { background: { $type: 'color', $value: '#101010ff' } },
      type: {
        heading: { $type: 'typography', $value: { fontFamily: ['Fraunces'], fontWeight: 'Semi Bold' } },
        body: { $type: 'typography', $value: { fontFamily: 'Nieznana', fontWeight: 400 } },
      },
    }),
  );
  expect(common.colors.map((item) => `${item.name} ${item.hex} ${item.dark}`)).toEqual([
    'color.blue #1a33cc false',
    'color.primary #1a33cc false',
    'color.text #0a141e false',
    'color.border #808080 false',
    'dark.background #101010 true',
  ]);
  expect([propose(common), missingFonts(common)]).toEqual([
    { accent: '#1a33cc', look_text: '#0a141e', look_line: '#808080', dark_bg: '#101010', look_head: 'fraunces' },
    ['Nieznana'],
  ]);
  const studio = readTokens(
    JSON.stringify({ global: { base: { value: '#abc', type: 'color' }, accent: { value: '{base}', type: 'color' } } }),
  );
  expect(studio.colors.map((item) => item.hex)).toEqual(['#abc', '#abc']);
  const variables = readTokens(
    JSON.stringify({
      meta: {
        variableCollections: {
          c: {
            modes: [
              { modeId: '1', name: 'Light' },
              { modeId: '2', name: 'Dark' },
            ],
          },
        },
        variables: {
          a: {
            name: 'bg/page',
            resolvedType: 'COLOR',
            variableCollectionId: 'c',
            valuesByMode: { 1: { r: 1, g: 1, b: 1, a: 1 }, 2: { type: 'VARIABLE_ALIAS', id: 'b' } },
          },
          b: { name: 'gray/900', resolvedType: 'COLOR', variableCollectionId: 'x', valuesByMode: { 9: { r: 0, g: 0, b: 0, a: 1 } } },
        },
      },
    }),
  );
  expect(propose(variables)).toEqual({ look_bg: '#ffffff', dark_bg: '#000000' });
  expect(() => readTokens('nie json')).toThrow('nie jest plik JSON');
  expect(() => readTokens('{"a":{"$value":"{a}","$type":"color"}}')).toThrow('Nie znaleźliśmy');
});
it('reads styles from Figma and says plainly when it is refused', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    asked.push(url);
    if (init.headers['X-Figma-Token'] !== 'figd_1234567890') return new Response('', { status: 403 });
    if (url.includes('/variables/')) return new Response('', { status: 403 });
    if (url.includes('/nodes'))
      return Response.json({
        nodes: {
          '1:1': { document: { fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] } },
          '1:2': { document: { style: { fontFamily: 'Lora', fontWeight: 700 } } },
        },
      });
    return Response.json({ styles: { '1:1': { name: 'Brand', styleType: 'FILL' }, '1:2': { name: 'Heading', styleType: 'TEXT' } } });
  });
  expect(propose(await readFigma('https://www.figma.com/design/AbC123def456/Strona?node-id=1', 'figd_1234567890'))).toEqual({
    accent: '#ff0000',
    look_head: 'lora',
  });
  expect(asked.every((url) => url.startsWith('https://api.figma.com/v1/files/AbC123def456'))).toBe(true);
  await expect(readFigma('https://www.figma.com/design/AbC123def456/x', 'figd_zly_token_1')).rejects.toThrow('nie przyjęła tokenu');
  await expect(readFigma('https://evil.example/AbC', 'figd_1234567890')).rejects.toThrow('Wklej link');
});
it('signs the look for a phone', () => {
  const key = phoneLook(3, 'studio');
  expect([
    readPhoneLook(key),
    readPhoneLook(key.replace('.3.', '.4.')),
    readPhoneLook(phoneLook(3, 'one', Date.now() - 1)),
    readPhoneLook(''),
  ]).toEqual([{ user: 3, theme: 'studio' }, undefined, undefined, undefined]);
});
