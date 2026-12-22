import { parseDocument } from 'htmlparser2';
import { escapeHtml, safeUrl } from '@/core/links';

type Nodes = ReturnType<typeof parseDocument>['children'];
type Tag = Extract<Nodes[number], { attribs: Record<string, string> }>;
export interface Pasted { html: string; /** Addresses of pictures to bring into the library. */ pictures: string[]; /** Pictures the clipboard only mentions, without giving them. */ missing: number }

const isTag = (node: Nodes[number]): node is Tag => 'attribs' in node;
const styleOf = (tag: Tag): string => (tag.attribs.style ?? '').toLowerCase().replace(/\s*([:;])\s*/g, '$1');
const DROPPED = new Set(['style', 'script', 'meta', 'link', 'title', 'xml', 'head', 'colgroup', 'col', 'object', 'iframe', 'input', 'button', 'textarea', 'select']);
const MARKS = ['strong', 'em', 'u', 's'];

/** Google puts links behind an address of its own. */
function address(href: string): string {
  try { const url = new URL(href); if (/(^|\.)google\.com$/.test(url.hostname) && url.pathname === '/url') return safeUrl(url.searchParams.get('q') ?? ''); } catch { /* not a full address */ }
  return /^#_?(?:ftn|_?msocom|heading=)/i.test(href) ? '' : safeUrl(href);
}
const textOf = (nodes: Nodes): string => nodes.map((node) => (isTag(node) ? textOf(node.children) : 'data' in node && node.type === 'text' ? node.data : '')).join('');

