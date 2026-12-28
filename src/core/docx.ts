import path from 'node:path';
import { parseDocument } from 'htmlparser2';
import { escapeHtml } from './util.ts';
import { decodeText } from './words-in.ts';
import { readZip } from './zip.ts';

/**
 * Reads documents of Word, also those saved by Google Docs and LibreOffice: headings, lists,
 * tables, links, pictures, footnotes, comments, and tracked changes, which become suggestions.
 */
export interface Remark {
  id: string;
  author: string;
  date: string;
  text: string;
  quote: string;
  done: boolean;
  answers: { author: string; date: string; text: string }[];
}
export interface Read {
  title: string;
  html: string;
  pictures: { mark: string; name: string; bytes: Buffer; alt: string }[];
  remarks: Remark[];
}
type Node = ReturnType<typeof parseDocument>['children'][number];
interface Tag {
  name: string;
  attribs: Record<string, string>;
  children: Node[];
}
const tags = (node: { children?: Node[] } | undefined): Tag[] =>
  (node?.children ?? []).filter((item) => 'attribs' in item) as unknown as Tag[];
const first = (node: Tag | undefined, name: string): Tag | undefined => tags(node).find((item) => item.name === name);
const value = (node: Tag | undefined, name: string): string | undefined => first(node, name)?.attribs['w:val'];
/** A switch such as bold: it is on when present, unless it says otherwise. */
const isOn = (node: Tag | undefined, name: string): boolean => {
  const found = first(node, name);
  return !!found && !['0', 'false', 'none', 'off'].includes(found.attribs['w:val'] ?? '');
};
const letters = (node: Node | Tag): string =>
  'data' in node ? String(node.data) : 'children' in node ? (node.children as Node[]).map(letters).join('') : '';
function* deep(node: Tag): Generator<Tag> {
  for (const child of tags(node)) {
    yield child;
    yield* deep(child);
  }
}
const REMARK = 'data-remark';
const IMAGES = /\.(png|jpe?g|gif|webp|bmp|tiff?)$/i;

