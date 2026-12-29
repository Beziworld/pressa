import PDFDocument from 'pdfkit';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { authorsOf } from '@/core/authors';
import { localFile } from '@/core/file-store';
import { mainLanguage, own, t } from '@/core/i18n';
import { findMedia } from '@/core/media';
import { option } from '@/core/options';
import { formatDate, meta, permalink, type Post } from '@/core/posts';
import { siteUrl } from '@/core/render';
import { plain } from '@/core/util';
import { openText } from '@/core/when';
import { fonts } from '@/core/pdf-font';

interface Piece {
  kind: 'p' | 'h' | 'li' | 'quote';
  text: string;
}
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
/** Paragraphs, headings, lists and quotations of a text, in order and without anything else. */
export function piecesOf(html: string): Piece[] {
  const clean = html.replace(/<(script|style|form|figure|iframe|table|template)\b[\s\S]*?<\/\1>/gi, '');
  return [...clean.matchAll(/<(h[1-6]|p|li|blockquote)\b[^>]*>([\s\S]*?)(?=<\/\1>)/gi)].flatMap(([, tag, body]): Piece[] => {
    // A quotation may hold paragraphs of its own.
    if (/^blockquote$/i.test(tag) && /<p\b/i.test(body)) return piecesOf(body).map((piece) => ({ ...piece, kind: 'quote' }));
    const text = plain(body.replace(/<br\s*\/?>/gi, ' '))
      .replace(/&(#?\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole)
      .replace(/\s+/g, ' ')
      .trim();
    return text ? [{ kind: /^h/i.test(tag) ? 'h' : /^li$/i.test(tag) ? 'li' : /^b/i.test(tag) ? 'quote' : 'p', text }] : [];
  });
}
/** An issue for printing: a cover with contents, and texts set in columns on A4. */
export async function issuePdf(
  posts: Post[],
  { title, about, columns }: { title: string; about: string; columns: number },
): Promise<Buffer> {
  const [regular, bold] = await fonts();
  const doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    bufferPages: true,
    font: regular as unknown as string,
    info: { Title: title, Author: own(option('site_title')) },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const end = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular).registerFont('bold', bold);
  const [left, wide, floor] = [48, doc.page.width - 96, doc.page.height - 66];
  const say = (text: string, values?: Record<string, string | number>): string => t(text, values, mainLanguage());
  doc.font('bold').fontSize(40).fillColor('#12182a').text(title, left, 90, { width: wide });
  if (about)
    doc
      .font('regular')
      .fontSize(14)
      .fillColor('#4c566c')
      .text(about, left, doc.y + 10, { width: wide });
  doc.y += 40;
  const contents: { y: number; page: number }[] = [];
  const rows: number[] = [];
  for (const post of posts) {
    const top = doc.y;
    if (top > floor - 30) break;
    doc
      .font('bold')
      .fontSize(12)
      .fillColor('#12182a')
      .text(post.title, left, top, { width: wide - 60 });
    rows.push(top);
    doc.y += 7;
  }
  const gap = 18;
  const count = Math.min(3, Math.max(1, columns));
  const width = (wide - gap * (count - 1)) / count;
  for (const post of posts) {
    doc.addPage();
    contents.push({ y: 0, page: doc.bufferedPageRange().count });
    const fields = await meta(post.id);
    if (fields.nr_kicker) doc.font('bold').fontSize(10).fillColor('#1f46d6').text(String(fields.nr_kicker), left, 48, { width: wide });
    doc
      .font('bold')
      .fontSize(26)
      .fillColor('#12182a')
      .text(post.title, left, fields.nr_kicker ? doc.y + 4 : 48, { width: wide });
    if (post.excerpt)
      doc
        .font('bold')
        .fontSize(12)
        .fillColor('#2b3448')
        .text(post.excerpt, left, doc.y + 8, { width: wide });
    const authors = (await authorsOf(post)).map((author) => author.name).join(', ');
    doc
      .font('regular')
      .fontSize(9)
      .fillColor('#5b6472')
      .text(
        [authors, formatDate(post.published_at ?? post.created_at, { dateStyle: 'long' })].filter(Boolean).join('   '),
        left,
        doc.y + 8,
        { width: wide },
      );
    doc.y += 12;
    const media = await findMedia(post.featured_id);
    if (media && /^image\//.test(media.mime) && media.mime !== 'image/svg+xml')
      try {
        // Print needs more detail than a screen, and a file of a whole issue still has to be sent by mail.
        const tall = Math.min(230, (wide * (media.height || 2)) / (media.width || 3));
        const data = await sharp(await readFile(await localFile(media)))
          .rotate()
          .resize({ width: 1600, height: Math.round((1600 * tall) / wide), fit: 'cover', position: 'attention' })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 84 })
          .toBuffer();
        doc.image(data, left, doc.y, { width: wide, height: tall });
        doc.y += tall + 4;
        const credit = [media.caption, media.credit && `${say('Fot.')} ${media.credit}`].filter(Boolean).join('. ');
        if (credit) doc.font('regular').fontSize(8).fillColor('#5b6472').text(credit, left, doc.y, { width: wide });
        doc.y += 12;
      } catch {
        /* a text without its picture is still worth printing */
      }
    let [column, top] = [0, doc.y];
    let y = top;
    const next = (): void => {
      column++;
      if (column >= count) {
        doc.addPage();
        column = 0;
        top = 48;
      }
      y = top;
    };
    for (const piece of piecesOf(openText(post.content))) {
      doc
        .font(piece.kind === 'h' ? 'bold' : 'regular')
        .fontSize(piece.kind === 'h' ? 12 : 10)
        .fillColor(piece.kind === 'quote' ? '#2b3448' : '#12182a');
      const shift = piece.kind === 'quote' || piece.kind === 'li' ? 12 : 0;
      const options = { width: width - shift, lineGap: 2.5 };
      let rest = piece.kind === 'li' ? `•  ${piece.text}` : piece.text;
      const line = doc.heightOfString('Ág', options);
      if (piece.kind === 'h') {
        y += y > top ? 6 : 0;
        if (y + line * 4 > floor) next();
      }
      while (rest) {
        const room = Math.floor((floor - y) / line);
        if (room < 1) {
          next();
          continue;
        }
        let now = rest;
        if (doc.heightOfString(rest, options) > floor - y + 0.5) {
          // The longest beginning that fits, cut between words.
          const words = rest.split(' ');
          let [low, high] = [1, words.length];
          while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (doc.heightOfString(words.slice(0, middle).join(' '), options) <= floor - y + 0.5) low = middle;
            else high = middle - 1;
          }
          now = words.slice(0, low).join(' ');
        }
        doc.text(now, left + column * (width + gap) + shift, y, options);
        y += doc.heightOfString(now, options);
        rest = rest.slice(now.length).trim();
        if (rest) next();
      }
      y += piece.kind === 'li' ? 3 : 7;
    }
    doc.y = y;
    if (y + 20 > floor) next();
    doc
      .font('regular')
      .fontSize(8)
      .fillColor('#5b6472')
      .text(siteUrl(await permalink(post)), left + column * (width + gap), y + 6, { width });
  }
  const { count: pages } = doc.bufferedPageRange();
  for (let page = 1; page < pages; page++) {
    doc.switchToPage(page);
    doc.page.margins.bottom = 0;
    doc
      .font('regular')
      .fontSize(9)
      .fillColor('#5b6472')
      .text(`${title}   ${page + 1}`, left, doc.page.height - 40, { width: wide, align: page % 2 ? 'right' : 'left', lineBreak: false });
  }
  doc.switchToPage(0);
  rows.forEach((y, index) => {
    doc
      .font('regular')
      .fontSize(12)
      .fillColor('#5b6472')
      .text(String(contents[index].page), left + wide - 40, y, { width: 40, align: 'right' });
  });
  doc.end();
  return end;
}
