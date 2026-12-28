import { escapeHtml } from '@/core/links';

/**
 * Pages made with Elementor, Divi and WPBakery. Each of them keeps a page in its own way, so their
 * elements first become HTML of the block editor of WordPress, which the usual conversion knows.
 */
export interface Building {
  /** Address and description of a picture by its number in the old library. */
  picture: (id: string) => { url: string; alt: string } | undefined;
  /** Block with a form by the number of its element. */
  form: (id: string) => string | undefined;
  missing: (name: string) => void;
}
/** Tells the conversion that paragraphs are already in place. */
export const READY = '<!-- wp:group -->';
const tag = (name: string, attributes: string, inside: string): string =>
  inside.trim() ? `<${name}${attributes}>${inside}</${name}>` : '';
const heading = (text: string, level: unknown = 'h2'): string =>
  tag(/^h[1-6]$/.test(String(level)) ? String(level) : 'h2', '', text.trim());
/** Texts typed without paragraphs get them. */
const prose = (html: string): string =>
  /<(p|ul|ol|h[1-6]|table|blockquote|div|figure|pre)\b/i.test(html)
    ? html
    : html
        .trim()
        .split(/\n\s*\n/)
        .filter((part) => part.trim())
        .map((part) => `<p>${part.trim().replace(/\n/g, '<br>')}</p>`)
        .join('\n');
const picture = (url: string, alt = '', link = '', caption = ''): string =>
  url
    ? `<figure class="wp-block-image">${link ? `<a href="${escapeHtml(link)}">` : ''}<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}">${link ? '</a>' : ''}${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`
    : '';
const button = (label: string, href: string): string =>
  label.trim() && href
    ? `<div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="${escapeHtml(href)}">${label}</a></div></div>`
    : '';
const film = (address: string): string =>
  !address
    ? ''
    : /\.(mp4|webm)(\?|$)/i.test(address)
      ? `<video src="${escapeHtml(address)}"></video>`
      : `<figure class="wp-block-embed">${escapeHtml(address)}</figure>`;
const fold = (title: string, inside: string): string => (title.trim() ? `<details><summary>${title}</summary>${inside}</details>` : inside);
const gallery = (pictures: { url: string; alt: string }[]): string =>
  pictures.length
    ? `<figure class="wp-block-gallery">${pictures.map((item) => `<figure><img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.alt)}"></figure>`).join('')}</figure>`
    : '';
const columns = (list: string[]): string => {
  const full = list.filter((item) => item.trim());
  return full.length > 1
    ? `<div class="wp-block-columns">${list.map((item) => `<div class="wp-block-column">${item}</div>`).join('')}</div>`
    : full.join('\n');
};
const list = (items: string[]): string =>
  tag(
    'ul',
    '',
    items
      .filter((item) => item.trim())
      .map((item) => `<li>${item}</li>`)
      .join(''),
  );

