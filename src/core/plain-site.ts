import { readFile } from 'node:fs/promises';
import sanitizeHtml from 'sanitize-html';
import { tarFile } from './archive.ts';
import { all } from './db.ts';
import { localFile } from './file-store.ts';
import { homePath, directionOf, language, mainLanguage, own, siteLanguages, t, withLanguage } from './i18n.ts';
import type { Media } from './media.ts';
import { option } from './options.ts';
import { findPost, formatDate, permalink, type Post } from './posts.ts';
import { contentHtml } from './render.ts';
import { contentTypes } from './types.ts';
import { escapeHtml } from './util.ts';

/**
 * The published site as plain pages that any server, or a folder on a disk, can show without
 * Pressa: headings, texts, pictures and links, with no classes, scripts or settings of blocks.
 */
const TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'a',
  'ul',
  'ol',
  'li',
  'strong',
  'em',
  'b',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'br',
  'hr',
  'blockquote',
  'cite',
  'pre',
  'code',
  'kbd',
  'mark',
  'small',
  'table',
  'caption',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'figure',
  'figcaption',
  'img',
  'audio',
  'video',
  'source',
  'iframe',
  'details',
  'summary',
  'section',
  'article',
  'nav',
  'time',
  'dl',
  'dt',
  'dd',
  'abbr',
];
export function plainHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: TAGS,
    nonTextTags: ['script', 'style', 'form', 'button', 'select', 'textarea', 'template', 'noscript'],
    allowedAttributes: {
      '*': ['id', 'lang', 'dir'],
      a: ['href', 'hreflang'],
      img: ['src', 'alt', 'width', 'height'],
      th: ['colspan', 'rowspan', 'scope'],
      td: ['colspan', 'rowspan'],
      time: ['datetime'],
      ol: ['start'],
      audio: ['src', 'controls'],
      video: ['src', 'controls', 'poster'],
      source: ['src', 'type'],
      iframe: ['src', 'title', 'width', 'height'],
      abbr: ['title'],
      details: ['open'],
    },
    exclusiveFilter: (frame) =>
      ['p', 'section', 'article', 'nav', 'figcaption', 'ul'].includes(frame.tag) &&
      !frame.text.trim() &&
      !/img|audio|video|iframe|hr|br/.test(frame.mediaChildren?.join(' ') ?? ''),
  })
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}
const fileOf = (address: string): string => `${address.replace(/^\/+|\/+$/g, '')}/index.html`.replace(/^\//, '');
/** Address of one file as seen from another, so the pages work also when opened from a disk. */
export function relative(from: string, to: string): string {
  return '../'.repeat(from.split('/').length - 1) + to || './';
}
const CSS =
  'body{max-width:46rem;margin:0 auto;padding:1.5rem;font:1.1rem/1.6 system-ui,sans-serif;color:#1b1f2a}img,video,iframe{max-width:100%;height:auto}nav a{margin-right:1rem}table{border-collapse:collapse}th,td{padding:.4rem .8rem;border:1px solid #bbb;text-align:left}pre{overflow:auto;padding:1rem;background:#f3f4f7}blockquote{margin-inline:0;padding-left:1rem;border-left:3px solid #bbb}';

export interface PlainFile {
  name: string;
  data: Buffer;
}
/** Files of the plain site, one after another, so a large library does not have to fit in the memory. */
export async function* plainSite(): AsyncGenerator<PlainFile> {
  const types = contentTypes().map((type) => type.name);
  const rows = await all<{ id: number }>(
    `SELECT id FROM {posts} WHERE status = 'publish' AND type IN (${types.map(() => '?').join(', ')}) AND (password IS NULL OR password = '') AND closed = '' ORDER BY published_at DESC, id DESC`,
    ...types,
  );
  const list: { post: Post; address: string; file: string }[] = [];
  const front = option('front_page');
  for (const { id } of rows) {
    const post = (await findPost(id))!;
    const address = await withLanguage(post.language || mainLanguage(), true, () => permalink(post));
    list.push({ post, address, file: post.id === front ? 'index.html' : fileOf(address) });
  }
  const known = new Map<string, string>(list.map((item) => [item.address.replace(/\/+$/, ''), item.file]));
  const media = new Map(
    (await all<Media>("SELECT * FROM {media} WHERE trashed_at IS NULL AND (access IS NULL OR access = '')")).map((item) => [
      item.file,
      item,
    ]),
  );
  const used = new Set<string>();
  const site = own(option('site_title'));
  const homes = new Map(siteLanguages().map((code) => [code, code === mainLanguage() ? 'index.html' : `${code}/index.html`]));
  /** Points links and pictures at the files of the archive; an address that is not there stays whole. */
  const link = (html: string, from: string): string =>
    html.replace(/(\s(?:href|src|poster)=")(\/[^"]*)"/g, (whole, start: string, address: string) => {
      const [path, hash = ''] = address.split('#');
      const upload = /^\/uploads\/([^?]+)/.exec(path)?.[1];
      if (upload && media.has(decodeURI(upload))) {
        used.add(decodeURI(upload));
        return `${start}${relative(from, `uploads/${upload}`)}"`;
      }
      const file =
        path.replace(/\?.*$/, '').replace(/\/+$/, '') === homePath().replace(/\/+$/, '')
          ? homes.get(language())
          : known.get(path.replace(/\?.*$/, '').replace(/\/+$/, ''));
      return file ? `${start}${relative(from, file)}${hash && `#${hash}`}"` : whole;
    });
  const page = (file: string, title: string, about: string, body: string): PlainFile => {
    const pages = list
      .filter((item) => item.post.type === 'page' && !item.post.parent_id && (item.post.language || mainLanguage()) === language())
      .slice(0, 12);
    const nav = [
      `<a href="${relative(file, homes.get(language())!)}">${escapeHtml(site)}</a>`,
      ...pages
        .filter((item) => item.file !== 'index.html')
        .map((item) => `<a href="${relative(file, item.file)}">${escapeHtml(item.post.title)}</a>`),
    ].join('\n');
    return {
      name: file,
      data: Buffer.from(
        `<!doctype html>\n<html lang="${language()}" dir="${directionOf(language())}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(title === site ? site : `${title} - ${site}`)}</title>\n${about ? `<meta name="description" content="${escapeHtml(about)}">\n` : ''}<style>${CSS}</style>\n</head>\n<body>\n<nav>\n${nav}\n</nav>\n<main>\n${link(body, file)}\n</main>\n</body>\n</html>\n`,
      ),
    };
  };
  for (const { post, file } of list)
    yield await withLanguage(post.language || mainLanguage(), true, async () => {
      const picture = post.featured_id ? [...media.values()].find((item) => item.id === post.featured_id) : undefined;
      const date =
        post.type === 'page'
          ? ''
          : `<p><time datetime="${post.published_at ?? ''}">${escapeHtml(formatDate(post.published_at))}</time></p>\n`;
      return page(
        file,
        post.title,
        post.excerpt,
        `<h1>${escapeHtml(post.title)}</h1>\n${date}${picture ? `<p><img src="/uploads/${picture.file}" alt="${escapeHtml(picture.alt)}"></p>\n` : ''}${plainHtml(await contentHtml(post, null))}`,
      );
    });
  for (const [code, file] of homes) {
    if (list.some((item) => item.file === file)) continue;
    yield await withLanguage(code, true, async () =>
      page(
        file,
        site,
        own(option('tagline')),
        `<h1>${escapeHtml(site)}</h1>\n<h2>${escapeHtml(t('Wszystkie wpisy'))}</h2>\n<ul>\n${list
          .filter((item) => item.post.type === 'post' && (item.post.language || mainLanguage()) === code)
          .map((item) => `<li><a href="${item.address}">${escapeHtml(item.post.title)}</a></li>`)
          .join('\n')}\n</ul>`,
      ),
    );
  }
  for (const name of used) {
    const data = await readFile(await localFile(media.get(name)!)).catch(() => null);
    if (data) yield { name: `uploads/${name}`, data };
  }
}
/** The same files as a tar archive, piece by piece. */
export async function* plainArchive(): AsyncGenerator<Buffer> {
  for await (const file of plainSite()) yield tarFile([file]).subarray(0, -1024);
  yield Buffer.alloc(1024);
}
