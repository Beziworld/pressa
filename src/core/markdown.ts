import { parseDocument } from 'htmlparser2';
import { authorsOf } from './authors.ts';
import { openPart } from './closed.ts';
import { language, own } from './i18n.ts';
import { option } from './options.ts';
import { meta, permalink, type Post } from './posts.ts';
import { contentHtml, isHidden, siteUrl } from './render.ts';
import { postTexts } from './seo/head.ts';
import { seoSettings } from './seo/settings.ts';

type Part = ReturnType<typeof parseDocument>['children'][number];
type Element = Extract<Part, { attribs: Record<string, string> }>;
const isElement = (part: Part): part is Element => 'attribs' in part;
/** Parts that people do not see or that are only an ornament. */
const isSilent = ({ name, attribs }: Element): boolean => SILENT.has(name) || 'hidden' in attribs || attribs['aria-hidden'] === 'true';

/** Parts that say nothing when they are read as a text. */
const SILENT = new Set(['script', 'style', 'template', 'noscript', 'svg', 'form', 'button', 'input', 'select', 'textarea', 'nav', 'head']);
const INLINE = new Set(
  'a abbr b bdi bdo br cite code data del dfn em i img ins kbd label mark math q s samp small span strong sub sup time u var wbr'.split(
    ' ',
  ),
);
const plainText = (part: Part): string =>
  isElement(part) ? (isSilent(part) ? '' : part.children.map(plainText).join('')) : part.type === 'text' ? part.data : '';