type Settings = Record<string, any>;
interface Element {
  id?: string;
  elType?: string;
  widgetType?: string;
  settings?: Settings | [];
  elements?: Element[];
}
/** Elementor keeps a page as a tree of sections, columns and widgets in JSON. */
export function fromElementor(source: string, building: Building): string {
  let tree: unknown;
  try {
    tree = JSON.parse(source);
  } catch {
    return '';
  }
  if (!Array.isArray(tree)) return '';
  const url = (value: any): string => (typeof value === 'string' ? value : typeof value?.url === 'string' ? value.url : '');
  const image = (value: any): { url: string; alt: string } => {
    const known = value?.id ? building.picture(String(value.id)) : undefined;
    return { url: url(value) || known?.url || '', alt: value?.alt || known?.alt || '' };
  };
  const text = (value: any): string => (typeof value === 'string' ? value : '');
  function widget(element: Element): string {
    const set = (Array.isArray(element.settings) ? {} : (element.settings ?? {})) as Settings;
    const kind = element.widgetType ?? '';
    const one = image(set.image);
    const more = button(text(set.button_text) || text(set.button) || text(set.link_text), url(set.link) || url(set.button_link));
    switch (kind.replace(/\.default$/, '')) {
      case 'heading':
      case 'theme-page-title':
        return heading(url(set.link) ? `<a href="${escapeHtml(url(set.link))}">${text(set.title)}</a>` : text(set.title), set.header_size);
      case 'text-editor':
        return prose(text(set.editor));
      case 'image':
        return picture(
          one.url,
          one.alt,
          set.link_to === 'custom' ? url(set.link) : '',
          set.caption_source === 'custom' ? text(set.caption) : '',
        );
      case 'button':
        return button(text(set.text), url(set.link) || '#');
      case 'video':
        return film(text(set.youtube_url) || text(set.vimeo_url) || url(set.hosted_url) || url(set.external_url));
      case 'image-gallery':
      case 'image-carousel':
      case 'gallery':
      case 'media-carousel':
        return gallery(
          (set.wp_gallery ?? set.carousel ?? set.gallery ?? (set.slides ?? []).map((item: any) => item.image) ?? [])
            .map(image)
            .filter((item: { url: string }) => item.url),
        );
      case 'icon-list':
        return list(
          (set.icon_list ?? []).map((item: any) =>
            url(item.link) ? `<a href="${escapeHtml(url(item.link))}">${text(item.text)}</a>` : text(item.text),
          ),
        );
      case 'accordion':
      case 'toggle':
      case 'tabs':
        return (set.tabs ?? []).map((item: any) => fold(text(item.tab_title), prose(text(item.tab_content)))).join('\n');
      case 'nested-accordion':
      case 'nested-tabs':
        return (set.items ?? set.tabs ?? [])
          .map((item: any, index: number) =>
            fold(text(item.item_title) || text(item.tab_title), walk(element.elements?.[index]?.elements ?? [])),
          )
          .join('\n');
      case 'icon-box':
      case 'image-box':
        return picture(one.url, one.alt) + heading(text(set.title_text), set.title_size ?? 'h3') + prose(text(set.description_text));
      case 'call-to-action':
      case 'flip-box':
        return (
          picture(image(set.bg_image ?? set.image).url, '') +
          heading(text(set.title) || text(set.title_text_a), 'h3') +
          prose(text(set.description) || text(set.description_text_b)) +
          more
        );
      case 'testimonial':
        return `<blockquote>${prose(text(set.testimonial_content))}<cite>${[text(set.testimonial_name), text(set.testimonial_job)].filter(Boolean).join(', ')}</cite></blockquote>`;
      case 'testimonial-carousel':
      case 'reviews':
        return (set.slides ?? [])
          .map(
            (item: any) =>
              `<blockquote>${prose(text(item.content))}<cite>${[text(item.name), text(item.title)].filter(Boolean).join(', ')}</cite></blockquote>`,
          )
          .join('\n');
      case 'slides':
        return (set.slides ?? [])
          .map((item: any) => heading(text(item.heading)) + prose(text(item.description)) + button(text(item.button_text), url(item.link)))
          .join('\n');
      case 'price-table':
        return (
          heading(text(set.heading), 'h3') +
          tag(
            'p',
            '',
            `<strong>${text(set.currency_symbol === 'custom' ? set.currency_symbol_custom : '')}${text(String(set.price ?? ''))}</strong> ${text(set.period)}`,
          ) +
          list((set.features_list ?? []).map((item: any) => text(item.item_text))) +
          more
        );
      case 'price-list':
        return list(
          (set.price_list ?? []).map(
            (item: any) => `<strong>${text(item.title)}</strong> ${text(item.item_description)} ${text(item.price)}`,
          ),
        );
      case 'counter':
        return tag(
          'p',
          '',
          `<strong>${text(set.prefix)}${text(String(set.ending_number ?? ''))}${text(set.suffix)}</strong> ${text(set.title)}`,
        );
      case 'progress':
        return tag('p', '', `${text(set.title)}: ${text(String(set.percent?.size ?? ''))}%`);
      case 'alert':
        return heading(text(set.alert_title), 'h4') + prose(text(set.alert_description));
      case 'blockquote':
        return `<blockquote>${prose(text(set.blockquote_content))}<cite>${text(set.author_name)}</cite></blockquote>`;
      case 'html':
        return text(set.html);
      case 'shortcode':
        return text(set.shortcode);
      case 'code-highlight':
        return tag('pre', '', escapeHtml(text(set.code)));
      case 'divider':
        return '<hr>';
      case 'spacer':
        return '';
      case 'menu-anchor':
        return '';
      case 'google_maps':
        return tag(
          'p',
          '',
          `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(text(set.address))}">${escapeHtml(text(set.address))}</a>`,
        );
      case 'social-icons':
        return `<div class="wp-block-social-links">${(set.social_icon_list ?? []).map((item: any) => `<a href="${escapeHtml(url(item.link))}"></a>`).join('')}</div>`;
      case 'form':
        return building.form(element.id ?? '') ?? '';
      case 'posts':
      case 'archive-posts':
      case 'portfolio':
        return `<!-- wp:latest-posts {"postsToShow":${Math.max(1, Math.min(24, Number(set.classic_posts_per_page ?? set.cards_posts_per_page) || 6))}} /-->`;
      case 'search-form':
        return '<!-- wp:search {} /-->';
      default: {
        building.missing(`elementor:${kind}`);
        // Words of an unknown widget are better kept without its looks than lost.
        return (
          heading(text(set.title) || text(set.heading), 'h3') +
          prose(text(set.editor) || text(set.content) || text(set.description) || text(set.text)) +
          (one.url ? picture(one.url, one.alt) : '')
        );
      }
    }
  }
  const painted = (element: Element): boolean => {
    const set = (element.settings ?? {}) as Settings;
    return !!(set.background_background || set.background_color || set.background_image?.url);
  };
  const walk = (elements: Element[], depth = 0): string =>
    elements
      .map((element) => {
        if (depth > 30) return '';
        if (element.elType === 'widget' || element.widgetType) return widget(element);
        const inside = element.elements ?? [];
        const beside =
          element.elType === 'section' ||
          (element.elType === 'container' &&
            !/^column/.test(String((element.settings as Settings | undefined)?.flex_direction ?? 'column')) &&
            inside.length > 1);
        const html = beside
          ? columns(
              inside.map((item) =>
                item.elType === 'column' || item.elType === 'container' ? walk(item.elements ?? [], depth + 1) : walk([item], depth + 1),
              ),
            )
          : walk(inside, depth + 1);
        return painted(element) && html.trim() ? `<div class="wp-block-group has-background">${html}</div>` : html;
      })
      .filter(Boolean)
      .join('\n');
  const html = walk(tree as Element[]);
  return html.trim() ? READY + html : '';
}

