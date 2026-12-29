import { parseDocument } from 'htmlparser2';
import { makeZip } from './zip.ts';

/**
 * Writes a text of the editor as a document of Word. Remarks go along as comments and
 * suggestions as tracked changes, so the talk about a text can go on in the other program.
 */
export interface Picture {
  bytes: Buffer;
  type: 'png' | 'jpeg' | 'gif';
  width: number;
  height: number;
}
export interface Comment {
  id: number;
  author: string;
  date: string;
  text: string;
  parent: number | null;
}
type Node = ReturnType<typeof parseDocument>['children'][number];
interface Tag {
  type: string;
  name: string;
  attribs: Record<string, string>;
  children: Node[];
}
interface Looks {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  script?: 'superscript' | 'subscript';
  code?: boolean;
  link?: boolean;
}
interface Change {
  kind: 'ins' | 'del';
  by: string;
  at: string;
}
const isTag = (node: Node): node is Node & Tag => 'attribs' in node;
/** Characters that XML does not know would make the whole document unreadable. */
const x = (text: string): string =>
  text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const has = (node: Tag, name: string): boolean => (node.attribs.class ?? '').split(/\s+/).includes(name);
/** Width of the text on a page, in twentieths of a point. */
const WIDTH = 9026;
const BLOCKS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'blockquote',
  'pre',
  'table',
  'figure',
  'hr',
  'div',
  'section',
  'details',
  'summary',
  'figcaption',
  'article',
  'aside',
  'header',
  'footer',
  'dl',
  'dt',
  'dd',
  'iframe',
  'video',
  'audio',
]);