/** Brings a text from Word, Google Docs or LibreOffice down to what it says: headings, lists, tables, links, pictures and emphasis. */
export function cleanOffice(source: string): Pasted {
  const pictures: string[] = [];
  let missing = 0;
  const part = /<!--\s*StartFragment\s*-->([\s\S]*?)<!--\s*EndFragment\s*-->/i.exec(source)?.[1] ?? source;
  // Word hides pictures for old programs in conditional comments; the parser leaves out the comments themselves.
  const document = parseDocument(part.replace(/<!\[(?:if|endif)[^>]*>/gi, ''), { lowerCaseTags: true });
  const top = /<h1[\s>]/i.test(part) ? 1 : 0;

  const wrap = (html: string, marks: string[]): string => (html.trim() ? marks.reduceRight((inner, name) => `<${name}>${inner}</${name}>`, html) : html);
  /** Emphasis a tag adds. Google wraps everything in a bold tag that says it is not bold. */
  function emphasis(tag: Tag, on: Set<string>): string[] {
    const style = styleOf(tag);
    const weight = /(?<![\w-])font-weight:(\w+)/.exec(style)?.[1];
    const found = [
      ...((weight ? /^(bold|bolder|[6-9]00)$/.test(weight) : ['b', 'strong'].includes(tag.name)) ? ['strong'] : []),
      ...((/(?<![\w-])font-style:/.test(style) ? /(?<![\w-])font-style:italic/.test(style) : ['i', 'em'].includes(tag.name)) ? ['em'] : []),
      ...((/text-decoration(?:-line)?:[^;]*underline/.test(style) || tag.name === 'u') && !on.has('a') ? ['u'] : []),
      ...(/text-decoration(?:-line)?:[^;]*line-through/.test(style) || ['s', 'strike', 'del'].includes(tag.name) ? ['s'] : []),
    ];
    return found.filter((name) => !on.has(name));
  }
  function inline(nodes: Nodes, on = new Set<string>()): string {
    return nodes.map((node) => {
      if (!isTag(node)) return node.type === 'text' ? escapeHtml(node.data.replace(/\s*\r?\n\s*/g, ' ')).replace(/\u00a0/g, ' ') : '';
      const { name } = node;
      if (DROPPED.has(name) || /mso-list:ignore/.test(styleOf(node)) || /display:none|mso-hide:all/.test(styleOf(node))) return '';
      if (name === 'br') return '<br>';
      if (name === 'img') return picture(node);
      const added = name === 'a' && address(node.attribs.href ?? '') ? [] : emphasis(node, on);
      const inner = inline(node.children, new Set([...on, ...added, ...(name === 'a' && node.attribs.href ? ['a'] : [])]));
      if (name === 'a' && inner.trim() && address(node.attribs.href ?? '')) return `<a href="${escapeHtml(address(node.attribs.href))}">${inner}</a>`;
      return wrap(inner, added);
    }).join('');
  }
  function picture(tag: Tag): string {
    const src = tag.attribs.src ?? '';
    if (!/^(https?:|data:image\/(png|jpe?g|gif|webp);)/i.test(src)) { if (src) missing++; return ''; }
    if (!pictures.includes(src)) pictures.push(src);
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(tag.attribs.alt ?? '')}">`;
  }
  /** Paragraphs keep their pictures as blocks of their own, because here a picture is never a part of a sentence. */
  function block(name: string, tag: Tag): string {
    const heading = /^h/.test(name);
    const html = inline(tag.children, heading ? new Set(['strong']) : new Set()).trim();
    const align = /text-align:(center|right)/.exec(styleOf(tag))?.[1] ?? (/^(center|right)$/i.test(tag.attribs.align ?? '') ? tag.attribs.align.toLowerCase() : '');
    return html.split(/(<img [^>]*>)/).map((piece) => (piece.startsWith('<img ') ? `<figure class="block-image">${piece}<figcaption></figcaption></figure>` : piece.replace(/<(\w+)>\s*<\/\1>/g, '').replace(/^(\s|<br>)+|(\s|<br>)+$/g, '') ? `<${name}${align ? ` class="align-${align}"` : ''}>${piece.trim().replace(/^(<br>)+|(<br>)+$/g, '')}</${name}>` : '')).join('');
  }
  /** Word writes lists as paragraphs with a sign in front and the depth in the style. */
  function wordList(items: Tag[]): string {
    let html = '';
    const open: string[] = [];
    for (const item of items) {
      const level = Math.min(9, Number(/mso-list:[^;]*level(\d+)/.exec(styleOf(item))?.[1]) || 1);
      const sign = (function find(nodes: Nodes): string { for (const node of nodes) if (isTag(node)) { if (/mso-list:ignore/.test(styleOf(node))) return textOf([node]); const inner = find(node.children); if (inner) return inner; } return ''; })(item.children).trim();
      const kind = /^\(?([0-9]+|[a-z]{1,4})[.)]/i.test(sign) ? 'ol' : 'ul';
      while (open.length > level) html += `</li></${open.pop()}>`;
      if (open.length === level && open.at(-1) !== kind) html += `</li></${open.pop()}>`;
      if (open.length === level) html += '</li>';
      else while (open.length < level) { html += `<${kind}>`; open.push(kind); if (open.length < level) html += '<li>'; }
      html += `<li><p>${inline(item.children).trim()}</p>`;
    }
    while (open.length) html += `</li></${open.pop()}>`;
    return html;
  }
  const BLOCKS = /^(p|div|h[1-6]|ul|ol|table|blockquote|pre|hr|section|article|main|figure|dl|center)$/;
  function flow(nodes: Nodes): string {
    let html = '';
    let loose: Nodes = [];
    let list: Tag[] = [];
    const settle = (): void => {
      if (list.length) { html += wordList(list); list = []; }
      if (loose.length) { html += block('p', { name: 'p', attribs: {}, children: loose } as unknown as Tag); loose = []; }
    };
    for (const node of nodes) {
      if (!isTag(node)) { if (node.type === 'text' && (node.data.trim() || loose.length)) { if (list.length) settle(); loose.push(node); } continue; }
      if (DROPPED.has(node.name)) continue;
      const listed = node.name === 'p' && /mso-list:(?!none|ignore)/.test(styleOf(node));
      if (listed) { if (loose.length) settle(); list.push(node); continue; }
      const holds = !BLOCKS.test(node.name) && node.children.some(function deep(child): boolean { return isTag(child) && (BLOCKS.test(child.name) || child.children.some(deep)); });
      if (!BLOCKS.test(node.name) && !holds) { if (list.length) settle(); loose.push(node); continue; }
      settle();
      const { name } = node;
      if (holds) html += flow(node.children);
      else if (name === 'hr') html += '<hr>';
      else if (/^h[1-6]$/.test(name)) html += block(`h${Math.min(6, Number(name[1]) + top)}`, node);
      else if (name === 'p') html += block(/\bMsoTitle\b/i.test(node.attribs.class ?? '') ? 'h2' : 'p', node);
      else if (name === 'ul' || name === 'ol') html += lists(node);
      else if (name === 'table') html += table(node);
      else if (name === 'pre') html += `<pre><code>${escapeHtml(textOf(node.children))}</code></pre>`;
      else if (name === 'blockquote') html += `<blockquote>${flow(node.children)}</blockquote>`;
      else html += flow(node.children);
    }
    settle();
    return html;
  }
  function lists(tag: Tag): string {
    let html = '';
    for (const node of tag.children) {
      if (!isTag(node)) continue;
      // Google puts a deeper list next to the item it belongs to, not inside of it.
      if (node.name === 'ul' || node.name === 'ol') { const inner = lists(node); html = html.endsWith('</li>') ? `${html.slice(0, -5)}${inner}</li>` : `${html}<li><p></p>${inner}</li>`; }
      else if (node.name === 'li') html += `<li>${flow(node.children) || '<p></p>'}</li>`;
    }
    return html ? `<${tag.name}>${html}</${tag.name}>` : '';
  }
  function table(tag: Tag): string {
    const rows = (nodes: Nodes): Tag[] => nodes.flatMap((node) => (isTag(node) ? (node.name === 'tr' ? [node] : ['tbody', 'thead', 'tfoot'].includes(node.name) ? rows(node.children) : []) : []));
    const cell = (node: Tag): string => { const span = (name: string): string => (Number(node.attribs[name]) > 1 ? ` ${name}="${Number(node.attribs[name])}"` : ''); return `<${node.name}${span('colspan')}${span('rowspan')}>${flow(node.children).replace(/<h[1-6][^>]*>/g, '<p>').replace(/<\/h[1-6]>/g, '</p>') || '<p></p>'}</${node.name}>`; };
    const html = rows(tag.children).map((row) => `<tr>${row.children.filter(isTag).filter((node) => ['td', 'th'].includes(node.name)).map(cell).join('')}</tr>`).join('');
    return html ? `<table><tbody>${html}</tbody></table>` : '';
  }
  return { html: flow(document.children), pictures, missing };
}