interface Code {
  name: string;
  data: Record<string, string>;
  children: (Code | string)[];
}
/** Nested short codes with one of the given beginnings as a tree; everything else stays text. */
export function codesOf(source: string, start: RegExp): (Code | string)[] {
  const root: Code = { name: '', data: {}, children: [] };
  const open: Code[] = [root];
  let at = 0;
  const text = (value: string): void => {
    if (value) open.at(-1)!.children.push(value);
  };
  for (const match of source.matchAll(/\[(\/?)([a-z][\w-]*)((?:\s+[\w-]+(?:=(?:"[^"]*"|'[^']*'|[^\s\]]+))?|\s+"[^"]*")*)\s*(\/?)\]/gi)) {
    if (!start.test(match[2])) continue;
    text(source.slice(at, match.index));
    at = match.index + match[0].length;
    if (match[1]) {
      const place = open.findLastIndex((item) => item.name === match[2]);
      if (place > 0) open.length = place;
      continue;
    }
    const node: Code = {
      name: match[2],
      data: Object.fromEntries(
        [...match[3].matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)'|([^\s\]]+))/g)].map((item) => [
          item[1],
          (item[2] ?? item[3] ?? item[4] ?? '')
            .replace(/``|&#8221;|&#8243;/g, '"')
            .replace(/%22/g, '"')
            .replace(/%91/g, '[')
            .replace(/%93/g, ']'),
        ]),
      ),
      children: [],
    };
    open.at(-1)!.children.push(node);
    // A code that is never closed holds nothing.
    if (!match[4] && source.indexOf(`[/${match[2]}]`, at) >= 0) open.push(node);
  }
  text(source.slice(at));
  return root.children;
}
type Render = (node: Code, inside: () => string) => string | null;
function build(nodes: (Code | string)[], render: Render, depth = 0): string {
  return nodes
    .map((node) =>
      typeof node === 'string'
        ? node
        : depth > 40
          ? ''
          : (render(node, () => build(node.children, render, depth + 1)) ?? build(node.children, render, depth + 1)),
    )
    .join('');
}
const inner = (node: Code): string => node.children.filter((item): item is string => typeof item === 'string').join('');
const branches = (node: Code, name: RegExp): Code[] =>
  node.children.filter((item): item is Code => typeof item !== 'string' && name.test(item.name));

export const isDivi = (source: string): boolean => /\[et_pb_(section|row|text)/.test(source);
export function fromDivi(source: string, building: Building): string {
  const render: Render = (node, inside) => {
    const { data } = node;
    const more = (): string => button(data.button_text ?? '', data.button_url ?? '');
    switch (node.name) {
      case 'et_pb_section': {
        const html = inside();
        return data.background_color || data.background_image ? `<div class="wp-block-group has-background">${html}</div>\n` : `${html}\n`;
      }
      case 'et_pb_row':
      case 'et_pb_row_inner':
        return columns(branches(node, /^et_pb_column/).map((item) => build(item.children, render)));
      case 'et_pb_text':
        return prose(inside());
      case 'et_pb_code':
      case 'et_pb_fullwidth_code':
        return inner(node);
      case 'et_pb_image':
      case 'et_pb_fullwidth_image':
        return picture(data.src ?? '', data.alt ?? '', data.url ?? '');
      case 'et_pb_button':
        return more();
      case 'et_pb_blurb':
        return (
          picture(data.image ?? '', data.alt ?? '') +
          heading(data.url ? `<a href="${escapeHtml(data.url)}">${data.title ?? ''}</a>` : (data.title ?? ''), data.header_level ?? 'h3') +
          prose(inside())
        );
      case 'et_pb_cta':
      case 'et_pb_fullwidth_header':
        return (
          heading(data.title ?? '') +
          prose([data.subhead, inside()].filter(Boolean).join('\n\n')) +
          more() +
          button(data.button_one_text ?? '', data.button_one_url ?? '')
        );
      case 'et_pb_slider':
      case 'et_pb_fullwidth_slider':
        return branches(node, /^et_pb_slide$/)
          .map(
            (item) =>
              picture(item.data.image ?? item.data.background_image ?? '') +
              heading(item.data.heading ?? '') +
              prose(build(item.children, render)) +
              button(item.data.button_text ?? '', item.data.button_link ?? ''),
          )
          .join('\n');
      case 'et_pb_accordion':
      case 'et_pb_tabs':
        return branches(node, /^et_pb_(accordion_item|tab)$/)
          .map((item) => fold(item.data.title ?? '', prose(build(item.children, render))))
          .join('\n');
      case 'et_pb_toggle':
        return fold(data.title ?? '', prose(inside()));
      case 'et_pb_testimonial':
        return `<blockquote>${prose(inside())}<cite>${[data.author, data.job_title, data.company_name].filter(Boolean).join(', ')}</cite></blockquote>`;
      case 'et_pb_gallery':
        return gallery((data.gallery_ids ?? '').split(',').flatMap((id) => building.picture(id.trim()) ?? []));
      case 'et_pb_video':
        return film(data.src ?? '');
      case 'et_pb_audio':
        return data.audio ? `<audio src="${escapeHtml(data.audio)}"></audio>` : '';
      case 'et_pb_number_counter':
        return tag('p', '', `<strong>${data.number ?? ''}${data.percent_sign === 'off' ? '' : '%'}</strong> ${data.title ?? ''}`);
      case 'et_pb_team_member':
        return (
          picture(data.image_url ?? '', data.name ?? '') +
          heading(data.name ?? '', 'h3') +
          tag('p', '', data.position ?? '') +
          prose(inside())
        );
      case 'et_pb_divider':
        return '<hr>';
      case 'et_pb_blog':
      case 'et_pb_portfolio':
        return `<!-- wp:latest-posts {"postsToShow":${Math.max(1, Math.min(24, Number(data.posts_number) || 6))}} /-->`;
      case 'et_pb_pricing_tables':
        return columns(
          branches(node, /^et_pb_pricing_table$/).map(
            (item) =>
              heading(item.data.title ?? '', 'h3') +
              tag('p', '', `<strong>${item.data.currency ?? ''}${item.data.sum ?? ''}</strong> ${item.data.per ?? ''}`) +
              list(
                build(item.children, render)
                  .split('\n')
                  .map((line) => line.replace(/^\s*[+-]\s*/, '')),
              ) +
              button(item.data.button_text ?? '', item.data.button_url ?? ''),
          ),
        );
      case 'et_pb_social_media_follow':
        return `<div class="wp-block-social-links">${branches(node, /network$/)
          .map((item) => `<a href="${escapeHtml(item.data.url ?? '')}"></a>`)
          .join('')}</div>`;
      case 'et_pb_column':
      case 'et_pb_column_inner':
        return null;
      default:
        building.missing(`divi:${node.name.replace('et_pb_', '')}`);
        return heading(data.title ?? '', 'h3') + prose(inside());
    }
  };
  return READY + build(codesOf(source, /^et_pb_/), render);
}

export const isBakery = (source: string): boolean => /\[vc_(row|column|section)/.test(source);
export function fromBakery(source: string, building: Building): string {
  /** An address with its title in one attribute: `url:https%3A%2F%2F…|title:…`. */
  const link = (value = ''): { url: string; title: string } => {
    const parts = Object.fromEntries(
      value.split('|').map((part) => {
        const at = part.indexOf(':');
        return [part.slice(0, at), part.slice(at + 1)];
      }),
    );
    const read = (text = ''): string => {
      try {
        return decodeURIComponent(text);
      } catch {
        return text;
      }
    };
    return { url: read(parts.url), title: read(parts.title) };
  };
  const render: Render = (node, inside) => {
    const { data } = node;
    switch (node.name) {
      case 'vc_section':
        return `${inside()}\n`;
      case 'vc_row':
      case 'vc_row_inner': {
        const html = columns(branches(node, /^vc_column(_inner)?$/).map((item) => build(item.children, render)));
        return /background(-color|-image)?:/.test(data.css ?? '') || data.parallax_image
          ? `<div class="wp-block-group has-background">${html}</div>\n`
          : `${html}\n`;
      }
      case 'vc_column_text':
        return prose(inside());
      case 'vc_custom_heading': {
        const kind = /tag:(h[1-6]|p|div)/.exec(data.font_container ?? '')?.[1] ?? 'h2';
        const words = data.link ? `<a href="${escapeHtml(link(data.link).url)}">${data.text ?? ''}</a>` : (data.text ?? '');
        return kind.startsWith('h') ? heading(words, kind) : tag('p', '', words);
      }
      case 'vc_single_image': {
        const known = building.picture(data.image ?? '');
        return picture(known?.url ?? data.custom_src ?? '', known?.alt ?? '', data.link && data.link !== '#' ? data.link : '');
      }
      case 'vc_gallery':
      case 'vc_images_carousel':
        return gallery((data.images ?? '').split(',').flatMap((id) => building.picture(id.trim()) ?? []));
      case 'vc_btn':
      case 'vc_button':
      case 'vc_button2':
        return button(data.title ?? '', data.link ? link(data.link).url || data.link : (data.href ?? '#'));
      case 'vc_cta':
        return heading(data.h2 ?? '') + prose(inside()) + button(data.btn_title ?? '', link(data.btn_link).url);
      case 'vc_video':
        return film(data.link ?? '');
      case 'vc_separator':
        return '<hr>';
      case 'vc_text_separator':
        return heading(data.title ?? '', 'h3');
      case 'vc_empty_space':
        return '';
      case 'vc_toggle':
        return fold(data.title ?? '', prose(inside()));
      case 'vc_tta_accordion':
      case 'vc_tta_tabs':
      case 'vc_tta_tour':
      case 'vc_accordion':
      case 'vc_tabs':
        return branches(node, /^vc_(tta_section|accordion_tab|tab)$/)
          .map((item) => fold(item.data.title ?? '', build(item.children, render)))
          .join('\n');
      case 'vc_raw_html':
      case 'vc_raw_js': {
        try {
          return node.name === 'vc_raw_js' ? '' : decodeURIComponent(Buffer.from(inner(node).trim(), 'base64').toString());
        } catch {
          return '';
        }
      }
      case 'vc_message':
        return prose(inside());
      case 'vc_basic_grid':
      case 'vc_posts_grid':
        return `<!-- wp:latest-posts {"postsToShow":${Math.max(1, Math.min(24, Number(data.max_items) || 6))}} /-->`;
      case 'vc_column':
      case 'vc_column_inner':
      case 'vc_tta_section':
        return null;
      default:
        building.missing(`wpbakery:${node.name.replace('vc_', '')}`);
        return prose(inside());
    }
  };
  return READY + build(codesOf(source, /^vc_/), render);
}
