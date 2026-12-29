import { brotliDecompressSync, inflateSync } from 'node:zlib';
import { escapeCss } from './look-text.ts';
import { deleteMedia, findMedia, mediaUrl, storeFile } from './media.ts';
import { option, setOption } from './options.ts';
import { packagedFaces } from './theme-store.ts';

/** A typeface of the site: one that comes with Pressa, one of the system, or one the owner has uploaded. */
export interface Typeface {
  key: string;
  name: string;
  stack: string;
  kind: 'sans' | 'serif' | 'system' | 'own' | 'theme';
  sheet?: string;
}
export interface OwnFont {
  id: string;
  name: string;
  polish: boolean;
  files: { media: number; from: number; to: number; italic: boolean }[];
}

const bundled = !!import.meta.env;
const sheets: Record<string, string> = bundled
  ? import.meta.glob<string>('/node_modules/@fontsource-variable/*/index.css', { eager: true, query: '?url', import: 'default' })
  : {};
const WITH: [string, string, 'sans' | 'serif'][] = [
  ['schibsted-grotesk', 'Schibsted Grotesk', 'sans'],
  ['onest', 'Onest', 'sans'],
  ['figtree', 'Figtree', 'sans'],
  ['manrope', 'Manrope', 'sans'],
  ['nunito', 'Nunito', 'sans'],
  ['archivo', 'Archivo', 'sans'],
  ['bricolage-grotesque', 'Bricolage Grotesque', 'sans'],
  ['atkinson-hyperlegible-next', 'Atkinson Hyperlegible Next', 'sans'],
  ['literata', 'Literata', 'serif'],
  ['newsreader', 'Newsreader', 'serif'],
  ['source-serif-4', 'Source Serif 4', 'serif'],
  ['fraunces', 'Fraunces', 'serif'],
  ['playfair-display', 'Playfair Display', 'serif'],
  ['lora', 'Lora', 'serif'],
];
export const ownFonts = (): OwnFont[] => option<OwnFont[]>('fonts', []);
export const typefaces = (): Typeface[] => [
  ...WITH.map(([key, name, kind]): Typeface => ({
    key,
    name,
    kind,
    stack: `'${name} Variable', ${kind === 'sans' ? 'system-ui, sans-serif' : 'Georgia, serif'}`,
    sheet: sheets[`/node_modules/@fontsource-variable/${key}/index.css`],
  })),
  { key: 'system', name: 'System', kind: 'system', stack: "system-ui, -apple-system, 'Segoe UI', sans-serif" },
  ...packagedFaces().map((font): Typeface => ({
    key: font.key,
    name: font.name,
    kind: 'theme',
    stack: `'${escapeCss(font.name)}', ${font.kind === 'sans' ? 'system-ui, sans-serif' : 'Georgia, serif'}`,
  })),
  ...ownFonts().map((font): Typeface => ({
    key: font.id,
    name: font.name,
    kind: 'own',
    stack: `'${escapeCss(font.name)}', system-ui, sans-serif`,
  })),
];
export const typeface = (key: string): Typeface | undefined => typefaces().find((item) => item.key === key);

/** Rules that load uploaded files, only for the typefaces in use. */
export async function fontFaces(keys: string[]): Promise<string> {
  const rule = (name: string, url: string, format: string, { from, to, italic }: { from: number; to: number; italic: boolean }): string =>
    `@font-face{font-family:'${escapeCss(name)}';src:url(${url}) format('${format}');font-weight:${from === to ? from : `${from} ${to}`};font-style:${italic ? 'italic' : 'normal'};font-display:swap}`;
  const packaged = packagedFaces()
    .filter((font) => keys.includes(font.key))
    .flatMap((font) => font.files.map((file) => rule(font.name, file.url, ENDINGS[file.url.split('.').pop()!] ?? 'woff2', file)));
  const rules = await Promise.all(
    ownFonts()
      .filter((font) => keys.includes(font.id))
      .flatMap((font) =>
        font.files.map(async (file) => {
          const media = await findMedia(file.media);
          return media ? rule(font.name, mediaUrl(media), FORMATS[media.mime] ?? 'woff2', file) : '';
        }),
      ),
  );
  return [...packaged, ...rules].join('');
}
const ENDINGS: Record<string, string> = { woff2: 'woff2', woff: 'woff', ttf: 'truetype', otf: 'opentype' };
const FORMATS: Record<string, string> = { 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'truetype', 'font/otf': 'opentype' };

