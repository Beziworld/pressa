import type { Maker } from './forms';
import { DomUtils, parseDocument } from 'htmlparser2';
import { embedSource } from '@/core/embed';
import { escapeHtml, safeUrl } from '@/core/links';

type Nodes = ReturnType<typeof parseDocument>['children'];
type Child = Nodes[number];
type Tag = Extract<Child, { attribs: Record<string, string> }>;

export interface Picture {
  url: string;
  alt: string;
  caption: string;
}
export interface Context {
  /** Pictures of a gallery: those with the given numbers, or all that belong to the entry. */
  pictures: (ids: string[]) => Picture[];
  /** Identifier a form of the old site has here. */
  form?: (id: string, title: string, maker: Maker) => string | undefined;
  /** Told about elements that have no counterpart. */
  missing: (name: string) => void;
}
const NOBODY: Context = { pictures: () => [], missing: () => undefined };

const isTag = (node: Child): node is Tag => 'attribs' in node;
const classes = (tag: Tag): string[] => (tag.attribs.class ?? '').split(/\s+/).filter(Boolean);
const has = (tag: Tag, name: string): boolean => classes(tag).includes(name);
const find = (tag: Tag, test: (item: Tag) => boolean): Tag | null =>
  DomUtils.findOne((item) => test(item as Tag), tag.children, true) as Tag | null;
const every = (tag: Tag, name: string): Tag[] => DomUtils.getElementsByTagName(name, tag.children, true) as Tag[];
const write = (name: string, attributes: Record<string, string | undefined>, content = ''): string =>
  `<${name}${Object.entries(attributes)
    .map(([key, value]) => (value === undefined ? '' : ` ${key}="${escapeHtml(value)}"`))
    .join('')}>${['img', 'br', 'hr'].includes(name) ? '' : `${content}</${name}>`}`;
const image = (tag: Tag): string => write('img', { src: tag.attribs.src ?? '', alt: tag.attribs.alt ?? '', loading: 'lazy' });
export const dynamic = (block: string, data: object): string =>
  write('div', { class: 'block-dynamic', 'data-block': block, 'data-attrs': JSON.stringify(data) });

/** Smileys and other pictures as big as a letter stay in the text. */
const small = (tag: Tag): boolean => /\b(wp-smiley|emoji)\b/.test(tag.attribs.class ?? '') || (Number(tag.attribs.height) || 99) <= 32;

/** Classes of the old editor that have a counterpart; the others mean nothing here. */
function looks(tag: Tag, own = ''): string | undefined {
  const names = classes(tag);
  const map: Record<string, string> = {
    alignwide: 'is-wide',
    alignfull: 'is-full',
    'has-text-align-center': 'align-center',
    'has-text-align-right': 'align-right',
    'has-small-font-size': 'size-sm',
    'has-large-font-size': 'size-lg',
    'has-x-large-font-size': 'size-xl',
    'has-huge-font-size': 'size-xl',
  };
  const kept = names.filter((name) => !/^(wp-|has-|is-|align|blocks-|size-|columns-|attachment|MsoNormal)/i.test(name));
  const style = tag.attribs.style ?? '';
  const aligned = /text-align:\s*(center|right)/.exec(style)?.[1];
  const width = own === 'block-image' ? Number(tag.attribs.width ?? every(tag, 'img')[0]?.attribs.width) || 0 : 0;
  const shape =
    own !== 'block-image'
      ? ''
      : names.includes('size-thumbnail') || (width && width <= 200)
        ? 'is-small'
        : names.includes('size-medium') || (width && width <= 400)
          ? 'is-medium'
          : '';
  const wrap =
    own !== 'block-image' || names.includes('alignwide')
      ? ''
      : names.includes('alignleft')
        ? 'wrap-left'
        : names.includes('alignright')
          ? 'wrap-right'
          : names.includes('aligncenter')
            ? 'align-center'
            : '';
  return (
    [...new Set([own, shape, wrap, ...names.map((name) => map[name]), aligned ? `align-${aligned}` : '', ...kept])]
      .filter(Boolean)
      .join(' ') || undefined
  );
}

