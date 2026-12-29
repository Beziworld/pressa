import { parseDocument } from 'htmlparser2';
import PDFDocument from 'pdfkit';
import { t } from './i18n.ts';
import type { Picture } from './docx-out.ts';
import { fonts } from './pdf-font.ts';

/** A text of the editor on A4 pages, for people who want paper or a file that nobody changes. */
type Node = ReturnType<typeof parseDocument>['children'][number];
interface Tag {
  type: string;
  name: string;
  attribs: Record<string, string>;
  children: Node[];
}
interface Looks {
  bold?: boolean;
  oblique?: boolean;
  underline?: boolean;
  strike?: boolean;
  link?: string;
}
interface Piece extends Looks {
  text: string;
}
const isTag = (node: Node): node is Node & Tag => 'attribs' in node;
const [LEFT, TOP, FLOOR] = [64, 64, 770];
const [INK, PALE, LINE] = ['#14182a', '#5b6478', '#c9ced8'];
const LOOKS: Record<string, Looks> = {
  strong: { bold: true },
  b: { bold: true },
  em: { oblique: true },
  i: { oblique: true },
  u: { underline: true },
  s: { strike: true },
  del: { strike: true },
};

export async function documentPdf({
  title,
  html,
  author,
  picture,
}: {
  title: string;
  html: string;
  author: string;
  picture: (src: string) => Promise<Picture | null>;
}): Promise<Buffer> {
  const [regular, bold] = await fonts();
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: TOP, left: LEFT, right: LEFT, bottom: 60 },
    bufferPages: true,
    font: regular as unknown as string,
    info: { Title: title, Author: author },
  });
  const parts: Buffer[] = [];
  doc.on('data', (part: Buffer) => parts.push(part));
  const end = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(parts)));
    doc.on('error', reject);
  });
  doc.registerFont('regular', regular).registerFont('bold', bold);
  const wide = doc.page.width - 2 * LEFT;
  const notes: string[] = [];
  const room = (height: number): void => {
    if (doc.y + height > FLOOR) {
      doc.addPage();
      doc.y = TOP;
    }
  };
  function piecesOf(nodes: Node[], looks: Looks = {}): Piece[] {
    return nodes.flatMap((node): Piece[] => {
      if (node.type === 'text') {
        const text = (node as { data: string }).data.replace(/\s+/g, ' ');
        return text ? [{ text, ...looks }] : [];
      }
      if (!isTag(node) || node.name === 'img') return [];
      if (node.name === 'br') return [{ text: '\n', ...looks }];
      if (node.name === 'sup' && (node.attribs.class ?? '').includes('note')) {
        notes.push(node.attribs.title ?? '');
        return [{ text: `[${notes.length}]`, ...looks }];
      }
      const link =
        node.name === 'a' && /^(https?:|mailto:|tel:)/i.test(node.attribs.href ?? '') ? { link: node.attribs.href, underline: true } : {};
      return piecesOf(node.children, { ...looks, ...LOOKS[node.name], ...link });
    });
  }
  function write(pieces: Piece[], { x = LEFT, width = wide, size = 11, color = INK, gap = 8, strong = false } = {}): void {
    const shown = pieces.filter((piece) => piece.text);
    while (shown[0] && !shown[0].text.trim()) shown.shift();
    if (!shown.length) return;
    room(size * 2);
    doc.x = x;
    shown.forEach((piece, index) => {
      doc
        .font(strong || piece.bold ? 'bold' : 'regular')
        .fontSize(size)
        .fillColor(piece.link ? '#1f46d6' : color);
      doc.text(index ? piece.text : piece.text.trimStart(), index ? (undefined as unknown as number) : x, index ? undefined : doc.y, {
        width,
        lineGap: 2.5,
        continued: index < shown.length - 1,
        underline: !!piece.underline,
        strike: !!piece.strike,
        oblique: !!piece.oblique,
        link: piece.link ?? (null as unknown as string),
      } as PDFKit.Mixins.TextOptions);
    });
    doc.y += gap;
  }
  async function image(node: Tag): Promise<void> {
    const found = await picture(node.attribs.src ?? '').catch(() => null);
    if (!found || found.type === 'gif') return;
    const share = Math.min(1, wide / (found.width * 0.75), 420 / (found.height * 0.75));
    const [width, height] = [found.width * 0.75 * share, found.height * 0.75 * share];
    room(height + 8);
    doc.image(found.bytes, LEFT, doc.y, { width, height });
    doc.y += height + 8;
  }
  const picturesIn = (nodes: Node[]): (Node & Tag)[] =>
    nodes.filter(isTag).flatMap((node) => (node.name === 'img' ? [node] : picturesIn(node.children)));
  async function list(node: Tag, depth: number): Promise<void> {
    let number = 0;
    for (const item of node.children.filter(isTag)) {
      number++;
      const inner = item.children.filter((child): child is Node & Tag => isTag(child) && (child.name === 'ul' || child.name === 'ol'));
      const x = LEFT + 18 * (depth + 1);
      room(24);
      const { y } = doc;
      const page = doc.bufferedPageRange().count;
      doc
        .font('regular')
        .fontSize(11)
        .fillColor(INK)
        .text(node.name === 'ol' ? `${number}.` : '•', x - 18, y, { width: 18, lineBreak: false });
      doc.y = page === doc.bufferedPageRange().count ? y : doc.y;
      const start = doc.y;
      write(piecesOf(item.children.filter((child) => !inner.includes(child as Node & Tag))), { x, width: wide - 18 * (depth + 1), gap: 3 });
      if (doc.y === start) doc.y += 18;
      for (const child of inner) await list(child, depth + 1);
    }
    if (!depth) doc.y += 5;
  }
  function table(node: Tag): void {
    const rows: (Node & Tag)[] = [];
    const find = (nodes: Node[]): void => {
      for (const child of nodes)
        if (isTag(child)) {
          if (child.name === 'tr') rows.push(child);
          else find(child.children);
        }
    };
    find(node.children);
    const columns = Math.max(
      1,
      ...rows.map((row) => row.children.filter(isTag).reduce((sum, cell) => sum + (Number(cell.attribs.colspan) || 1), 0)),
    );
    const width = wide / columns;
    for (const row of rows) {
      const cells = row.children.filter(isTag);
      const words = cells.map((cell) =>
        piecesOf(cell.children)
          .map((piece) => piece.text)
          .join('')
          .replace(/ *\n */g, '\n')
          .trim(),
      );
      const heights = cells.map((cell, index) =>
        doc
          .font(cell.name === 'th' ? 'bold' : 'regular')
          .fontSize(9.5)
          .heightOfString(words[index] || ' ', { width: width * (Number(cell.attribs.colspan) || 1) - 12, lineGap: 1.5 }),
      );
      const height = Math.min(FLOOR - TOP, Math.max(...heights, 12) + 10);
      room(height);
      const { y } = doc;
      let x = LEFT;
      cells.forEach((cell, index) => {
        const own = width * (Number(cell.attribs.colspan) || 1);
        doc.rect(x, y, own, height).lineWidth(0.7).strokeColor(LINE).stroke();
        doc
          .font(cell.name === 'th' ? 'bold' : 'regular')
          .fontSize(9.5)
          .fillColor(INK)
          .text(words[index], x + 6, y + 5, { width: own - 12, height: height - 6, lineGap: 1.5, ellipsis: true });
        x += own;
      });
      doc.y = y + height;
    }
    doc.y += 12;
  }
  async function blocks(nodes: Node[], quote = false): Promise<void> {
    for (const node of nodes) {
      if (!isTag(node)) {
        if ((node as { data?: string }).data?.trim()) write(piecesOf([node]));
        continue;
      }
      const { name, children } = node;
      if (/^h[1-6]$/.test(name)) {
        doc.y += 8;
        room(60);
        write(piecesOf(children), { size: [22, 18, 15, 13, 12, 11][Number(name[1]) - 1], strong: true, gap: 6 });
      } else if (['p', 'summary', 'figcaption', 'dt', 'dd'].includes(name)) {
        for (const item of picturesIn(children)) await image(item);
        write(
          piecesOf(children),
          name === 'figcaption'
            ? { size: 9, color: PALE }
            : { strong: name === 'summary' || name === 'dt', ...(quote ? { x: LEFT + 16, width: wide - 16, color: PALE } : {}) },
        );
      } else if (name === 'ul' || name === 'ol') await list(node, 0);
      else if (name === 'table') {
        const caption = children.find((child) => isTag(child) && child.name === 'caption');
        if (caption) write([{ text: textOf(caption) }], { size: 9.5, color: PALE });
        table(node);
      } else if (name === 'img') await image(node);
      else if (name === 'hr') {
        room(20);
        doc
          .moveTo(LEFT, doc.y + 6)
          .lineTo(LEFT + wide, doc.y + 6)
          .lineWidth(0.7)
          .strokeColor(LINE)
          .stroke();
        doc.y += 18;
      } else if (name === 'pre')
        write([{ text: children.map((child) => textOf(child)).join('') }], { size: 9.5, color: PALE, x: LEFT + 10, width: wide - 20 });
      else if (name === 'iframe' || name === 'video' || name === 'audio') {
        const src = node.attribs.src ?? '';
        if (/^https?:/.test(src)) write([{ text: src, link: src, underline: true }], { size: 9.5 });
      } else if (['a', 'strong', 'em', 'span', 'b', 'i', 'u', 's', 'code', 'ins', 'del', 'sup', 'sub', 'mark'].includes(name))
        write(piecesOf([node]));
      else await blocks(children, quote || name === 'blockquote');
    }
  }
  write([{ text: title }], { size: 26, strong: true, gap: 16 });
  await blocks(parseDocument(html).children);
  if (notes.length) {
    doc.y += 10;
    room(40);
    doc
      .moveTo(LEFT, doc.y)
      .lineTo(LEFT + 120, doc.y)
      .lineWidth(0.7)
      .strokeColor(LINE)
      .stroke();
    doc.y += 8;
    notes.forEach((text, index) => write([{ text: `[${index + 1}] ${text}` }], { size: 9, color: PALE, gap: 3 }));
  }
  const { count } = doc.bufferedPageRange();
  for (let index = 0; index < count; index++) {
    doc.switchToPage(index);
    // Below the margin the library would begin a new page.
    doc.page.margins.bottom = 0;
    doc
      .font('regular')
      .fontSize(8.5)
      .fillColor(PALE)
      .text(t('Strona {page} z {count}', { page: index + 1, count }), LEFT, 802, { width: wide, align: 'center', lineBreak: false });
  }
  doc.end();
  return end;
}
const textOf = (node: Node): string =>
  'data' in node ? String(node.data) : 'children' in node ? (node.children as Node[]).map(textOf).join('') : '';