export interface FontFacts {
  family: string;
  from: number;
  to: number;
  italic: boolean;
  polish: boolean;
}
/** Names of tables that WOFF2 writes as numbers. */
const KNOWN =
  'cmap,head,hhea,hmtx,maxp,name,OS/2,post,cvt ,fpgm,glyf,loca,prep,CFF ,VORG,EBDT,EBLC,gasp,hdmx,kern,LTSH,PCLT,VDMX,vhea,vmtx,BASE,GDEF,GPOS,GSUB,EBSC,JSTF,MATH,CBDT,CBLC,COLR,CPAL,SVG ,sbix,acnt,avar,bdat,bloc,bsln,cvar,fdsc,feat,fmtx,fvar,gvar,hsty,just,lcar,mort,morx,opbd,prop,trak,Zapf,Silf,Glat,Gloc,Feat,Sill'.split(
    ',',
  );
/** Tables of a font of any of the four kinds. */
function tablesOf(bytes: Buffer): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  const mark = bytes.toString('latin1', 0, 4);
  const count = bytes.readUInt16BE(mark.startsWith('wOF') ? 12 : 4);
  if (mark === 'wOFF') {
    for (let index = 0; index < count; index++) {
      const at = 44 + index * 20;
      const [start, packed, size] = [4, 8, 12].map((step) => bytes.readUInt32BE(at + step));
      const part = bytes.subarray(start, start + packed);
      found.set(bytes.toString('latin1', at, at + 4), packed < size ? inflateSync(part, { maxOutputLength: 40e6 }) : part);
    }
    return found;
  }
  if (mark !== 'wOF2') {
    for (let index = 0; index < count; index++) {
      const at = 12 + index * 16;
      const start = bytes.readUInt32BE(at + 8);
      found.set(bytes.toString('latin1', at, at + 4), bytes.subarray(start, start + bytes.readUInt32BE(at + 12)));
    }
    return found;
  }
  let at = 48;
  const number = (): number => {
    let value = 0;
    for (let step = 0; step < 5; step++) {
      const byte = bytes[at++];
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
    throw new Error('font');
  };
  const list: [string, number][] = [];
  for (let index = 0; index < count; index++) {
    const flags = bytes[at++];
    const name = (flags & 63) === 63 ? bytes.toString('latin1', at, (at += 4)) : KNOWN[flags & 63];
    const kind = flags >> 6;
    const size = number();
    list.push([name, (name === 'glyf' || name === 'loca' ? kind !== 3 : kind !== 0) ? number() : size]);
  }
  const data = brotliDecompressSync(bytes.subarray(at, at + bytes.readUInt32BE(20)), { maxOutputLength: 80e6 });
  let start = 0;
  for (const [name, size] of list) {
    found.set(name, data.subarray(start, start + size));
    start += size;
  }
  return found;
}
/** Whether a font can draw a letter, read from its map of characters. */
function hasLetter(cmap: Buffer, code: number): boolean {
  for (let index = 0; index < cmap.readUInt16BE(2); index++) {
    const start = cmap.readUInt32BE(4 + index * 8 + 4);
    const format = cmap.readUInt16BE(start);
    if (format === 12)
      for (let group = 0; group < cmap.readUInt32BE(start + 12); group++) {
        const at = start + 16 + group * 12;
        if (code >= cmap.readUInt32BE(at) && code <= cmap.readUInt32BE(at + 4)) return true;
      }
    if (format !== 4) continue;
    const parts = cmap.readUInt16BE(start + 6) / 2;
    for (let part = 0; part < parts; part++) {
      const end = cmap.readUInt16BE(start + 14 + part * 2);
      if (code > end) continue;
      const from = cmap.readUInt16BE(start + 16 + (parts + part) * 2);
      if (code < from) break;
      const place = start + 16 + (parts * 3 + part) * 2;
      const offset = cmap.readUInt16BE(place);
      if (
        (offset
          ? cmap.readUInt16BE(place + offset + (code - from) * 2)
          : (code + cmap.readUInt16BE(start + 16 + (parts * 2 + part) * 2)) & 0xffff) !== 0
      )
        return true;
      break;
    }
  }
  return false;
}
/** What a font says about itself: its family, weights, slant and whether it knows Polish letters. */
export function readFont(bytes: Buffer): FontFacts {
  try {
    const tables = tablesOf(bytes);
    const names = tables.get('name')!;
    const read = (wanted: number): string => {
      const strings = names.readUInt16BE(4);
      for (let index = 0; index < names.readUInt16BE(2); index++) {
        const at = 6 + index * 12;
        if (names.readUInt16BE(at + 6) !== wanted) continue;
        const text = names.subarray(
          strings + names.readUInt16BE(at + 10),
          strings + names.readUInt16BE(at + 10) + names.readUInt16BE(at + 8),
        );
        const wide = names.readUInt16BE(at) !== 1;
        const plain = wide ? Buffer.from(text).swap16().toString('utf16le') : text.toString('latin1');
        if (plain.trim()) return plain.trim();
      }
      return '';
    };
    const os = tables.get('OS/2');
    let [from, to] = [os ? os.readUInt16BE(4) : 400, os ? os.readUInt16BE(4) : 400];
    const axes = tables.get('fvar');
    if (axes)
      for (let index = 0; index < axes.readUInt16BE(8); index++) {
        const at = axes.readUInt16BE(4) + index * axes.readUInt16BE(10);
        if (axes.toString('latin1', at, at + 4) === 'wght')
          [from, to] = [axes.readInt32BE(at + 4) / 65536, axes.readInt32BE(at + 12) / 65536];
      }
    const family = (read(16) || read(1))
      .replace(/[^\p{L}\p{N} ._-]/gu, '')
      .slice(0, 60)
      .trim();
    if (!family) throw new Error('name');
    const cmap = tables.get('cmap')!;
    return {
      family,
      from: Math.round(from),
      to: Math.round(to),
      italic: !!os && !!(os.readUInt16BE(62) & 1),
      polish: [...'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ'].every((letter) => hasLetter(cmap, letter.codePointAt(0)!)),
    };
  } catch {
    throw new Error('Nie udało się odczytać tej czcionki. Wgraj plik WOFF2, WOFF, TTF albo OTF.');
  }
}
/** Puts a file into the library and joins it with the other weights of its family. */
export async function addFont(name: string, bytes: Buffer, user: number | null): Promise<OwnFont> {
  const facts = readFont(bytes);
  const media = await storeFile(name, bytes, user, { title: `${facts.family} ${facts.from}${facts.italic ? ' Italic' : ''}` });
  const fonts = structuredClone(ownFonts());
  let font = fonts.find((item) => item.name === facts.family);
  if (!font)
    fonts.push(
      (font = {
        id: `own-${facts.family
          .toLowerCase()
          .normalize('NFD')
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 40)}-${media.id}`,
        name: facts.family,
        polish: true,
        files: [],
      }),
    );
  const old = font.files.filter((file) => file.from === facts.from && file.to === facts.to && file.italic === facts.italic);
  font.files = [
    ...font.files.filter((file) => !old.includes(file)),
    { media: media.id, from: facts.from, to: facts.to, italic: facts.italic },
  ].sort((a, b) => a.from - b.from || Number(a.italic) - Number(b.italic));
  font.polish &&= facts.polish;
  await setOption('fonts', fonts);
  for (const file of old) if (file.media !== media.id) await deleteMedia(file.media);
  return font;
}
export async function removeFont(id: string): Promise<void> {
  const font = ownFonts().find((item) => item.id === id);
  if (!font) return;
  await setOption(
    'fonts',
    ownFonts().filter((item) => item.id !== id),
  );
  for (const file of font.files) await deleteMedia(file.media);
}