const gallery = (pictures: { src: string; alt: string; caption?: string }[], columns: number, extra = ''): string =>
  pictures.length
    ? write(
        'div',
        { class: `block-gallery cols-${Math.max(2, Math.min(4, columns || 3))}${extra}` },
        pictures
          .map(({ src, alt, caption }) => {
            const picture = write('img', { src, alt, loading: 'lazy' });
            return caption ? write('figure', {}, picture + write('figcaption', {}, escapeHtml(caption))) : picture;
          })
          .join(''),
      )
    : '';

function convertTag(tag: Tag, context: Context): string {
  const inside = (): string => convertAll(tag.children, context);
  const captionOf = (): string => {
    const caption = find(tag, (item) => item.name === 'figcaption');
    return caption ? convertAll(caption.children, context) : '';
  };
  const filled = (html: string): string => (html.trim() ? html : '<p></p>');
  const film = (address: string): string =>
    write('figure', { class: 'embed' }, write('iframe', { src: address, title: 'Film', loading: 'lazy', allowfullscreen: '' }));

  // Made here a moment ago, before the paragraphs.
  if (tag.attribs['data-block'] || has(tag, 'block-gallery')) return DomUtils.getOuterHTML(tag);
  if (has(tag, 'wp-block-gallery') || has(tag, 'blocks-gallery-grid')) {
    const pictures = every(tag, 'img').map((item) => {
      let holder: Tag | null = item;
      while (holder && holder.name !== 'figure') holder = holder.parent as Tag | null;
      const words = holder && holder !== tag ? find(holder, (part) => part.name === 'figcaption') : null;
      return { src: item.attribs.src ?? '', alt: item.attribs.alt ?? '', caption: words ? DomUtils.textContent(words).trim() : '' };
    });
    const caption = tag.children.filter(isTag).find((item) => item.name === 'figcaption');
    return (
      gallery(
        pictures,
        Number(/columns-(\d)/.exec(tag.attribs.class ?? '')?.[1]),
        has(tag, 'alignwide') ? ' is-wide' : has(tag, 'alignfull') ? ' is-full' : '',
      ) + (caption ? write('p', { class: 'ink-muted size-sm' }, convertAll(caption.children, context)) : '')
    );
  }
  if (has(tag, 'wp-block-columns'))
    return write(
      'div',
      { class: looks(tag, 'block-columns') },
      tag.children
        .filter(isTag)
        .map((item) => write('div', { class: 'block-column' }, filled(convertAll(item.children, context))))
        .join(''),
    );
  if (has(tag, 'wp-block-cover')) {
    const picture = tag.children.filter(isTag).find((item) => item.name === 'img');
    const painted = [tag, ...tag.children.filter(isTag)]
      .map((item) => /background-image:\s*url\(["']?([^"')]+)/.exec(item.attribs.style ?? '')?.[1])
      .find(Boolean);
    const source = picture?.attribs.src ?? painted;
    const body = find(tag, (item) => has(item, 'wp-block-cover__inner-container'));
    const text = body
      ? convertAll(body.children, context)
      : convertAll(
          tag.children.filter((item) => item !== picture && !(isTag(item) && has(item, 'wp-block-cover__background'))),
          context,
        );
    return write(
      'section',
      { class: looks(tag, 'block-cover bg-dark dim-50') },
      (source ? write('img', { src: source, alt: picture?.attribs.alt ?? '', loading: 'lazy' }) : '') +
        write('div', { class: 'block-cover-inner' }, filled(text)),
    );
  }
  if (has(tag, 'wp-block-media-text')) {
    const picture = every(tag, 'img')[0];
    const body = find(tag, (item) => has(item, 'wp-block-media-text__content'));
    if (picture)
      return write(
        'div',
        { class: looks(tag, `block-media${has(tag, 'has-media-on-the-right') ? ' is-right' : ''}`) },
        image(picture) + write('div', {}, filled(body ? convertAll(body.children, context) : '')),
      );
  }
  if (has(tag, 'wp-block-buttons')) {
    const buttons = every(tag, 'a')
      .map((item) => button(item, context))
      .join('');
    return buttons ? write('div', { class: looks(tag, 'block-buttons') }, buttons) : '';
  }
  if (has(tag, 'wp-block-button')) {
    const link = every(tag, 'a')[0];
    return link ? write('div', { class: 'block-buttons' }, button(link, context)) : inside();
  }
  if (has(tag, 'wp-block-group')) {
    // A group without a background only holds blocks together, so its content stays on its own.
    return has(tag, 'has-background') ? write('section', { class: looks(tag, 'block-group bg-band pad-m') }, filled(inside())) : inside();
  }
  if (has(tag, 'wp-block-group__inner-container')) return inside();
  if (has(tag, 'wp-block-embed') || has(tag, 'wp-block-embed__wrapper')) {
    const address = every(tag, 'iframe')[0]?.attribs.src ?? /https?:\/\/\S+/.exec(DomUtils.textContent(tag))?.[0] ?? '';
    const player = embedSource(address);
    const caption = captionOf();
    if (!address) return inside();
    return (
      (player ? film(player) : write('p', {}, write('a', { href: address }, escapeHtml(address)))) +
      (caption ? write('p', { class: 'ink-muted size-sm' }, caption) : '')
    );
  }
  if (tag.name === 'iframe') {
    const player = embedSource(tag.attribs.src ?? '');
    return player ? film(player) : DomUtils.getOuterHTML(tag);
  }
  if (has(tag, 'wp-block-file')) {
    const link = every(tag, 'a')[0];
    return link
      ? write(
          'div',
          { class: 'block-file' },
          write('a', { href: link.attribs.href, download: '' }, escapeHtml(DomUtils.textContent(link).trim() || link.attribs.href)),
        )
      : '';
  }
  if (has(tag, 'wp-block-spacer')) return write('div', { class: 'block-spacer' });
  if (tag.name === 'video') {
    const source = tag.attribs.src ?? every(tag, 'source')[0]?.attribs.src;
    return source ? write('figure', { class: 'block-video' }, write('video', { src: source, controls: '', preload: 'metadata' })) : '';
  }
  if (tag.name === 'audio') {
    const source = tag.attribs.src ?? every(tag, 'source')[0]?.attribs.src;
    return safeUrl(source ?? '') ? dynamic('audio', { src: source }) : '';
  }
  if (tag.name === 'hr') return '<hr>';
  if (tag.name === 'details') {
    const summary = tag.children.filter(isTag).find((item) => item.name === 'summary');
    return write(
      'details',
      { class: 'block-details' },
      write('summary', {}, summary ? convertAll(summary.children, context) : '') +
        write(
          'div',
          { class: 'block-details-body' },
          filled(
            convertAll(
              tag.children.filter((item) => item !== summary),
              context,
            ),
          ),
        ),
    );
  }
  if (tag.name === 'figure' || (has(tag, 'wp-block-image') && tag.name === 'div')) {
    const table = every(tag, 'table')[0];
    const quote = every(tag, 'blockquote')[0];
    const player = every(tag, 'video')[0] ?? every(tag, 'audio')[0];
    const caption = captionOf();
    const below = caption ? write('p', { class: 'ink-muted size-sm' }, caption) : '';
    if (table) return DomUtils.getOuterHTML(table).replace(/ (class|style)="[^"]*"/g, '') + below;
    if (quote) return convertTag(quote, context);
    if (player?.name === 'audio') {
      const source = player.attribs.src ?? every(player, 'source')[0]?.attribs.src;
      return safeUrl(source ?? '')
        ? dynamic('audio', { src: source, caption: DomUtils.textContent(find(tag, (item) => item.name === 'figcaption') ?? []).trim() })
        : '';
    }
    if (player) return convertTag(player, context) + below;
    const picture = every(tag, 'img')[0];
    if (!picture) return inside();
    const link = every(tag, 'a').find((item) => every(item, 'img').length);
    const inner = image(picture);
    const frame = tag.name === 'div' ? (every(tag, 'figure')[0] ?? tag) : tag;
    return write(
      'figure',
      { class: looks(frame, 'block-image') },
      (link?.attribs.href ? write('a', { href: link.attribs.href }, inner) : inner) + write('figcaption', {}, caption),
    );
  }
  if (tag.name === 'blockquote' || tag.name === 'cite') {
    const body = inside();
    return tag.name === 'cite' ? write('p', { class: 'ink-muted' }, body) : write('blockquote', { class: looks(tag) }, filled(body));
  }
  if (tag.name === 'p' && every(tag, 'img').some((item) => !small(item))) {
    // A picture is a block of its own here, so it leaves the paragraph it was typed into.
    const loose = (item: Child): boolean =>
      isTag(item) &&
      ((item.name === 'img' && !small(item)) ||
        (item.name === 'a' && every(item, 'img').some((inner) => !small(inner)) && !DomUtils.textContent(item).trim()));
    if (tag.children.some(loose)) {
      let html = '';
      let run: Child[] = [];
      const flush = (): void => {
        const words = convertAll(run, context).replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');
        if (words) html += write('p', { class: looks(tag) }, words);
        run = [];
      };
      for (const item of tag.children) {
        if (!loose(item)) {
          run.push(item);
          continue;
        }
        flush();
        const link = (item as Tag).name === 'a' ? (item as Tag).attribs.href : undefined;
        for (const picture of link !== undefined || (item as Tag).name === 'a' ? every(item as Tag, 'img') : [item as Tag])
          html += write(
            'figure',
            { class: looks(picture, 'block-image') },
            (link ? write('a', { href: link }, image(picture)) : image(picture)) + write('figcaption', {}),
          );
      }
      flush();
      return html;
    }
  }
  if (/^wp-block-(contact-form-7|wpforms|gravityforms|fluentfom)/.test(tag.attribs.class ?? '')) return inside();
  if (has(tag, 'wp-block-social-links')) {
    const links = every(tag, 'a')
      .map((item) => item.attribs.href)
      .filter((href) => /^https?:/.test(href ?? ''));
    return links.length ? dynamic('social', { links: links.join('\n') }) : '';
  }
  if (has(tag, 'wp-block-verse')) return write('pre', {}, inside());
  if (['script', 'style', 'noscript'].includes(tag.name)) return '';
  const { style: _style, class: _class, id, 'data-id': _data, ...attributes } = tag.attribs;
  if (tag.name === 'img' || tag.name === 'br') return tag.name === 'br' ? '<br>' : image(tag);
  return write(tag.name, { ...attributes, ...(id && !/^(attachment_|block-)/.test(id) ? { id } : {}), class: looks(tag) }, inside());
}
const button = (link: Tag, context: Context): string =>
  write(
    'a',
    {
      class: `block-button${/is-style-outline/.test(`${(link.parent as Tag | null)?.attribs?.class ?? ''} ${link.attribs.class ?? ''}`) ? ' is-outline' : ''}`,
      href: link.attribs.href || '#',
      target: link.attribs.target === '_blank' ? '_blank' : undefined,
    },
    escapeHtml(DomUtils.textContent(link).trim()),
  );
const convertAll = (nodes: Child[], context: Context): string =>
  nodes
    .map((node) =>
      isTag(node)
        ? convertTag(node, context)
        : node.type === 'text'
          ? node.data
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/\u00a0/g, '&nbsp;')
          : '',
    )
    .join('');

/** Blocks of form plugins, by their namespace, with the short code each of them stands for. */
const BLOCKS: Record<string, [Maker, string]> = {
  wpforms: ['wpforms', 'wpforms'],
  gravityforms: ['gravity', 'gravityform'],
  fluentfom: ['fluent', 'fluentform'],
};
const makerOf = (code: string): Maker =>
  /^gravity/i.test(code) ? 'gravity' : /^fluent/i.test(code) ? 'fluent' : (code.toLowerCase() as Maker);

/** Blocks that hold no text of their own, only an instruction what to show. */
function instruction(name: string, data: Record<string, any>, context: Context): string {
  if (name === 'latest-posts' || name === 'query')
    return dynamic('posts', { count: Math.max(1, Math.min(24, Number(data.postsToShow ?? data.query?.perPage) || 3)) });
  if (name === 'search') return dynamic('search', {});
  if (name === 'categories' || name === 'tag-cloud') return dynamic('terms', { taxonomy: name === 'categories' ? 'category' : 'tag' });
  if (name === 'page-list') return dynamic('pages', { scope: 'all' });
  if (name === 'archives' || name === 'calendar') return dynamic('archives', {});
  if (name === 'latest-comments') return dynamic('comments', { count: Math.max(1, Math.min(20, Number(data.commentsToShow) || 5)) });
  const maker = BLOCKS[name.split('/')[0]];
  if (maker) {
    const id = String(data.formId ?? '').replace(/\W/g, '');
    const form = context.form?.(id, '', maker[0]);
    if (form) return dynamic('form', { form });
    context.missing(`[${maker[1]}]`);
    return dynamic('shortcode', { code: `[${maker[1]} id="${id}"]` });
  }
  if (!['more', 'nextpage', 'spacer', 'separator', 'site-title', 'page-break', 'group', 'column', 'columns'].includes(name))
    context.missing(`wp:${name}`);
  return '';
}

/** Short codes that came with WordPress itself. */
function shortcodes(source: string, context: Context): string {
  const read = (text: string): Record<string, string> =>
    Object.fromEntries(
      [...text.replace(/&#8221;|&#8243;|[”″]/g, '"').matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)'|(\S+))/g)].map((match) => [
        match[1].toLowerCase(),
        match[2] ?? match[3] ?? match[4],
      ]),
    );
  const place = (html: string): string => `\n\n${html}\n\n`;
  return source
    .replace(/\[(contact-form-7|wpforms|gravityforms?|fluentform)\b([^\]]*)\]/gi, (whole, code: string, text: string) => {
      const data = read(text);
      const form = context.form?.(data.id ?? '', data.title ?? '', makerOf(code));
      return form ? place(dynamic('form', { form })) : whole;
    })
    .replace(/\[caption([^\]]*)\]([\s\S]*?)\[\/caption\]/gi, (_, data: string, body: string) => {
      const picture = /^\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)([\s\S]*)$/i.exec(body);
      return picture
        ? place(
            `<figure class="${/^align(left|right|center)$/.test(read(data).align ?? '') ? read(data).align : ''}">${picture[1]}<figcaption>${(picture[2].trim() || read(data).caption) ?? ''}</figcaption></figure>`,
          )
        : body;
    })
    .replace(/\[gallery([^\]]*)\]/gi, (_, text: string) => {
      const data = read(text);
      return place(
        gallery(
          context
            .pictures(
              (data.ids ?? data.include ?? '')
                .split(',')
                .map((id) => id.trim())
                .filter(Boolean),
            )
            .map((item) => ({ src: item.url, alt: item.alt, caption: item.caption })),
          Number(data.columns),
        ),
      );
    })
    .replace(/\[embed[^\]]*\]([\s\S]*?)\[\/embed\]/gi, (_, address: string) =>
      place(`<figure class="wp-block-embed">${escapeHtml(address.trim())}</figure>`),
    )
    .replace(/\[(video|audio)([^\]]*)\](?:\s*\[\/\1\])?/gi, (_, kind: string, text: string) => {
      const data = read(text);
      const src = data.src ?? data.mp4 ?? data.webm ?? data.mp3 ?? data.ogg ?? data.wav;
      return safeUrl(src ?? '') ? place(`<${kind.toLowerCase()} src="${escapeHtml(src!)}"></${kind.toLowerCase()}>`) : '';
    });
}