export function readDocx(bytes: Buffer): Read {
  const files = readZip(bytes);
  const open = (name: string): Tag | undefined => {
    const file = files.get(name)?.();
    return file ? tags(parseDocument(file.toString('utf8'), { xmlMode: true, decodeEntities: true }) as unknown as Tag)[0] : undefined;
  };
  const root = open('word/document.xml');
  const body = first(root, 'w:body');
  if (!body) throw new Error('To nie jest dokument Worda (.docx).');
  const links = new Map(tags(open('word/_rels/document.xml.rels')).map((item) => [item.attribs.Id, item.attribs]));
  const styles = new Map(
    tags(open('word/styles.xml'))
      .filter((item) => item.name === 'w:style')
      .map((item) => [
        item.attribs['w:styleId'],
        {
          name: (value(item, 'w:name') ?? '').toLowerCase(),
          base: value(item, 'w:basedOn'),
          level: value(first(item, 'w:pPr'), 'w:outlineLvl'),
        },
      ]),
  );
  const numbering = open('word/numbering.xml');
  const shapes = new Map(
    tags(numbering)
      .filter((item) => item.name === 'w:abstractNum')
      .map((item) => [
        item.attribs['w:abstractNumId'],
        new Map(
          tags(item)
            .filter((level) => level.name === 'w:lvl')
            .map((level) => [level.attribs['w:ilvl'], value(level, 'w:numFmt') ?? 'bullet']),
        ),
      ]),
  );
  const lists = new Map(
    tags(numbering)
      .filter((item) => item.name === 'w:num')
      .map((item) => [item.attribs['w:numId'], shapes.get(value(item, 'w:abstractNumId') ?? '')]),
  );
  const words = (paragraphs: Tag[]): string =>
    paragraphs
      .map((item) =>
        [...deep(item)]
          .map((node) => (node.name === 'w:t' ? letters(node) : node.name === 'w:br' ? '\n' : node.name === 'w:tab' ? ' ' : ''))
          .join(''),
      )
      .join('\n')
      .trim();
  const footnotes = new Map(
    [
      ...tags(open('word/footnotes.xml')),
      ...tags(open('word/endnotes.xml')).map((item) => ({
        ...item,
        attribs: { ...item.attribs, 'w:id': `e${item.attribs['w:id']}` } as Record<string, string>,
      })),
    ]
      .filter((item) => !item.attribs['w:type'] || item.attribs['w:type'] === 'normal')
      .map((item) => [item.attribs['w:id'], words(tags(item).filter((node) => node.name === 'w:p'))]),
  );
  const result: Read = { title: '', html: '', pictures: [], remarks: [] };

  const threads = new Map(
    tags(open('word/commentsExtended.xml')).map((item) => [
      item.attribs['w15:paraId'],
      { above: item.attribs['w15:paraIdParent'], done: item.attribs['w15:done'] === '1' },
    ]),
  );
  const comments = tags(open('word/comments.xml'))
    .filter((item) => item.name === 'w:comment')
    .map((item) => {
      const paragraphs = tags(item).filter((node) => node.name === 'w:p');
      const own = paragraphs.at(-1)?.attribs['w14:paraId'] ?? '';
      return {
        id: item.attribs['w:id'],
        own,
        above: threads.get(own)?.above ?? '',
        done: threads.get(own)?.done ?? false,
        author: item.attribs['w:author'] ?? '',
        date: item.attribs['w:date'] ?? '',
        text: words(paragraphs),
      };
    });
  const remarks = new Map<string, Remark>();
  for (const item of comments)
    if (!comments.some((other) => item.above && other.own === item.above))
      remarks.set(item.id, {
        id: item.id,
        author: item.author,
        date: item.date,
        text: item.text,
        quote: '',
        done: item.done,
        answers: comments
          .filter((other) => other.above && other.above === item.own)
          .map(({ author, date, text }) => ({ author, date, text })),
      });

  const opened = new Set<string>();
  const styleOf = (properties: Tag | undefined): { heading: number; quote: boolean; title: boolean; subtitle: boolean } => {
    let style = styles.get(value(properties, 'w:pStyle') ?? '');
    let level = value(properties, 'w:outlineLvl');
    let name = style?.name ?? '';
    for (let hops = 0; style && hops < 10; hops++) {
      level ??= style.level;
      if (!/^(heading|nagłówek|title|subtitle|quote)/.test(name)) name = style.name;
      style = styles.get(style.base ?? '');
    }
    const [, number] = /^(?:heading|nagłówek|überschrift)\s*(\d)/.exec(name) ?? [];
    return {
      heading: number ? Number(number) : level !== undefined && Number(level) < 9 ? Number(level) + 1 : 0,
      quote: /quote|cytat|zitat/.test(name),
      title: name === 'title',
      subtitle: name === 'subtitle',
    };
  };
  function picture(node: Tag, id: string | undefined, alt: string): string {
    const link = id ? links.get(id) : undefined;
    if (!link?.Target) return '';
    if (link.TargetMode === 'External')
      return /^https:\/\//.test(link.Target) ? `<img src="${escapeHtml(link.Target)}" alt="${escapeHtml(alt)}">` : '';
    const name = path.posix.normalize(link.Target.startsWith('/') ? link.Target.slice(1) : `word/${link.Target}`);
    const file = files.get(name);
    if (!file || !IMAGES.test(name)) return '';
    const mark = `#picture-${result.pictures.length}`;
    result.pictures.push({ mark, name: path.posix.basename(name), bytes: file(), alt });
    return `<img src="${mark}" alt="${escapeHtml(alt)}">`;
  }
  /** Text of a run with its looks. Pictures come out separately, because they stand between paragraphs. */
  function run(node: Tag, pictures: string[]): string {
    const looks = first(node, 'w:rPr');
    let text = '';
    for (const part of tags(node)) {
      if (part.name === 'w:t' || part.name === 'w:delText') text += escapeHtml(letters(part));
      else if (part.name === 'w:tab') text += ' ';
      else if (part.name === 'w:br' || part.name === 'w:cr') {
        if ((part.attribs['w:type'] ?? 'textWrapping') === 'textWrapping') text += '<br>';
      } else if (part.name === 'w:noBreakHyphen') text += '\u2011';
      else if (part.name === 'w:footnoteReference' || part.name === 'w:endnoteReference') {
        const note = footnotes.get(`${part.name === 'w:endnoteReference' ? 'e' : ''}${part.attribs['w:id']}`);
        if (note) text += `<sup class="note" title="${escapeHtml(note)}">*</sup>`;
      } else if (['w:drawing', 'w:pict', 'mc:AlternateContent', 'w:object'].includes(part.name)) {
        const inside = [...deep(part)];
        const alt = inside.find((item) => item.name === 'wp:docPr')?.attribs.descr ?? '';
        const image = inside.find((item) => item.name === 'a:blip' || item.name === 'v:imagedata');
        const made = image ? picture(image, image.attribs['r:embed'] ?? image.attribs['r:link'] ?? image.attribs['r:id'], alt) : '';
        if (made) pictures.push(made);
      }
    }
    if (!text || !looks) return text;
    const script = value(looks, 'w:vertAlign');
    if (/^<sup class="note"/.test(text)) return text;
    if (script === 'superscript') text = `<sup>${text}</sup>`;
    if (script === 'subscript') text = `<sub>${text}</sub>`;
    if (isOn(looks, 'w:strike')) text = `<s>${text}</s>`;
    if (isOn(looks, 'w:u')) text = `<u>${text}</u>`;
    if (isOn(looks, 'w:i')) text = `<em>${text}</em>`;
    if (isOn(looks, 'w:b')) text = `<strong>${text}</strong>`;
    return text;
  }
  let changes = 0;
  function inline(nodes: Tag[], pictures: string[]): string {
    let html = '';
    for (const node of nodes) {
      let piece = '';
      if (node.name === 'w:r') piece = run(node, pictures);
      else if (node.name === 'w:hyperlink') {
        const text = inline(tags(node), pictures);
        const target = links.get(node.attribs['r:id'] ?? '')?.Target ?? '';
        // Links in documents of Google go through an address that counts clicks.
        const real = /^https:\/\/www\.google\.com\/url\?/.test(target) ? (new URL(target).searchParams.get('q') ?? target) : target;
        piece = /^(https?:|mailto:|tel:)/i.test(real) && text ? `<a href="${escapeHtml(real)}">${text.replace(/<\/?u>/g, '')}</a>` : text;
      } else if (node.name === 'w:ins' || node.name === 'w:del' || node.name === 'w:moveTo' || node.name === 'w:moveFrom') {
        const kind = node.name === 'w:ins' || node.name === 'w:moveTo' ? 'added' : 'removed';
        const text = inline(tags(node), pictures);
        const at = Number.isNaN(Date.parse(node.attribs['w:date'] ?? ''))
          ? new Date().toISOString()
          : new Date(node.attribs['w:date']).toISOString();
        if (text)
          piece = `<${kind === 'added' ? 'ins' : 'del'} data-suggest="${kind}:word${(++changes).toString(36).padStart(4, '0')}" data-by="${escapeHtml(node.attribs['w:author'] ?? '')}" data-at="${at}">${text}</${kind === 'added' ? 'ins' : 'del'}>`;
      } else if (node.name === 'w:commentRangeStart') {
        if (remarks.has(node.attribs['w:id'])) opened.add(node.attribs['w:id']);
        continue;
      } else if (node.name === 'w:commentRangeEnd') {
        opened.delete(node.attribs['w:id']);
        continue;
      } else if (node.name === 'w:sdt') piece = inline(tags(first(node, 'w:sdtContent')), pictures);
      else if (node.name === 'w:smartTag' || node.name === 'w:fldSimple') piece = inline(tags(node), pictures);
      if (!piece) continue;
      for (const id of opened) {
        const remark = remarks.get(id)!;
        remark.quote = `${remark.quote}${decodeText(piece.replace(/<[^>]+>/g, ''))}`.slice(0, 500);
        piece = `<span ${REMARK}="${escapeHtml(id)}">${piece}</span>`;
      }
      html += piece;
    }
    // Word cuts one word into many runs; the looks of neighbours are joined again.
    for (let before = ''; before !== html;) {
      before = html;
      html = html.replace(/<\/(strong|em|u|s)><\1>/g, '');
    }
    return html;
  }
  interface Item {
    level: number;
    ordered: boolean;
    html: string;
  }
  function flushList(items: Item[]): string {
    const build = (level: number): string => {
      let out = '';
      while (items.length && items[0].level >= level) {
        const tag = items[0].ordered ? 'ol' : 'ul';
        out += `<${tag}>`;
        while (items.length && items[0].level >= level && (items[0].level > level || (items[0].ordered ? 'ol' : 'ul') === tag)) {
          const item = items.shift()!;
          out += `<li><p>${item.html}</p>${items.length && items[0].level > item.level ? build(item.level + 1) : ''}</li>`;
        }
        out += `</${tag}>`;
      }
      return out;
    };
    return items.length ? build(Math.min(...items.map((item) => item.level))) : '';
  }
  function blocks(nodes: Tag[], inside = false): string {
    let html = '';
    const list: Item[] = [];
    const end = (): void => {
      html += flushList(list);
    };
    for (const node of nodes) {
      if (node.name === 'w:sdt') {
        end();
        html += blocks(tags(first(node, 'w:sdtContent')), inside);
        continue;
      }
      if (node.name === 'w:tbl') {
        end();
        html += table(node);
        continue;
      }
      if (node.name !== 'w:p') continue;
      const properties = first(node, 'w:pPr');
      const pictures: string[] = [];
      const text = inline(tags(node), pictures);
      const number = first(properties, 'w:numPr');
      const style = styleOf(properties);
      const id = value(number, 'w:numId');
      if (id && id !== '0' && !style.heading && text) {
        const level = Number(value(number, 'w:ilvl') ?? 0);
        const format = lists.get(id)?.get(String(level)) ?? 'bullet';
        list.push({ level, ordered: !['bullet', 'none'].includes(format), html: text });
        continue;
      }
      end();
      const seen = text.replace(/<[^>]+>/g, '').trim();
      if (style.title && !inside && !result.title && seen) result.title = decodeText(seen);
      else if (seen)
        html += style.heading
          ? `<h${Math.min(6, Math.max(2, style.heading + 1))}>${text.replace(/<\/?strong>/g, '')}</h${Math.min(6, Math.max(2, style.heading + 1))}>`
          : style.quote
            ? `<blockquote><p>${text}</p></blockquote>`
            : `<p>${text}</p>`;
      else if (first(properties, 'w:pBdr') && !inside) html += '<hr>';
      for (const image of pictures) html += inside ? '' : `<figure class="block-image">${image}</figure>`;
    }
    end();
    return html;
  }
  function table(node: Tag): string {
    const rows = tags(node).filter((item) => item.name === 'w:tr');
    const cells = rows.map((row) => {
      let column = 0;
      return tags(row)
        .filter((item) => item.name === 'w:tc')
        .map((cell) => {
          const about = first(cell, 'w:tcPr');
          const span = Number(value(about, 'w:gridSpan') ?? 1) || 1;
          const merged = first(about, 'w:vMerge');
          const place = column;
          column += span;
          return {
            cell,
            span,
            place,
            goes: !!merged && merged.attribs['w:val'] !== 'restart',
            starts: merged?.attribs['w:val'] === 'restart',
          };
        });
    });
    const html = rows
      .map((row, index) => {
        const head =
          isOn(first(row, 'w:trPr'), 'w:tblHeader') ||
          (index === 0 && rows.length > 1 && first(first(node, 'w:tblPr'), 'w:tblLook')?.attribs['w:firstRow'] === '1');
        return `<tr>${cells[index]
          .filter((item) => !item.goes)
          .map(({ cell, span, place, starts }) => {
            let down = 1;
            if (starts) while (cells[index + down]?.some((item) => item.place === place && item.goes)) down++;
            const tag = head ? 'th' : 'td';
            return `<${tag}${span > 1 ? ` colspan="${span}"` : ''}${down > 1 ? ` rowspan="${down}"` : ''}>${blocks(tags(cell), true) || '<p></p>'}</${tag}>`;
          })
          .join('')}</tr>`;
      })
      .join('');
    return `<table><tbody>${html}</tbody></table>`;
  }
  result.html = blocks(tags(body));
  result.title ||=
    words(tags(open('docProps/core.xml')).filter((item) => item.name === 'dc:title')) ||
    letters(tags(open('docProps/core.xml')).find((item) => item.name === 'dc:title') ?? ({ children: [] } as unknown as Tag)).trim();
  if (!result.title) {
    const [, , heading] = /<(h[1-6])>([\s\S]*?)<\/\1>/.exec(result.html) ?? [];
    result.title = decodeText(heading?.replace(/<[^>]+>/g, '').trim() ?? '');
  }
  result.remarks = [...remarks.values()];
  return result;
}
export const markRemarks = (html: string, ids: Map<string, number>): string =>
  html
    .replace(new RegExp(`<span ${REMARK}="([^"]*)">`, 'g'), (_, id: string) =>
      ids.has(id) ? `<span data-note="${ids.get(id)}">` : '<span>',
    )
    .replace(/<span>((?:(?!<\/?span)[\s\S])*)<\/span>/g, '$1');
