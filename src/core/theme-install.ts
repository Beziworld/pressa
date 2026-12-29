import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fits, makeKeys, newer } from '../box/package.ts';
import {
  openTheme,
  sealTheme,
  THEME_FILES,
  type LayoutPlace,
  type OpenTheme,
  type ThemeLayout,
  type ThemeManifest,
} from '../box/theme-package.ts';
import { badReason, badVersion } from './bad-versions.ts';
import { blockTypes, decode, renderBlocks } from './blocks.ts';
import { get, now, run, upsert } from './db.ts';
import { withDefaults } from './fields.ts';
import { localFile } from './file-store.ts';
import { ownFonts, readFont } from './fonts.ts';
import { mainLanguage, t } from './i18n.ts';
import { weakColors } from './look.ts';
import { OWN_CSS } from './own-css.ts';
import { findMedia, type Media } from './media.ts';
import { decrypt, encrypt, option, setOption } from './options.ts';
import { isSingle, parts } from './parts.ts';
import { fontKey, installedThemes, isPackagedTheme, rowOf, stampOf, themeOf, WAITING, type InstalledTheme } from './theme-store.ts';
import { activeTheme, isBuiltIn, optionFields, startTheme, themeOptions, wholeTheme } from './themes.ts';
import { VERSION } from './updates.ts';
import { sizeText } from './util.ts';

export interface ThemeProposal {
  manifest: ThemeManifest;
  key: string;
  /** The version that is here now. */ from: string;
  newKey: boolean;
  problem: string;
  /** What to know before the theme is turned on: contrast, weight and things it lacks. */ remarks: string[];
  /** Picture of the theme as a `data:` address. */ picture: string;
}
const gz = async (data: Buffer | undefined): Promise<number> => (data ? (await import('node:zlib')).gzipSync(data).length : 0);
/** Blocks a layout has to hold, because without them the page would lose what people came for. */
const NEEDED: Partial<Record<LayoutPlace, string>> = { single: 'entry-content', list: 'list-entries' };
const blocksIn = (html: string): { name: string; settings: Record<string, any> }[] =>
  [...html.matchAll(/data-block="([\w-]+)"(?:\s+data-attrs="([^"]*)")?/g)].map(([, name, text]) => {
    try {
      return { name, settings: JSON.parse(decode(text ?? '{}')) ?? {} };
    } catch {
      return { name, settings: {} };
    }
  });