const BLOCK =
  'address|article|aside|blockquote|details|div|dl|fieldset|figure|form|h[1-6]|header|hr|iframe|main|nav|ol|p|pre|section|table|ul|video|audio';
/** Makes paragraphs from blank lines, as the classic editor did when it showed a text. */
function paragraphs(source: string): string {
  const kept: string[] = [];
  // Inside of these elements a line break is a line break.
  const html = source.replace(
    /<(?:(pre|table|figure|ul|ol|form)\b|(div) class="block-(?:gallery|dynamic)[^"]*")[\s\S]*?<\/\1\2>/gi,
    (whole, name = 'div') =>
      /^(ul|ol|figure|table)$/i.test(name) && whole.slice(1).toLowerCase().includes(`<${name.toLowerCase()}`)
        ? whole
        : `\n\n\u0001${kept.push(whole) - 1}\u0001\n\n`,
  );
  const apart = html
    .replace(new RegExp(`\\s*(<(?:${BLOCK})\\b[^>]*>)`, 'gi'), '\n\n$1')
    .replace(new RegExp(`(</(?:${BLOCK})>|<hr\\b[^>]*>)\\s*`, 'gi'), '$1\n\n');
  return apart
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) =>
      /^\u0001\d+\u0001$/.test(part) || new RegExp(`^</?(?:${BLOCK}|li|dt|dd|t[dhr]|tbody|thead|summary)\\b`, 'i').test(part)
        ? part
        : `<p>${part.replace(/\n/g, '<br>')}</p>`,
    )
    .join('\n')
    .replace(/\u0001(\d+)\u0001/g, (_, index: string) => kept[Number(index)]);
}

