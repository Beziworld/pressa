import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { encode } from 'uqr';
import { localFile } from '@/core/file-store';
import { own, t } from '@/core/i18n';
import type { Field } from '@/core/fields';
import { findMedia } from '@/core/media';
import { option } from '@/core/options';
import { fonts } from '@/core/pdf-font';
import { permalink, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { openText } from '@/core/when';
import { fieldHtml } from '@/core/show-field';
import { plain } from '@/core/util';

const [LEFT, WIDE, BOTTOM] = [42, 511, 790];
const [INK, PALE] = ['#14182a', '#5b6478'];
/** A picture as JPEG of a sensible size, because files of PDF take only that and PNG. */
async function photo(id: number): Promise<{ data: Buffer; width: number; height: number } | null> {
  const media = await findMedia(id);
  if (!media?.mime.startsWith('image/')) return null;
  try {
    const { data, info } = await sharp(await localFile(media))
      .rotate()
      .resize({ width: 1200, height: 900, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch (error) {
    // A card without one picture is still useful, so a broken file does not stop it.
    console.error('[estate]', (error as Error).message);
    return null;
  }
}
/** An offer on one or two pages to print or to send: pictures, facts, text, the agent and a code that opens the page. */
export async function offerCard(
  post: Post,
  {
    fields,
    values,
    photos,
    agent,
    state,
  }: { fields: Field[]; values: Record<string, any>; photos: number[]; agent: string[]; state: string },
): Promise<Buffer> {
  const [regular, bold] = await fonts();
  const site = own(option('site_title'));
  const doc = new PDFDocument({
    size: 'A4',
    margin: LEFT,
    font: regular as unknown as string,
    info: { Title: post.title, Author: site },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const end = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular).registerFont('bold', bold);
  let y = 40;
  const write = (
    text: string,
    { x = LEFT, width = WIDE, size = 10, font = 'regular', color = INK, height = undefined as number | undefined } = {},
  ): number => {
    doc.font(font).fontSize(size).fillColor(color);
    const tall = Math.min(doc.heightOfString(text || ' ', { width }), height ?? Infinity);
    doc.text(text || ' ', x, y, { width, ...(height ? { height, ellipsis: true } : {}) });
    return tall;
  };
  const room = (tall: number): void => {
    if (y + tall <= BOTTOM) return;
    doc.addPage();
    y = 44;
  };
  y += write(site, { color: PALE, font: 'bold' }) + 8;
  y += write(post.title, { size: 20, font: 'bold', height: 76 }) + 4;
  if (state) y += write(state, { size: 12, font: 'bold', color: '#a4131f' }) + 4;
  y += 6;
  const [first, ...more] = (await Promise.all(photos.slice(0, 4).map(photo))).filter((one) => one !== null);
  if (first) {
    const scale = Math.min(WIDE / first.width, 250 / first.height);
    doc.image(first.data, LEFT, y, { width: first.width * scale });
    y += first.height * scale + 8;
  }
  if (more.length) {
    const width = (WIDE - 16) / 3;
    const tall = Math.max(...more.map((one) => Math.min(110, (width / one.width) * one.height)));
    more.forEach((one, index) => doc.image(one.data, LEFT + index * (width + 8), y, { fit: [width, 110] }));
    y += tall + 8;
  }
  y += 6;
  const facts: [string, string][] = [];
  for (const field of fields) {
    const text = plain(await fieldHtml(field, values[field.name])).trim();
    if (text) facts.push([t(field.label), text]);
  }
  for (let index = 0; index < facts.length; index += 2) {
    room(30);
    const top = y;
    const talls = facts.slice(index, index + 2).map(([name, value], side) => {
      y = top;
      const x = LEFT + side * (WIDE / 2 + 4);
      y += write(name, { x, width: WIDE / 2 - 8, size: 8, color: PALE }) + 1;
      return y - top + write(value, { x, width: WIDE / 2 - 8, font: 'bold' });
    });
    y = top + Math.max(...talls) + 6;
  }
  y += 6;
  for (const text of plain(`${post.excerpt || ''}\n${openText(post.content)}`.replace(/<\/(p|h\d|li|div)>/g, '$&\u2029'))
    .split('\u2029')
    .map((one) => one.trim())
    .filter(Boolean)) {
    doc.font('regular').fontSize(10);
    room(Math.min(60, doc.heightOfString(text, { width: WIDE })));
    doc.fillColor(INK).text(text, LEFT, y, { width: WIDE });
    y = doc.y + 6;
  }
  room(110);
  y += 6;
  const top = y;
  const { data: cells, size } = encode(siteUrl(await permalink(post)), { border: 1, ecc: 'M' });
  const step = 90 / size;
  cells.forEach((row, up) =>
    row.forEach((on, across) => {
      if (on) doc.rect(LEFT + across * step, top + up * step, step + 0.05, step + 0.05);
    }),
  );
  doc.fill('#000000');
  y = top + 4;
  for (const [index, text] of agent.entries())
    y += write(text, { x: LEFT + 104, width: WIDE - 104, font: index ? 'regular' : 'bold', size: index ? 10 : 12 }) + 2;
  y += write(siteUrl(await permalink(post)), { x: LEFT + 104, width: WIDE - 104, size: 8, color: PALE });
  doc.end();
  return end;
}
