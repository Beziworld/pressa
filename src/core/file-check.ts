import { connect } from 'node:net';
import sanitizeHtml from 'sanitize-html';
import { t } from './i18n.ts';

/** First bytes of formats that have them. A name can say anything, the content cannot. */
const at = (bytes: Buffer, text: string, start = 0): boolean => bytes.subarray(start, start + text.length).toString('latin1') === text;
const MARKS: Record<string, (bytes: Buffer) => boolean> = {
  'image/jpeg': (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8,
  'image/png': (bytes) => at(bytes, '\x89PNG'),
  'image/gif': (bytes) => at(bytes, 'GIF8'),
  'image/webp': (bytes) => at(bytes, 'RIFF') && at(bytes, 'WEBP', 8),
  'image/avif': (bytes) => at(bytes, 'ftyp', 4),
  // Readers accept a PDF that begins a little later.
  'application/pdf': (bytes) => bytes.subarray(0, 1024).includes('%PDF-'),
  'application/zip': (bytes) => at(bytes, 'PK'),
  'font/woff2': (bytes) => at(bytes, 'wOF2'),
  'font/woff': (bytes) => at(bytes, 'wOFF'),
  'font/ttf': (bytes) => bytes.readUInt32BE(0) === 0x00010000 || at(bytes, 'true'),
  'font/otf': (bytes) => at(bytes, 'OTTO') || bytes.readUInt32BE(0) === 0x00010000,
  'video/mp4': (bytes) => at(bytes, 'ftyp', 4),
  'audio/mp4': (bytes) => at(bytes, 'ftyp', 4),
  'video/webm': (bytes) => bytes.readUInt32BE(0) === 0x1a45dfa3,
  'audio/mpeg': (bytes) => at(bytes, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0),
  'audio/ogg': (bytes) => at(bytes, 'OggS'),
  'audio/wav': (bytes) => at(bytes, 'RIFF') && at(bytes, 'WAVE', 8),
};
for (const name of ['vnd.oasis.opendocument.text', 'vnd.oasis.opendocument.spreadsheet', 'vnd.oasis.opendocument.presentation', 'epub+zip'])
  MARKS[`application/${name}`] = MARKS['application/zip'];
MARKS['application/rtf'] = (bytes) => at(bytes, '{\\rtf');
for (const name of ['wordprocessingml.document', 'spreadsheetml.sheet', 'presentationml.presentation'])
  MARKS[`application/vnd.openxmlformats-officedocument.${name}`] = MARKS['application/zip'];
for (const name of ['msword', 'vnd.ms-excel', 'vnd.ms-powerpoint'])
  MARKS[`application/${name}`] = (bytes) => bytes.readUInt32BE(0) === 0xd0cf11e0 || at(bytes, '{\\rtf') || at(bytes, 'PK');
/** Programs and scripts, whatever the name says. */
const isProgram = (bytes: Buffer): boolean =>
  at(bytes, 'MZ') ||
  at(bytes, '\x7fELF') ||
  at(bytes, '#!') ||
  at(bytes, '<?php') ||
  [0xfeedface, 0xfeedfacf, 0xcffaedfe, 0xcafebabe].includes(bytes.length > 3 ? bytes.readUInt32BE(0) : 0);
export function checkContent(bytes: Buffer, mime: string): void {
  if (bytes.length < 4 && MARKS[mime]) throw new Error('Plik jest pusty albo uszkodzony.');
  if (isProgram(bytes)) throw new Error('W tym pliku jest program, a nie to, co mówi jego nazwa.');
  // A photo saved under the name of another format is still a photo, and browsers show it.
  if (/^image\/(?!svg)/.test(mime) && ['jpeg', 'png', 'gif', 'webp', 'avif'].some((kind) => MARKS[`image/${kind}`](bytes))) return;
  if (MARKS[mime] && !MARKS[mime](bytes)) throw new Error('Zawartość pliku nie zgadza się z jego rozszerzeniem.');
}

/**
 * Asks ClamAV on the address from the CLAMAV variable, such as 127.0.0.1:3310. When it is set and
 * does not answer, the file is refused, because somebody counts on every file being checked.
 */
export async function scanFile(bytes: Buffer): Promise<void> {
  const [host, port = '3310'] = (process.env.CLAMAV ?? '').split(':');
  if (!host) return;
  const answer = await new Promise<string>((resolve, reject) => {
    const socket = connect({ host, port: Number(port) });
    let text = '';
    socket.setTimeout(60_000, () => socket.destroy(new Error('timeout')));
    socket
      .on('error', reject)
      .on('data', (data) => {
        text += data;
      })
      .on('close', () => resolve(text));
    socket.write('zINSTREAM\0');
    for (let start = 0; start < bytes.length; start += 65_536) {
      const part = bytes.subarray(start, start + 65_536);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(part.length);
      socket.write(size);
      socket.write(part);
    }
    socket.write(Buffer.alloc(4));
  }).catch(() => '');
  const virus = /stream: (.+) FOUND/.exec(answer)?.[1];
  if (virus) throw new Error(t('Skaner znalazł w pliku szkodliwy kod: {name}.', { name: virus }));
  if (!/stream: OK/.test(answer)) throw new Error('Skaner plików nie odpowiada, więc nie przyjęliśmy pliku. Spróbuj ponownie później.');
}

const SHAPES = [
  'svg',
  'g',
  'defs',
  'symbol',
  'title',
  'desc',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'pattern',
  'marker',
  'use',
  'filter',
  'feGaussianBlur',
  'feOffset',
  'feBlend',
  'feColorMatrix',
  'feComposite',
  'feFlood',
  'feMerge',
  'feMergeNode',
  'feDropShadow',
];
const LOOKS = [
  'xmlns',
  'xmlns:xlink',
  'viewBox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'd',
  'points',
  'transform',
  'id',
  'class',
  'offset',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'mask',
  'filter',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',
  'opacity',
  'stop-color',
  'stop-opacity',
  'color',
  'display',
  'visibility',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'letter-spacing',
  'text-anchor',
  'dominant-baseline',
  'dx',
  'dy',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'filterUnits',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'orient',
  'marker-start',
  'marker-mid',
  'marker-end',
  'preserveAspectRatio',
  'stdDeviation',
  'in',
  'in2',
  'result',
  'mode',
  'type',
  'values',
  'operator',
  'k1',
  'k2',
  'k3',
  'k4',
  'flood-color',
  'flood-opacity',
  'href',
  'xlink:href',
  'role',
  'aria-label',
  'aria-hidden',
  'style',
];
/** A drawing without scripts, events, styles of a whole page and anything from another address. */
export function cleanSvg(bytes: Buffer): Buffer {
  const source = bytes
    .toString('utf8')
    .replace(/^\ufeff/, '')
    .replace(/<\?xml[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/gi, '');
  // Programs for drawing keep the looks in a style sheet; its plain rules move to the elements, because the sheet itself is dropped.
  const rules = new Map(
    [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
      .flatMap((sheet) => [...sheet[1].replace(/<!\[CDATA\[|\]\]>|\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)])
      .flatMap(([, names, body]) =>
        names
          .split(',')
          .map((name) => name.trim())
          .filter((name) => /^\.[\w-]+$/.test(name))
          .map((name) => [name.slice(1), body.trim()] as const),
      ),
  );
  const local = (value: string): boolean => !/url\(\s*['"]?\s*(?!#)/i.test(value) && !/expression|javascript:|@import|\\/i.test(value);
  const clean = sanitizeHtml(source, {
    allowedTags: SHAPES,
    allowedAttributes: { '*': LOOKS },
    allowedSchemes: [],
    allowProtocolRelative: false,
    parseStyleAttributes: false,
    disallowedTagsMode: 'discard',
    nonTextTags: [
      'script',
      'style',
      'foreignObject',
      'textarea',
      'option',
      'noscript',
      'metadata',
      'image',
      'a',
      'iframe',
      'animate',
      'set',
    ],
    parser: { xmlMode: true, lowerCaseTags: false, lowerCaseAttributeNames: false },
    transformTags: {
      '*': (tagName, attribs) => {
        const style = [
          ...String(attribs.class ?? '')
            .split(/\s+/)
            .map((name) => rules.get(name) ?? ''),
          attribs.style ?? '',
        ]
          .filter(Boolean)
          .join(';');
        const kept = Object.fromEntries(
          Object.entries({ ...attribs, ...(style ? { style } : {}) }).filter(([name, value]) =>
            /href$/i.test(name) ? value.startsWith('#') : local(value),
          ),
        );
        return { tagName, attribs: kept };
      },
    },
  }).trim();
  if (!/^<svg[\s>]/.test(clean)) throw new Error('To nie jest poprawny plik SVG.');
  return Buffer.from(clean.includes('xmlns=') ? clean : clean.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'));
}