/** Turns a text of WordPress, from the block editor or the classic one, into blocks that can be edited here. */
export function convert(source: string, context: Context = NOBODY): string {
  const text = source.replace(/\r\n?/g, '\n').replace(/\u0001/g, '');
  const modern = text.includes('<!-- wp:');
  // The inside of a list of entries is a pattern for each of them, not a text.
  const prepared = modern
    ? text
        .replace(/<!-- wp:query (\{[\s\S]*?\}) -->[\s\S]*?<!-- \/wp:query -->/g, (_, data: string) =>
          instruction('query', parse(data), context),
        )
        // Every link of a group of profiles is a block of its own, and only together they make a list.
        .replace(/<!-- wp:social-links[\s\S]*?<!-- \/wp:social-links -->/g, (group) => {
          const links = [...group.matchAll(/<!-- wp:social-link (\{[\s\S]*?\}) \/-->/g)]
            .map((match) => parse(match[1]).url)
            .filter((url) => typeof url === 'string' && /^(https?:)?\/\//.test(url));
          return links.length
            ? dynamic('social', { links: links.map((url) => url.replace(/^\/\//, 'https://')).join('\n') })
            : group.replace(/<!-- wp:social-link [\s\S]*?\/-->/g, '');
        })
        .replace(/<!-- wp:shortcode -->([\s\S]*?)<!-- \/wp:shortcode -->/g, (_, code: string) =>
          /^\s*\[(gallery|caption|embed|video|audio|contact-form-7|wpforms|gravityforms?|fluentform)\b/i.test(code)
            ? code
            : dynamic('shortcode', { code: code.trim() }),
        )
        .replace(/<!-- wp:([\w/-]+) (?:(\{[\s\S]*?\}) )?\/-->/g, (_, name: string, data: string) => instruction(name, parse(data), context))
    : text;
  const clean = shortcodes(prepared, context)
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  const html = convertAll(parseDocument(modern ? clean : paragraphs(clean)).children, context)
    .replace(/\n{2,}/g, '\n')
    .replace(/<p>(\s|&nbsp;|<br>)*<\/p>\n?/g, (whole) => (modern ? whole : ''));
  for (const [, name] of html
    .replace(/<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>/g, '')
    .matchAll(/\[([a-z][\w-]{2,40})(?:\s[^\]]*=[^\]]*)?\]/gi))
    context.missing(`[${name}]`);
  return html.trim();
}
/** Puts forms into a text brought before they were known. */
export const placeForms = (html: string, form: (id: string, maker: Maker) => string | undefined): string =>
  html.replace(
    /<div class="block-dynamic" data-block="shortcode" data-attrs="\{&quot;code&quot;:&quot;\[(contact-form-7|wpforms|gravityforms?|fluentform)\b([^\]]*)\]&quot;\}"><\/div>|<p>\s*\[(contact-form-7|wpforms|gravityforms?|fluentform)\b([^\]]*)\]\s*<\/p>/g,
    (whole, code?: string, first?: string, other?: string, second?: string) => {
      const slug = form(/\bid=(?:\\|&quot;|")*(\w+)/.exec(first ?? second ?? '')?.[1] ?? '', makerOf((code ?? other)!));
      return slug ? dynamic('form', { form: slug }) : whole;
    },
  );
const parse = (data?: string): Record<string, any> => {
  try {
    return data ? JSON.parse(data) : {};
  } catch {
    return {};
  }
};
