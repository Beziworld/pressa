import { fill } from '../trusted.ts';
import { Marked } from 'marked';

/**
 * Two-way conversion for people who prefer to write in Markdown. What Markdown cannot say, such
 * as columns, colours and server-rendered blocks, stays in the text as HTML and comes back
 * unchanged, so switching between the modes loses nothing.
 */
const marked = new Marked({ gfm: true, async: false });
/** Markdown has no underline, and a blank line inside of raw HTML would end it. */
const raw = (element: Element): string => element.outerHTML.replace(/\n/g, '&#10;');
const escape = (text: string): string =>
  text
    .replace(/([\\`*_[\]<>~])/g, '\\$1')
    .replace(/&/g, '&amp;')
    .replace(/\u00a0/g, '&nbsp;');
const bare = (element: Element, allowed: string[] = []): boolean => [...element.attributes].every((item) => allowed.includes(item.name));

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return escape((node.textContent ?? '').replace(/\s*\n\s*/g, ' '));
  if (!(node instanceof Element)) return '';
  const content = (): string => [...node.childNodes].map(inline).join('');
  /** Marks may not touch spaces from the inside, so the spaces move out. */
  const wrap = (mark: string): string => {
    const [, before, core, after] = content().match(/^(\s*)([\s\S]*?)(\s*)$/)!;
    return core ? `${before}${mark}${core}${mark}${after}` : before;
  };
  const tag = node.localName;
  if (tag === 'br') return '\\\n';
  if (!bare(node, tag === 'a' ? ['href', 'title'] : [])) return raw(node);
  if (tag === 'strong' || tag === 'b') return wrap('**');
  if (tag === 'em' || tag === 'i') return wrap('*');
  if (tag === 's' || tag === 'del') return wrap('~~');
  if (tag === 'code') {
    const text = node.textContent ?? '';
    return /[`\n]/.test(text) || text.trim() !== text ? raw(node) : `\`${text}\``;
  }
  if (tag === 'a') {
    const title = node.getAttribute('title');
    const href = node.getAttribute('href') ?? '';
    return `[${content()}](${/[\s()<>]/.test(href) || !href ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''})`;
  }
  return raw(node);
}
/** A line that would be read as a list, a heading or a rule gets a backslash. */
const line = (text: string): string =>
  text
    .trim()
    .replace(/^(#{1,6}\s|[-+]\s|>|=+\s*$|-{3,}\s*$)/, '\\$1')
    .replace(/^(\d+)([.)]\s)/, '$1\\$2');
const paragraph = (element: Element): string => line([...element.childNodes].map(inline).join(''));
const indent = (text: string, by: string): string =>
  text
    .split('\n')
    .map((row, index) => (index && row ? by + row : row))
    .join('\n');

function list(element: Element): string | null {
  const ordered = element.localName === 'ol';
  if (!bare(element, ordered ? ['start'] : [])) return null;
  const items = [...element.children].map((item, index) => {
    if (item.localName !== 'li' || !bare(item)) return null;
    const parts = [...item.children].map((child, place) =>
      child.localName === 'p' && bare(child)
        ? place && item.children[place - 1].localName === 'p'
          ? null
          : paragraph(child)
        : ['ul', 'ol'].includes(child.localName)
          ? list(child)
          : null,
    );
    if (parts.includes(null) || !parts.length) return null;
    const mark = ordered ? `${Number(element.getAttribute('start') ?? 1) + index}. ` : '- ';
    return mark + indent(parts.join('\n'), ' '.repeat(mark.length));
  });
  return items.includes(null) ? null : items.join('\n');
}
/** Widths written by the editor are its own business and come back on their own. */
function table(element: Element): string | null {
  const rows = [...element.querySelectorAll('tr')].map((row) => [...row.children]);
  const cells = rows.flat();
  const simple =
    rows.length > 1 &&
    bare(element, ['style']) &&
    !element.querySelector('caption, col[class]') &&
    rows[0].every((cell) => cell.localName === 'th') &&
    rows
      .slice(1)
      .flat()
      .every((cell) => cell.localName === 'td') &&
    cells.every(
      (cell) =>
        cell.children.length <= 1 &&
        [...cell.attributes].every((item) => ['colspan', 'rowspan'].includes(item.name) && item.value === '1') &&
        (!cell.firstElementChild || (cell.firstElementChild.localName === 'p' && bare(cell.firstElementChild))),
    ) &&
    rows.every((row) => row.length === rows[0].length);
  if (!simple) return null;
  const text = (row: Element[]): string =>
    `| ${row.map((cell) => [...(cell.firstElementChild ?? cell).childNodes].map(inline).join('').replace(/\|/g, '\\|').trim()).join(' | ')} |`;
  return [text(rows[0]), `| ${rows[0].map(() => '---').join(' | ')} |`, ...rows.slice(1).map(text)].join('\n');
}

export function block(element: Element): string {
  const tag = element.localName;
  const plain = bare(element);
  if (tag === 'p' && plain) return element.childNodes.length ? paragraph(element) : raw(element);
  if (/^h[1-6]$/.test(tag) && plain)
    return `${'#'.repeat(Number(tag[1]))} ${[...element.childNodes]
      .map(inline)
      .join('')
      .replace(/\\\n/g, ' ')
      .trim()
      .replace(/(^|\s)(#+)$/, '$1\\$2')}`;
  if (tag === 'hr' && plain) return '---';
  if (
    tag === 'pre' &&
    plain &&
    element.children.length === 1 &&
    element.firstElementChild!.localName === 'code' &&
    !(element.textContent ?? '').includes('```')
  )
    return `\`\`\`${element.firstElementChild!.className.replace(/^language-/, '')}\n${(element.textContent ?? '').replace(/\n$/, '')}\n\`\`\``;
  if (tag === 'blockquote' && plain)
    return [...element.children]
      .map(block)
      .join('\n\n')
      .split('\n')
      .map((row) => (row ? `> ${row}` : '>'))
      .join('\n');
  if (tag === 'ul' || tag === 'ol') return list(element) ?? raw(element);
  if (tag === 'table') return table(element) ?? raw(element);
  return raw(element);
}
export function toMarkdown(html: string): string {
  const holder = document.createElement('template');
  fill(holder, html);
  return [...holder.content.childNodes]
    .map((node) => (node instanceof Element ? block(node) : line(inline(node))))
    .filter(Boolean)
    .join('\n\n');
}
export const fromMarkdown = (text: string): string => String(marked.parse(text)).trim();