/** Contrast, weight and gaps of a theme, found before anybody sees it on the site. */
export async function examineTheme({ manifest, files }: Pick<OpenTheme, 'manifest' | 'files'>): Promise<string[]> {
  const remarks: string[] = [];
  const theme = wholeTheme(themeOf(manifest.slug, { manifest, stamp: '' }));
  const fields = optionFields(theme);
  for (const { label, contrast } of weakColors(fields, withDefaults(fields, {})))
    remarks.push(
      t('Słaby kontrast koloru „{name}”: {ratio}. Czytelny tekst ma co najmniej 4,5.', { name: t(label), ratio: String(contrast) }),
    );
  const css = files.get('style.css')?.toString() ?? '';
  const weight = await gz(files.get('style.css'));
  if (weight > 60_000) remarks.push(t('Style ważą {size} po spakowaniu. Strony otworzą się wolniej.', { size: sizeText(weight) }));
  let fonts = 0;
  for (const font of manifest.fonts ?? [])
    for (const { file } of font.files) {
      const data = files.get(file)!;
      fonts += data.length;
      if (!readFont(data).polish) remarks.push(t('Krój {name} nie ma polskich liter.', { name: font.name }));
    }
  if (fonts > 400_000) remarks.push(t('Kroje pisma ważą razem {size}. Zostaw tylko potrzebne grubości.', { size: sizeText(fonts) }));
  for (const [name, data] of files)
    if (name.startsWith('images/') && data.length > 500_000)
      remarks.push(t('Obraz {name} waży {size}.', { name: name.slice(7), size: sizeText(data.length) }));
  if (/:focus(?:-visible)?[^{}]*\{[^}]*outline\s*:\s*(?:none|0)\b/i.test(css))
    remarks.push(t('Style ukrywają ramkę zaznaczenia, więc osoby używające klawiatury nie zobaczą, gdzie są.'));
  if (/@keyframes/i.test(css) && !/prefers-reduced-motion/i.test(css))
    remarks.push(t('Animacje nie słuchają ustawienia „ogranicz ruch” w systemie.'));
  if (![...files.keys()].some((name) => name.startsWith('screenshot.'))) remarks.push(t('Motyw nie ma zrzutu ekranu.'));
  if (!manifest.parent && !css.trim()) remarks.push(t('Motyw bez motywu nadrzędnego nie ma stylów, więc strona będzie nieułożona.'));
  const known = new Map(blockTypes().map((block) => [block.name, block]));
  const absent = new Set<string>();
  const hosts = new Set<string>();
  let library = false;
  for (const layout of manifest.layouts ?? []) {
    const used = blocksIn(layout.content);
    for (const { name, settings } of used) {
      const type = known.get(name);
      if (!type) absent.add(name);
      if (type?.fields.some((field) => ['image', 'file', 'gallery'].includes(field.type) && settings[field.name])) library = true;
    }
    if (/\/uploads\//.test(layout.content)) library = true;
    for (const [, host] of layout.content.matchAll(/https?:\/\/([\w.-]+)/g)) hosts.add(host);
    const needed = NEEDED[layout.place];
    if (needed && !used.some(({ name }) => name === needed))
      remarks.push(
        layout.place === 'single'
          ? t('Układ „{name}” nie pokazuje treści wpisu.', { name: layout.title })
          : t('Układ „{name}” nie pokazuje listy wpisów.', { name: layout.title }),
      );
  }
  if (absent.size) remarks.push(t('Układy używają bloków, których tu nie ma: {list}.', { list: [...absent].join(', ') }));
  if (library) remarks.push(t('Układy używają plików z biblioteki innej witryny. Te obrazy trzeba będzie wybrać od nowa.'));
  if (hosts.size) remarks.push(t('Układy mają odnośniki do innych witryn: {list}.', { list: [...hosts].slice(0, 5).join(', ') }));
  return remarks;
}
function problemOf({ manifest, key }: Pick<OpenTheme, 'manifest' | 'key'>): string {
  const now_ = installedThemes()[manifest.slug];
  const bad = badVersion(manifest.slug, manifest.version, key);
  if (bad) return t('Tej wersji nie wolno instalować. {reason}', { reason: badReason(bad) });
  if (isBuiltIn(manifest.slug)) return t('Motyw o tej nazwie jest częścią Pressy.');
  if (!fits(VERSION, manifest.pressa))
    return t('Ta wersja wymaga Pressy {range}, a tu jest {version}.', { range: manifest.pressa, version: VERSION });
  if (manifest.parent && !isBuiltIn(manifest.parent))
    return t('Ten motyw zmienia motyw {name}, którego tu nie ma.', { name: manifest.parent });
  if (now_ && !newer(manifest.version, now_.manifest.version) && manifest.version !== now_.manifest.version)
    return t('Tu jest już nowsza wersja: {version}.', { version: now_.manifest.version });
  return '';
}
/** Says what a file would install and how good it is, before anything is changed. */
export async function proposeTheme(data: Buffer): Promise<ThemeProposal> {
  const theme = openTheme(data);
  const { manifest, key, files } = theme;
  const now_ = installedThemes()[manifest.slug];
  const problem = problemOf(theme);
  const shot = [...files.keys()].find((name) => name.startsWith('screenshot.'));
  return {
    manifest,
    key,
    from: now_?.manifest.version ?? '',
    newKey: !!now_ && now_.key !== key,
    problem,
    remarks: problem ? [] : await examineTheme(theme),
    picture: shot ? `data:image/${shot.endsWith('.jpg') ? 'jpeg' : shot.split('.')[1]};base64,${files.get(shot)!.toString('base64')}` : '',
  };
}
const setThemes = (list: Record<string, InstalledTheme>): Promise<void> => setOption('packaged_themes', list);
async function keep(slug: string, data: Buffer, previous: { archive: string; version: string } | null): Promise<void> {
  const { manifest, key, files } = openTheme(data);
  await upsert('packages', ['slug'], {
    slug: rowOf(slug),
    version: manifest.version,
    archive: data.toString('base64'),
    previous: previous?.archive ?? null,
    installed_at: now(),
  });
  await setThemes({
    ...installedThemes(),
    [slug]: {
      manifest,
      key,
      at: now(),
      previous: previous?.version ?? '',
      stamp: stampOf(data),
      files: Object.fromEntries([...files].filter(([name]) => name !== 'manifest.json').map(([name, bytes]) => [name, bytes.length])),
    },
  });
}
const archiveOf = async (slug: string): Promise<{ archive: string; previous: string | null } | undefined> =>
  get<{ archive: string; previous: string | null }>('SELECT archive, previous FROM {packages} WHERE slug = ?', rowOf(slug));
/**
 * Installs a theme from its file without turning it on. A new version of the theme in use waits
 * next to the present one, so it can be seen before visitors get it; `atOnce` skips the waiting.
 */
export async function installTheme(
  data: Buffer,
  { agreedKey = '', atOnce = false }: { agreedKey?: string; atOnce?: boolean } = {},
): Promise<{ slug: string; waiting: boolean }> {
  const { manifest, key, problem, newKey, from } = await proposeTheme(data);
  if (problem) throw new Error(problem);
  if (newKey && agreedKey !== key) throw new Error('Tę wersję podpisał ktoś inny niż dotąd. Potwierdź nowego właściciela.');
  // Every layout has to draw once before anybody can turn the theme on.
  for (const layout of manifest.layouts ?? [])
    await renderBlocks(layout.content, null).catch((error) => {
      throw new Error(t('Układ „{name}” nie działa: {problem}', { name: layout.title, problem: (error as Error).message }), {
        cause: error,
      });
    });
  const { slug } = manifest;
  if (from && option('theme') === slug && !atOnce && stampOf(data) !== installedThemes()[slug].stamp) {
    await keep(`${slug}${WAITING}`, data, null);
    return { slug: `${slug}${WAITING}`, waiting: true };
  }
  const before = from && from !== manifest.version ? await archiveOf(slug) : undefined;
  await keep(slug, data, before ? { archive: before.archive, version: from } : null);
  if (option('theme') === slug) startTheme();
  return { slug, waiting: false };
}
/** Puts the waiting version in the place of the present one, which can still be brought back. */
export async function takeWaiting(slug: string): Promise<void> {
  const [next, old] = [await archiveOf(`${slug}${WAITING}`), await archiveOf(slug)];
  if (!next) throw new Error('Nie ma nowej wersji, która czeka.');
  const version = installedThemes()[slug]?.manifest.version ?? '';
  await keep(slug, Buffer.from(next.archive, 'base64'), old ? { archive: old.archive, version } : null);
  await dropWaiting(slug);
  if (option('theme') === slug) startTheme();
}
export async function dropWaiting(slug: string): Promise<void> {
  const { [`${slug}${WAITING}`]: _, ...rest } = installedThemes();
  await setThemes(rest);
  await run('DELETE FROM {packages} WHERE slug = ?', rowOf(`${slug}${WAITING}`));
}
/** Brings the previous version of a theme back. */
export async function goBackVersion(slug: string): Promise<string> {
  const row = await archiveOf(slug);
  if (!row?.previous) throw new Error('Nie ma poprzedniej wersji tego motywu.');
  const data = Buffer.from(row.previous, 'base64');
  const theme = openTheme(data);
  const bad = badVersion(slug, theme.manifest.version, theme.key);
  if (bad) throw new Error(t('Tej wersji nie wolno instalować. {reason}', { reason: badReason(bad) }));
  await keep(slug, data, null);
  if (option('theme') === slug) startTheme();
  return theme.manifest.version;
}
/** Takes a theme away. Its settings stay, in case it returns. */
export async function removeTheme(slug: string): Promise<void> {
  if (!isPackagedTheme(slug)) throw new Error('Nie ma takiego motywu.');
  if (option('theme') === slug) throw new Error('Tego motywu używa witryna. Najpierw włącz inny.');
  await dropWaiting(slug);
  const { [slug]: _, ...rest } = installedThemes();
  await setThemes(rest);
  await run('DELETE FROM {packages} WHERE slug = ?', rowOf(slug));
}

/** Key this site signs its own themes with. It stays the same, so another site knows the next version comes from here. */
async function ownKey(): Promise<string> {
  const known = decrypt(option('own_theme_key', ''));
  if (known) return known;
  const { privateKey } = makeKeys();
  await setOption('own_theme_key', encrypt(privateKey));
  return privateKey;
}
const FACES = ['look_head', 'look_sans', 'look_serif'];
const CARRIED = ['color', 'toggle', 'range', 'number', 'select'];
const PICTURES: Record<string, string> = {
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
};
const LETTERS: Record<string, string> = { 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'ttf', 'font/otf': 'otf' };
/**
 * The look of this site as a theme for another one: colours, typefaces, sizes and layouts made in
 * the editor. The logo, texts and addresses of this site stay here.
 */
export async function exportTheme(
  about: Pick<ThemeManifest, 'slug' | 'name' | 'version' | 'author' | 'description'>,
  picture?: Buffer,
): Promise<{ data: Buffer; lost: string[] }> {
  const active = activeTheme();
  const values = themeOptions();
  const lost: string[] = [];
  const files = new Map<string, Buffer>();
  let from: Partial<ThemeManifest> = { parent: active.slug };
  if (isPackagedTheme(active.slug)) {
    const row = await archiveOf(active.slug);
    const opened = openTheme(Buffer.from(row!.archive, 'base64'));
    const { parent, menus, areas, options, palette, defaults, fonts, layouts } = opened.manifest;
    from = { parent, menus, areas, options, palette, defaults, fonts, layouts };
    for (const [name, data] of opened.files) if (!/^(?:manifest\.json|screenshot\.|README)/.test(name)) files.set(name, data);
  }
  const defaults: Record<string, any> = { ...from.defaults };
  const fonts = [...(from.fonts ?? [])];
  for (const field of optionFields(active)) {
    if (!CARRIED.includes(field.type)) continue;
    const value = values[field.name] ?? null;
    if (value === (field.default ?? null)) continue;
    defaults[field.name] = value;
  }
  // Styles written by the owner become a part of the new theme, so its own field starts empty there.
  const own = String(values[OWN_CSS] ?? '').trim();
  if (own) files.set('style.css', Buffer.from(`${files.get('style.css')?.toString('utf8') ?? ''}\n${own}\n`));
  for (const name of FACES) {
    const key = String(values[name] ?? '');
    const packaged = fonts.find((font) => fontKey(active.slug, font.key) === key);
    if (packaged) defaults[name] = packaged.key;
    const own = ownFonts().find((font) => font.id === key);
    if (!own) continue;
    const short = `own-${ownFonts().indexOf(own) + 1}`;
    if (!fonts.some((font) => font.key === short)) {
      const list = [];
      for (const [at, file] of own.files.entries()) {
        const media = await findMedia(file.media);
        const ending = LETTERS[media?.mime ?? ''];
        if (!media || !ending) continue;
        const target = `fonts/${short}-${at + 1}.${ending}`;
        files.set(target, await readFile(await localFile(media)));
        list.push({ file: target, from: file.from, to: file.to, italic: file.italic });
      }
      if (!list.length) {
        delete defaults[name];
        lost.push(own.name);
        continue;
      }
      fonts.push({ key: short, name: own.name, kind: name === 'look_serif' ? 'serif' : 'sans', files: list });
    }
    defaults[name] = short;
  }
  const made: ThemeLayout[] = [];
  const pictures = new Map<string, string>();
  for (const { post, place, rules, except, settings } of await parts()) {
    if (post.language && post.language !== mainLanguage()) continue;
    if (!isSingle(place) || !['header', 'footer', 'list', 'single', 'card', 'lost'].includes(place)) continue;
    const where = rules.map((rule) => rule.where);
    if (except.length || where.some((one) => one === 'chosen' || one === 'term')) {
      lost.push(post.title);
      continue;
    }
    let content = post.content;
    for (const [, name] of content.matchAll(/\/uploads\/([^"\s,?&]+)/g)) {
      if (pictures.has(name)) continue;
      const media = await get<Media>('SELECT * FROM {media} WHERE file = ?', decodeURI(name));
      const ending = PICTURES[media?.mime ?? ''];
      const source = media && ending ? await localFile(media) : '';
      if (!source || !existsSync(source)) {
        lost.push(name);
        continue;
      }
      const target = `images/picture-${pictures.size + 1}.${ending}`;
      files.set(target, await readFile(source));
      pictures.set(name, target);
    }
    content = content.replace(/\/uploads\/([^"\s,?&]+)(?:\?[^"\s,&]*)?/g, (whole, name: string) =>
      pictures.has(name) ? `${THEME_FILES}${pictures.get(name)}` : whole,
    );
    made.push({
      place: place as LayoutPlace,
      title: post.title,
      content,
      ...(where.length ? { where: where as ThemeLayout['where'] } : {}),
      ...(settings.part_sticky ? { sticky: true } : {}),
      ...(settings.part_over ? { over: true } : {}),
    });
  }
  // A part of the owner for all pages stands before the one of the theme, so that one is not needed.
  const whole = new Set(made.filter((item) => !item.where).map((item) => item.place));
  const layouts = [...(from.layouts ?? []).filter((item) => !whole.has(item.place)), ...made];
  if (picture) {
    const { default: sharp } = await import('sharp');
    files.set(
      'screenshot.webp',
      await sharp(picture).rotate().resize(1200, 900, { fit: 'cover', position: 'top' }).webp({ quality: 80 }).toBuffer(),
    );
  }
  const manifest: ThemeManifest = {
    format: 1,
    ...about,
    pressa: `>=${VERSION.split('-')[0]} <${Number(VERSION.split('.')[0]) + 1}`,
    ...from,
    defaults,
    ...(fonts.length ? { fonts } : {}),
    ...(layouts.length ? { layouts } : {}),
  };
  return { data: sealTheme(manifest, files, await ownKey()), lost: [...new Set(lost)] };
}