/** Signs with a meaning in Markdown stand in a text as themselves. */
const safe = (text: string): string => text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<]/g, '\\$&');
const atStart = (line: string): string =>
  line.replace(/^(\s*)([#>+-]|\d+[.)])(?=\s|$)/, (_, space: string, mark: string) => `${space}\\${mark}`);
const address = (value: string | undefined): string => {
  const text = (value ?? '').trim();
  if (/^(javascript|data):/i.test(text)) return '';
  return (/^\/(?!\/)/.test(text) ? siteUrl(text) : text).replace(/[()\s]/g, (sign) =>
    encodeURIComponent(sign).replace('(', '%28').replace(')', '%29'),
  );
};
/** A mark around words has to touch them, so spaces go outside of it. */
const around = (mark: string, text: string): string => {
  const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return words ? `${before}${mark}${words}${mark}${after}` : text;
};
/** Code may hold the very sign that closes it, so the fence is always one longer than any inside. */
const fence = (text: string, least: number): string =>
  '`'.repeat(Math.max(least, ...[...text.matchAll(/`+/g)].map((match) => match[0].length + 1)));

function words(parts: Part[]): string {
  return parts
    .map((part): string => {
      if (!isElement(part)) return part.type === 'text' ? safe(part.data) : '';
      if (isSilent(part)) return '';
      const { name, attribs, children } = part;
      if (name === 'br') return '  \n';
      if (name === 'img') return attribs.alt && address(attribs.src) ? `![${safe(attribs.alt)}](${address(attribs.src)})` : '';
      if (name === 'code' || name === 'kbd' || name === 'samp') {
        const text = plainText(part);
        const mark = fence(text, 1);
        return text ? `${mark}${/^`|`$/.test(text) ? ` ${text} ` : text}${mark}` : '';
      }
      if (name === 'math')
        return safe(
          plainText(
            children.flatMap((one) => (isElement(one) ? one.children : [])).find((one) => isElement(one) && one.name === 'annotation') ??
              part,
          ),
        );
      const text = words(children);
      if (name === 'strong' || name === 'b') return around('**', text);
      if (name === 'em' || name === 'i' || name === 'cite') return around('*', text);
      if (name === 'del' || name === 's') return around('~~', text);
      if (name === 'a') {
        const target = address(attribs.href);
        return target && !target.startsWith('#') && text.trim() ? `[${text.trim()}](${target})` : text;
      }
      return text;
    })
    .join('');
}
const tidy = (text: string): string =>
  text
    .split('\n')
    .map((line, index, all) => atStart(index < all.length - 1 && line.endsWith('  ') ? `${line.trim()}  ` : line.trim()))
    .join('\n')
    .trim();
const indented = (text: string, by: string): string => text.replace(/\n(?=[^\n])/g, `\n${by}`);

function list(node: Element, ordered: boolean): string {
  let number = Number(node.attribs.start ?? 1) || 1;
  return node.children
    .filter((part): part is Element => isElement(part) && part.name === 'li')
    .map((item) => {
      const mark = ordered ? `${number++}. ` : '- ';
      // Items stand close together, also when each of them holds a paragraph.
      const text = blocks(item.children).join(
        item.children.some((part) => isElement(part) && ['ul', 'ol'].includes(part.name)) ? '\n' : '\n\n',
      );
      return mark + indented(text, ' '.repeat(mark.length));
    })
    .join('\n');
}
function table(node: Element): string {
  const rows: string[][] = [];
  const walk = (parts: Part[]): void => {
    for (const part of parts) {
      if (!isElement(part)) continue;
      if (part.name === 'tr')
        rows.push(
          part.children
            .filter((cell): cell is Element => isElement(cell) && (cell.name === 'td' || cell.name === 'th'))
            .map((cell) =>
              blocks(cell.children)
                .join(' ')
                .replace(/\s*\n\s*/g, ' ')
                .replace(/\|/g, '\\|'),
            ),
        );
      else walk(part.children);
    }
  };
  walk(node.children);
  const width = Math.max(0, ...rows.map((row) => row.length));
  if (!width) return '';
  const line = (row: string[]): string => `| ${Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ')} |`;
  return [line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
}
function block(node: Element): string[] {
  const { name, attribs, children } = node;
  if (isSilent(node)) return [];
  if (/^h[1-6]$/.test(name)) {
    const text = tidy(words(children)).replace(/\s*\n\s*/g, ' ');
    return text ? [`${'#'.repeat(Number(name[1]))} ${text}`] : [];
  }
  if (name === 'hr') return ['---'];
  if (name === 'pre') {
    const text = plainText(node).replace(/\n$/, '');
    const code = children.find((part): part is Element => isElement(part) && part.name === 'code');
    const mark = fence(text, 3);
    return [`${mark}${/language-([\w+#-]+)/.exec(`${attribs.class ?? ''} ${code?.attribs.class ?? ''}`)?.[1] ?? ''}\n${text}\n${mark}`];
  }
  if (name === 'ul' || name === 'ol') return [list(node, name === 'ol')].filter(Boolean);
  if (name === 'blockquote') {
    const text = blocks(children).join('\n\n');
    return text ? [text.replace(/^/gm, '> ').replace(/^> $/gm, '>')] : [];
  }
  if (name === 'table') return [table(node)].filter(Boolean);
  if (name === 'summary' || name === 'dt') {
    const text = tidy(words(children));
    return text ? [`**${text.replace(/\*\*/g, '')}**`] : [];
  }
  if (['iframe', 'video', 'audio'].includes(name)) {
    const source = attribs.src ?? children.filter(isElement).find((part) => part.name === 'source')?.attribs.src;
    const target = address(source);
    return target ? [`[${safe(attribs.title || attribs['aria-label'] || name)}](${target})`] : [];
  }
  return blocks(children);
}
/** Neighbouring words make one paragraph, and everything else stands on its own. */
function blocks(parts: Part[]): string[] {
  const found: string[] = [];
  let open: Part[] = [];
  const close = (): void => {
    const text = tidy(words(open));
    if (text) found.push(text);
    open = [];
  };
  // A link around a whole card holds blocks, and they are read one after another.
  const holdsBlocks = (part: Element): boolean =>
    part.name !== 'math' && part.children.some((child) => isElement(child) && (!INLINE.has(child.name) || holdsBlocks(child)));
  for (const part of parts) {
    if (!isElement(part)) {
      if (part.type === 'text') open.push(part);
    } else if (INLINE.has(part.name) && !holdsBlocks(part)) open.push(part);
    else {
      close();
      found.push(...block(part));
    }
  }
  close();
  return found;
}
/** Rewrites a page as Markdown, which programs read more easily and which is several times shorter. */
export const toMarkdown = (html: string): string => blocks(parseDocument(html).children).join('\n\n');

/** Whether a program asks for Markdown: by its header, or by the address, which also works behind a network that keeps one copy for all. */
export function wantsMarkdown(request: Request, url: URL): boolean {
  if (url.searchParams.get('format') === 'markdown') return true;
  const wish = (type: string): number => {
    const item = (request.headers.get('accept') ?? '').split(',').find((one) => one.split(';')[0].trim().toLowerCase() === type);
    if (item === undefined) return 0;
    const share = Number(/;\s*q=([\d.]+)/i.exec(item)?.[1] ?? 1);
    return Number.isFinite(share) ? share : 0;
  };
  const markdown = wish('text/markdown');
  return markdown > 0 && markdown >= wish('text/html');
}
/** Whether an entry has a Markdown version: the same ones that the guide for assistants may name. */
export async function hasMarkdown(post: Post): Promise<boolean> {
  if (isHidden() || option('ai_off') || !seoSettings().llms) return false;
  if (post.status !== 'publish' || post.password || (post.closed && !openPart(post.content))) return false;
  return !(await meta(post.id)).seo_noindex;
}
export async function markdownOf(post: Post): Promise<string> {
  const { description } = await postTexts(post, await meta(post.id));
  const authors = post.type === 'page' ? [] : await authorsOf(post);
  const facts: [string, string | string[] | null | undefined][] = [
    ['title', post.title],
    ['url', siteUrl(await permalink(post))],
    ['site', own(option('site_title'))],
    ['language', post.language || language()],
    ['description', description],
    ['authors', authors.map((author) => author.name)],
    ['published', post.published_at],
    ['updated', post.updated_at],
  ];
  // A value written as JSON is a correct value of YAML as well.
  const head = facts.filter(([, value]) => value?.length).map(([name, value]) => `${name}: ${JSON.stringify(value)}`);
  // The guest's view for everybody, so an answer never depends on who asks.
  return `---\n${head.join('\n')}\n---\n\n# ${safe(post.title)}\n\n${toMarkdown(await contentHtml(post, null))}\n`;
}
/** The answer for a program. One chosen by a header must not be kept by anything on the way, because the same address serves people. */
export const markdownResponse = async (post: Post, url: URL): Promise<Response> =>
  new Response(await markdownOf(post), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      Vary: 'Accept',
      'Cache-Control': url.searchParams.get('format') === 'markdown' ? 'public, max-age=300' : 'private, no-store',
      'X-Robots-Tag': 'noindex',
      Link: `<${siteUrl(await permalink(post))}>; rel="canonical"`,
    },
  });