export async function writeDocx({
  title,
  html,
  author,
  comments,
  picture,
}: {
  title: string;
  html: string;
  author: string;
  comments: Comment[];
  picture: (src: string) => Promise<Picture | null>;
}): Promise<Buffer> {
  const relations: string[] = [];
  const media: [string, Buffer][] = [];
  const notes: string[] = [];
  const images = new Map<string, { id: string; info: Picture } | null>();
  const known = new Map(comments.filter((item) => !item.parent).map((item) => [item.id, item]));
  const marked = new Set<number>();
  let count = 0;
  const relate = (kind: string, target: string, external = false): string => {
    const id = `rId${relations.length + 10}`;
    relations.push(
      `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${x(target)}"${external ? ' TargetMode="External"' : ''}/>`,
    );
    return id;
  };
  async function drawing(src: string, alt: string): Promise<string> {
    if (!images.has(src)) {
      const info = await picture(src).catch(() => null);
      const name = `image${media.length + 1}.${info?.type === 'jpeg' ? 'jpg' : info?.type}`;
      if (info) media.push([`word/media/${name}`, info.bytes]);
      images.set(src, info ? { id: relate('image', `media/${name}`), info } : null);
    }
    const found = images.get(src);
    if (!found) return '';
    const share = Math.min(1, 600 / found.info.width);
    const [wide, high] = [Math.round(found.info.width * share * 9525), Math.round(found.info.height * share * 9525)];
    const number = ++count;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${wide}" cy="${high}"/><wp:docPr id="${number}" name="${number}" descr="${x(alt)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${number}" name="${number}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${found.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
  const looksOf = (looks: Looks): string => {
    const list = `${looks.link ? '<w:rStyle w:val="Hyperlink"/>' : ''}${looks.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ''}${looks.bold ? '<w:b/>' : ''}${looks.italic ? '<w:i/>' : ''}${looks.strike ? '<w:strike/>' : ''}${looks.underline ? '<w:u w:val="single"/>' : ''}${looks.script ? `<w:vertAlign w:val="${looks.script}"/>` : ''}`;
    return list && `<w:rPr>${list}</w:rPr>`;
  };
  const wrap = (run: string, change: Change | null): string =>
    change && run
      ? `<w:${change.kind} w:id="${++count + 10_000}" w:author="${x(change.by)}" w:date="${x(change.at)}">${run}</w:${change.kind}>`
      : run;
  const run = (text: string, looks: Looks, change: Change | null, keep = false): string => {
    const tag = change?.kind === 'del' ? 'w:delText' : 'w:t';
    return wrap(
      `<w:r>${looksOf(looks)}${(keep ? text : text.replace(/\s*\n\s*/g, ' '))
        .split('\n')
        .map((line) => `<${tag} xml:space="preserve">${x(line)}</${tag}>`)
        .join('<w:br/>')}</w:r>`,
      change,
    );
  };
  const changeOf = (node: Tag): Change | null => {
    const [kind] = (node.attribs['data-suggest'] ?? '').split(':');
    return kind === 'added' || kind === 'removed'
      ? {
          kind: kind === 'added' ? 'ins' : 'del',
          by: node.attribs['data-by'] || author,
          at: (node.attribs['data-at'] || new Date().toISOString()).replace(/\.\d+Z$/, 'Z'),
        }
      : null;
  };
  async function inline(nodes: Node[], looks: Looks, change: Change | null, keep = false): Promise<string> {
    let out = '';
    for (const node of nodes) {
      if (node.type === 'text') {
        if ((node as { data: string }).data) out += run((node as { data: string }).data, looks, change, keep);
        continue;
      }
      if (!isTag(node)) continue;
      const { name, attribs, children } = node;
      const now = changeOf(node) ?? change;
      if (name === 'br') out += wrap('<w:r><w:br/></w:r>', now);
      else if (name === 'img') out += await drawing(attribs.src ?? '', attribs.alt ?? '');
      else if (name === 'sup' && has(node, 'note')) {
        notes.push(attribs.title ?? '');
        out += `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${notes.length}"/></w:r>`;
      } else if (name === 'span' && known.has(Number(attribs['data-note']))) {
        const id = Number(attribs['data-note']);
        const inside = await inline(children, looks, now, keep);
        // One remark may lie on several pieces of a text, but Word knows only one place of a comment.
        out += marked.has(id)
          ? inside
          : `<w:commentRangeStart w:id="${id}"/>${inside}<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>${answersOf(
              id,
            )
              .map((item) => `<w:r><w:commentReference w:id="${item.id}"/></w:r>`)
              .join('')}`;
        marked.add(id);
      } else if (name === 'a' && /^(https?:|mailto:|tel:)/i.test(attribs.href ?? ''))
        out += `<w:hyperlink r:id="${relate('hyperlink', attribs.href, true)}">${await inline(children, { ...looks, link: true }, now, keep)}</w:hyperlink>`;
      else
        out += await inline(
          children,
          {
            ...looks,
            ...(
              {
                strong: { bold: true },
                b: { bold: true },
                em: { italic: true },
                i: { italic: true },
                u: { underline: true },
                s: { strike: true },
                code: { code: true },
                sup: { script: 'superscript' },
                sub: { script: 'subscript' },
              } as Record<string, Looks>
            )[name],
          },
          now,
          keep,
        );
    }
    return out;
  }
  const answersOf = (id: number): Comment[] => comments.filter((item) => item.parent === id);
  const paragraph = (inside: string, style = '', extra = ''): string =>
    `<w:p>${style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : ''}${inside}</w:p>`;
  let list = 0;
  const numbers: { id: number; ordered: boolean }[] = [];
  async function blocks(nodes: Node[], style = '', change: Change | null = null, extra = ''): Promise<string> {
    let out = '';
    let loose: Node[] = [];
    const flush = async (): Promise<void> => {
      const kept = loose;
      loose = [];
      if (kept.some((node) => isTag(node) || (node as { data?: string }).data?.trim()))
        out += paragraph(await inline(kept, {}, change), style, extra);
    };
    for (const node of nodes) {
      if (!isTag(node) || !BLOCKS.has(node.name)) {
        loose.push(node);
        continue;
      }
      await flush();
      const now = changeOf(node) ?? change;
      const { name, children, attribs } = node;
      if (/^h[1-6]$/.test(name)) out += paragraph(await inline(children, {}, now), `Heading${Math.max(1, Number(name[1]) - 1)}`);
      else if (name === 'p' || name === 'summary' || name === 'dt' || name === 'dd')
        out += paragraph(await inline(children, name === 'summary' || name === 'dt' ? { bold: true } : {}, now), style, extra);
      else if (name === 'figcaption') out += paragraph(await inline(children, {}, now), 'Caption');
      else if (name === 'pre') out += paragraph(await inline(children, { code: true }, now, true), 'Code');
      else if (name === 'hr') out += paragraph('', '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>');
      else if (name === 'ul' || name === 'ol') out += await items(node, 0, now);
      else if (name === 'table') {
        for (const caption of children.filter((child) => isTag(child) && child.name === 'caption'))
          out += paragraph(await inline((caption as Node & Tag).children, {}, now), 'Caption');
        out += await table(node, now);
      } else if (name === 'iframe' || name === 'video' || name === 'audio') {
        const src = attribs.src ?? children.filter(isTag).find((item) => item.attribs.src)?.attribs.src ?? '';
        if (/^https?:/.test(src))
          out += paragraph(`<w:hyperlink r:id="${relate('hyperlink', src, true)}">${run(src, { link: true }, now)}</w:hyperlink>`);
      } else out += await blocks(children, name === 'blockquote' ? 'Quote' : style, now, extra);
    }
    await flush();
    return out;
  }
  async function items(node: Tag, level: number, change: Change | null, id = 0): Promise<string> {
    if (!id) {
      id = ++list;
      numbers.push({ id, ordered: node.name === 'ol' });
    }
    let out = '';
    for (const item of node.children.filter(isTag)) {
      const now = changeOf(item) ?? change;
      const inner = item.children.filter((child) => isTag(child) && (child.name === 'ul' || child.name === 'ol')) as (Node & Tag)[];
      out += await blocks(
        item.children.filter((child) => !inner.includes(child as Node & Tag)),
        'ListParagraph',
        now,
        `<w:numPr><w:ilvl w:val="${Math.min(level, 8)}"/><w:numId w:val="${id}"/></w:numPr>`,
      );
      // A nested list of the other kind counts on its own.
      for (const child of inner) out += await items(child, level + 1, now, child.name === node.name ? id : 0);
    }
    return out;
  }
  async function table(node: Tag, change: Change | null): Promise<string> {
    const rows: (Node & Tag)[] = [];
    const find = (nodes: Node[]): void => {
      for (const child of nodes)
        if (isTag(child)) {
          if (child.name === 'tr') rows.push(child);
          else if (['tbody', 'thead', 'tfoot'].includes(child.name)) find(child.children);
        }
    };
    find(node.children);
    const wide = Math.max(
      1,
      ...rows.map((row) => row.children.filter(isTag).reduce((sum, cell) => sum + (Number(cell.attribs.colspan) || 1), 0)),
    );
    const width = Math.floor(WIDTH / wide);
    const open: { left: number; span: number }[] = [];
    let out = '';
    for (const row of rows) {
      let column = 0;
      let cells = '';
      const merged = (): void => {
        while (open[column]?.left > 0) {
          const { span } = open[column];
          cells += `<w:tc><w:tcPr><w:tcW w:w="${width * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}<w:vMerge/></w:tcPr><w:p/></w:tc>`;
          open[column].left--;
          column += span;
        }
      };
      const own = row.children.filter(isTag).filter((cell) => cell.name === 'td' || cell.name === 'th');
      for (const cell of own) {
        merged();
        const [span, down] = [Number(cell.attribs.colspan) || 1, Number(cell.attribs.rowspan) || 1];
        const inside = await blocks(cell.children, '', change);
        cells += `<w:tc><w:tcPr><w:tcW w:w="${width * span}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${down > 1 ? '<w:vMerge w:val="restart"/>' : ''}</w:tcPr>${cell.name === 'th' ? inside.replace(/<w:r>(?!<w:rPr>)/g, '<w:r><w:rPr><w:b/></w:rPr>') : inside}${inside.endsWith('</w:p>') ? '' : '<w:p/>'}</w:tc>`;
        if (down > 1) open[column] = { left: down - 1, span };
        column += span;
      }
      merged();
      if (cells)
        out += `<w:tr>${own.length && own.every((cell) => cell.name === 'th') ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells}</w:tr>`;
    }
    const line = (side: string): string => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
    return (
      out &&
      `<w:tbl><w:tblPr><w:tblW w:w="${width * wide}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(wide)}</w:tblGrid>${out}</w:tbl><w:p/>`
    );
  }
  const body = `${paragraph(run(title, {}, null), 'Title')}${await blocks(parseDocument(html).children)}`;
  // Remarks about the whole text have no words of their own, so they stand at the title.
  const free = comments.filter((item) => !item.parent && !marked.has(item.id)).flatMap((item) => [item, ...answersOf(item.id)]);
  const whole = body.replace('</w:p>', `${free.map((item) => `<w:r><w:commentReference w:id="${item.id}"/></w:r>`).join('')}</w:p>`);
  const NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14 w15"';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const own = (id: number): string => (id + 0x10000000).toString(16).toUpperCase().padStart(8, '0');
  const heading = (level: number, size: number): string =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const plain = (id: string, name: string, paragraphLooks: string, runLooks: string): string =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/>${paragraphLooks && `<w:pPr>${paragraphLooks}</w:pPr>`}${runLooks && `<w:rPr>${runLooks}</w:rPr>`}</w:style>`;
  const level = (ordered: boolean, index: number): string =>
    `<w:lvl w:ilvl="${index}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][index % 3] : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${index + 1}.` : '•'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (index + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
  const abstract = (id: number, ordered: boolean): string =>
    `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, index) => level(ordered, index)).join('')}</w:abstractNum>`;
  const fixed = [
    ['styles', 'styles.xml'],
    ['numbering', 'numbering.xml'],
    ['footnotes', 'footnotes.xml'],
    ['comments', 'comments.xml'],
  ];
  return makeZip([
    [
      '[Content_Types].xml',
      `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${fixed.map(([kind, name]) => `<Override PartName="/word/${name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`).join('')}<Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    ],
    [
      'docProps/core.xml',
      `${head}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(title)}</dc:title><dc:creator>${x(author)}</dc:creator></cp:coreProperties>`,
    ],
    [
      'word/_rels/document.xml.rels',
      `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fixed.map(([kind, name], index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${name}"/>`).join('')}<Relationship Id="rId5" Type="http://schemas.microsoft.com/office/2011/relationships/commentsExtended" Target="commentsExtended.xml"/>${relations.join('')}</Relationships>`,
    ],
    [
      'word/document.xml',
      `${head}<w:document ${NS}><w:body>${whole}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    ],
    [
      'word/styles.xml',
      `${head}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${plain('Title', 'Title', '<w:spacing w:after="200"/>', '<w:b/><w:sz w:val="48"/>')}${[32, 26, 24, 22, 22].map((size, index) => heading(index + 1, size)).join('')}${plain('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="BBBBBB"/></w:pBdr><w:ind w:left="360"/>', '<w:i/>')}${plain('Code', 'HTML Preformatted', '<w:spacing w:after="160" w:line="240" w:lineRule="auto"/>', '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/>')}${plain('Caption', 'caption', '', '<w:i/><w:sz w:val="19"/>')}${plain('ListParagraph', 'List Paragraph', '<w:spacing w:after="60"/><w:contextualSpacing/>', '')}${plain('FootnoteText', 'footnote text', '', '<w:sz w:val="18"/>')}<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>`,
    ],
    [
      'word/numbering.xml',
      `${head}<w:numbering ${NS}>${numbers.map(({ id, ordered }) => abstract(id, ordered)).join('')}${numbers.map(({ id }) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`).join('')}</w:numbering>`,
    ],
    [
      'word/footnotes.xml',
      `${head}<w:footnotes ${NS}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${notes.map((text, index) => `<w:footnote w:id="${index + 1}">${paragraph(`<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>${run(` ${text}`, {}, null)}`, 'FootnoteText')}</w:footnote>`).join('')}</w:footnotes>`,
    ],
    [
      'word/comments.xml',
      `${head}<w:comments ${NS}>${comments
        .map(
          (item) =>
            `<w:comment w:id="${item.id}" w:author="${x(item.author)}" w:date="${x(item.date.replace(/\.\d+Z$/, 'Z'))}" w:initials="${x(
              item.author
                .split(/\s+/)
                .map((word) => word[0] ?? '')
                .join('')
                .slice(0, 3),
            )}">${item.text
              .split('\n')
              .map(
                (line, index, all) => `<w:p${index === all.length - 1 ? ` w14:paraId="${own(item.id)}"` : ''}>${run(line, {}, null)}</w:p>`,
              )
              .join('')}</w:comment>`,
        )
        .join('')}</w:comments>`,
    ],
    [
      'word/commentsExtended.xml',
      `${head}<w15:commentsEx ${NS}>${comments.map((item) => `<w15:commentEx w15:paraId="${own(item.id)}"${item.parent ? ` w15:paraIdParent="${own(item.parent)}"` : ''} w15:done="0"/>`).join('')}</w15:commentsEx>`,
    ],
    ...media,
  ]);
}
