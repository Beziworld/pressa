import { fill } from '../trusted.ts';
import { Extension, Mark, mergeAttributes, Node, type NodeViewRendererProps } from '@tiptap/core';
import { embedSource, frameSource } from '@/core/embed';
import { linkManner, relWords } from '@/core/link-words';
import { safeUrl } from '@/core/links';
import { INKS_OWN } from '@/core/swatches';
import { icon } from '@/icons';
import { at } from '../base';
import { t } from '../t';
import { isLanguage } from './marks';

export interface Media {
  id: number;
  label: string;
  url?: string;
  image?: string;
}
export interface Tools {
  pickMedia: (kind: string, many?: boolean) => Promise<Media[]>;
  preview: (name: string, attributes: Record<string, any>) => Promise<string>;
  describe: (name: string) => { label: string; icon: string };
}

/** Block styles are plain classes, so a theme can restyle them and the HTML stays portable. */
export const STYLES: Record<string, { prefix: string; values: string[] }> = {
  width: { prefix: 'is', values: ['wide', 'full'] },
  align: { prefix: 'align', values: ['center', 'right'] },
  size: { prefix: 'size', values: ['sm', 'lg', 'xl'] },
  ink: { prefix: 'ink', values: ['muted', 'accent', 'light', 'dark', ...INKS_OWN] },
  bg: { prefix: 'bg', values: ['band', 'accent', 'dark', 'sun', 'coral', 'mint', ...INKS_OWN] },
  pad: { prefix: 'pad', values: ['s', 'm', 'l'] },
  move: { prefix: 'move', values: ['fade', 'up', 'left', 'right', 'zoom'] },
};
const OWN =
  /^(is|align|size|ink|bg|pad|cols|ratio|dim|block|has|wrap|move|tablet|phone|wide)-|^(embed|is-current|gap-(?:none|s|l)|ProseMirror.*)$/;
/** What a block does differently on a tablet and a phone, such as `phone-align-center`, and where it is hidden. */
export const DEVICE_CLASS = /^(?:(?:tablet|phone)-(?:hide|(?:align|size|ink|bg|pad|width|height|cols|first|order)-[a-z0-9]+)|wide-hide)$/;
const flag = (prefix: string, values: string[], fallback: string | null) => ({
  default: fallback,
  parseHTML: (element: HTMLElement) => values.find((value) => element.classList.contains(`${prefix}-${value}`)) ?? fallback,
});
/** An attribute kept in a class such as `cols-3`; `name` is the attribute itself. */
const classed = (name: string, prefix: string, values: string[], fallback: string | null = null) => ({
  [name]: {
    ...flag(prefix, values, fallback),
    renderHTML: (attributes: Record<string, any>) => (attributes[name] ? { class: `${prefix}-${attributes[name]}` } : {}),
  },
});

/** Proportions of columns, named after the widths they give. The first two are older than the others. */
export const RATIOS = ['left', 'right', '3-1', '1-3', '3-2', '2-3', '1-2-1', '2-1-1', '1-1-2'];
/** Pictures on a button: those before the words and those after them. */
export const BUTTON_ICONS = ['arrow', 'external', 'download', 'phone', 'mail', 'calendar', 'cart', 'play'];

export const BLOCKS = [
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'blockquote',
  'codeBlock',
  'table',
  'image',
  'gallery',
  'video',
  'file',
  'embed',
  'columns',
  'column',
  'group',
  'cover',
  'mediaText',
  'buttons',
  'button',
  'callout',
  'faq',
  'howto',
  'timeline',
  'details',
  'spacer',
  'horizontalRule',
  'dynamic',
];

export const BlockStyles = Extension.create({
  name: 'blockStyles',
  addGlobalAttributes() {
    return [
      {
        types: BLOCKS,
        attributes: {
          ...Object.assign({}, ...Object.entries(STYLES).map(([name, { prefix, values }]) => classed(name, prefix, values))),
          on: {
            default: null,
            parseHTML: (element) => [...element.classList].filter((item) => DEVICE_CLASS.test(item)).join(' ') || null,
            renderHTML: (attributes) =>
              attributes.on
                ? {
                    class: String(attributes.on)
                      .split(' ')
                      .filter((item) => DEVICE_CLASS.test(item))
                      .join(' '),
                  }
                : {},
          },
          anchor: {
            default: null,
            parseHTML: (element) => element.id || null,
            renderHTML: (attributes) => (attributes.anchor ? { id: attributes.anchor } : {}),
          },
          extra: {
            default: null,
            parseHTML: (element) => [...element.classList].filter((item) => !OWN.test(item)).join(' ') || null,
            renderHTML: (attributes) => (attributes.extra ? { class: attributes.extra } : {}),
          },
          // For whom and when the block is shown; the server leaves it out for everybody else.
          when: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => element.dataset.when || null,
            renderHTML: (attributes) => (attributes.when ? { 'data-when': String(attributes.when) } : {}),
          },
        },
      },
      {
        // A name makes the block of a shared pattern a place that every use may fill in for itself.
        types: ['paragraph', 'heading', 'button', 'image'],
        attributes: {
          slot: {
            default: null,
            keepOnSplit: false,
            parseHTML: (element) => element.dataset.slot || null,
            renderHTML: (attributes) => (attributes.slot ? { 'data-slot': String(attributes.slot) } : {}),
          },
        },
      },
      {
        types: ['table'],
        attributes: {
          ...classed('sort', 'has', ['sort']),
          ...classed('cards', 'has', ['cards']),
          ...classed('chart', 'has-chart', ['bar', 'line', 'pie']),
        },
      },
    ];
  },
});

/** Colour of a part of a text. It uses the classes of the block colours, so a theme decides what they look like. */
export const TextColor = Mark.create({
  name: 'textColor',
  addAttributes: () => ({
    ink: {
      default: null,
      parseHTML: (element: HTMLElement) => STYLES.ink.values.find((value) => element.classList.contains(`ink-${value}`)) ?? null,
      renderHTML: (attributes) => (attributes.ink ? { class: `ink-${attributes.ink}` } : {}),
    },
  }),
  parseHTML: () => [
    {
      tag: 'span',
      getAttrs: (element) =>
        STYLES.ink.values.some((value) => (element as HTMLElement).classList.contains(`ink-${value}`)) ? null : false,
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});

/** Words a remark of the team is about. The number leads to the remark; visitors never get this mark. */
export const Remark = Mark.create({
  name: 'remark',
  inclusive: false,
  excludes: '',
  clearable: false,
  addAttributes: () => ({
    note: {
      default: null,
      parseHTML: (element: HTMLElement) => Number(element.dataset.note) || null,
      renderHTML: (attributes) => ({ 'data-note': String(Number(attributes.note) || '') }),
    },
  }),
  parseHTML: () => [{ tag: 'span[data-note]', consuming: false }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});

/** A name on a few words, which other pages and programs point at, such as the marks of an accessibility statement. */
export const Named = Mark.create({
  name: 'named',
  inclusive: false,
  clearable: false,
  addAttributes: () => ({
    id: {
      default: null,
      parseHTML: (element: HTMLElement) => element.id || null,
      renderHTML: (attributes) => (attributes.id ? { id: String(attributes.id) } : {}),
    },
  }),
  parseHTML: () => [{ tag: 'span[id]', consuming: false }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});

const media = (element: HTMLElement): HTMLImageElement | null =>
  element instanceof HTMLImageElement ? element : element.querySelector(':scope > img, :scope > a > img');
const picture = {
  src: { default: null, parseHTML: (element: HTMLElement) => media(element)?.getAttribute('src') ?? null, renderHTML: () => ({}) },
  alt: { default: '', parseHTML: (element: HTMLElement) => media(element)?.getAttribute('alt') ?? '', renderHTML: () => ({}) },
};
const img = (attributes: Record<string, any>): [string, Record<string, any>] => [
  'img',
  { src: String(attributes.src ?? ''), alt: String(attributes.alt ?? ''), loading: 'lazy' },
];
/** Attributes may come from the browser of another person, so their shape is not taken for granted. */
const pictures = (value: unknown): any[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);
/** Languages of subtitles; the name of a language is written in that language. */
export const languageName = (code: string): string => {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return code;
  }
};
const el = (tag: string, props: Record<string, any> = {}, ...children: (globalThis.Node | string)[]): HTMLElement => {
  const node = Object.assign(
    document.createElement(tag),
    typeof props.src === 'string'
      ? { ...props, src: at(String(props.src)) }
      : typeof props.href === 'string'
        ? { ...props, href: at(props.href) }
        : props,
  );
  node.append(...children);
  return node;
};
const dress = (node: HTMLElement, attributes: Record<string, any>): HTMLElement => {
  for (const [name, value] of Object.entries(attributes)) if (value !== null && value !== undefined) node.setAttribute(name, String(value));
  return node;
};

/** A view that is rebuilt whenever the attributes change and left alone while its text is edited. */
const view =
  (build: (props: NodeViewRendererProps) => { dom: HTMLElement; contentDOM?: HTMLElement }) => (props: NodeViewRendererProps) => {
    const { dom, contentDOM } = build(props);
    const before = JSON.stringify(props.node.attrs);
    return {
      dom,
      contentDOM,
      update: (next: typeof props.node) => next.type === props.node.type && JSON.stringify(next.attrs) === before,
      ignoreMutation: (mutation: { type: string; target: globalThis.Node }) =>
        mutation.type !== 'selection' && !(contentDOM && contentDOM.contains(mutation.target)),
      stopEvent: (event: Event) => !!(event.target as HTMLElement).closest?.('[data-ui]'),
    };
  };
/** Shown in place of media that has not been chosen yet. */
function chooser(
  props: NodeViewRendererProps,
  name: string,
  label: string,
  choose: () => Promise<Record<string, any> | null>,
): HTMLElement {
  const button = el('button', { type: 'button', className: 'primary', textContent: t('Wybierz z biblioteki') });
  button.onclick = async () => {
    const attributes = await choose();
    const position = props.getPos();
    if (attributes && typeof position === 'number')
      props.editor
        .chain()
        .command(({ tr }) => {
          for (const [key, value] of Object.entries(attributes)) tr.setNodeAttribute(position, key, value);
          return true;
        })
        .setNodeSelection(position)
        .run();
  };
  const box = el('div', { className: 'chooser', contentEditable: 'false' });
  box.dataset.ui = '';
  const title = el('p');
  fill(title, icon(name, 22));
  title.append(label);
  box.append(title, button);
  return box;
}

/** A footnote. The note is kept in the title, so it is not lost where nobody makes a list of notes, such as in a feed. */
export const Footnote = Node.create({
  name: 'footnote',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    text: { default: '', parseHTML: (element: HTMLElement) => element.getAttribute('title') ?? '', renderHTML: () => ({}) },
  }),
  parseHTML: () => [{ tag: 'sup.note' }],
  renderHTML: ({ node }) => ['sup', { class: 'note', title: String(node.attrs.text ?? '') }, '*'],
});

export function blockNodes(tools: Tools) {
  const one = async (kind: string): Promise<Record<string, any> | null> => {
    const [item] = await tools.pickMedia(kind);
    return item?.url ? { src: item.url, alt: item.label } : null;
  };
  const container = (name: string, className: string, tag = 'div', content = 'block+', attributes = {}) =>
    Node.create({
      name,
      group: 'block',
      content,
      defining: true,
      isolating: true,
      addAttributes: () => attributes,
      parseHTML: () => [{ tag: `${tag}.${className}` }],
      renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes({ class: className }, HTMLAttributes), 0],
    });
  const atom = (
    name: string,
    options: {
      attributes: Record<string, any>;
      parse: any[];
      html: (attributes: Record<string, any>, all: Record<string, any>) => any;
      view: (props: NodeViewRendererProps) => { dom: HTMLElement };
    },
  ) =>
    Node.create({
      name,
      group: 'block',
      atom: true,
      selectable: true,
      draggable: true,
      addAttributes: () => options.attributes,
      parseHTML: () => options.parse,
      renderHTML: ({ node, HTMLAttributes }) => options.html(node.attrs, HTMLAttributes),
      addNodeView: () => view(options.view),
    });
  const plain = (fallback: any, read: (element: HTMLElement) => any) => ({ default: fallback, parseHTML: read, renderHTML: () => ({}) });
  /** How the link of a block opens and what it says to search engines. */
  const manner = (link: (element: HTMLElement) => Element | null) => ({
    blank: plain(false, (element) => link(element)?.getAttribute('target') === '_blank'),
    rel: plain('', (element) => relWords(link(element)?.getAttribute('rel'))),
  });

  /** The words of a recording, for people who do not hear it and for search engines. */
  const spoken = plain('', (element) => [...element.querySelectorAll('.transcript p')].map((item) => item.textContent).join('\n\n'));
  const transcript = (text: unknown): any[] => {
    const parts = String(text ?? '')
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.length
      ? [['details', { class: 'transcript' }, ['summary', {}, t('Transkrypcja')], ...parts.map((part) => ['p', {}, part])]]
      : [];
  };
  return [
    Node.create({
      name: 'image',
      group: 'block',
      content: 'inline*',
      isolating: true,
      draggable: true,
      addAttributes: () => ({
        ...picture,
        href: plain(null, (element) => element.querySelector(':scope > a')?.getAttribute('href') ?? null),
        ...manner((element) => element.querySelector(':scope > a')),
        ...classed('zoom', 'has', ['zoom']),
        ...classed('shape', 'is', ['small', 'medium']),
        ...classed('wrap', 'wrap', ['left', 'right']),
      }),
      parseHTML: () => [
        {
          tag: 'figure:not(.embed):not(.block-video)',
          getAttrs: (element) => (media(element as HTMLElement) ? null : false),
          contentElement: (element: any) => element.querySelector('figcaption') ?? document.createElement('figcaption'),
        },
        { tag: 'img[src]' },
      ],
      renderHTML: ({ node, HTMLAttributes }) =>
        [
          'figure',
          mergeAttributes({ class: 'block-image' }, HTMLAttributes),
          ...(node.attrs.src
            ? [node.attrs.href ? ['a', { href: node.attrs.href, ...linkManner(node.attrs) }, img(node.attrs)] : img(node.attrs)]
            : []),
          ['figcaption', 0],
        ] as any,
      addNodeView: () =>
        view((props) => {
          const dom = dress(el('figure'), mergeAttributes({ class: 'block-image' }, props.HTMLAttributes));
          const contentDOM = el('figcaption');
          contentDOM.dataset.placeholder = t('Dodaj podpis');
          dom.append(
            props.node.attrs.src
              ? el('img', { src: props.node.attrs.src, alt: props.node.attrs.alt, draggable: false })
              : chooser(props, 'image', t('Obraz'), () => one('image/')),
            contentDOM,
          );
          return { dom, contentDOM };
        }),
    }),
    atom('gallery', {
      attributes: {
        images: plain([], (element) =>
          [...element.querySelectorAll('img')].map((image) => ({
            src: image.getAttribute('src'),
            alt: image.alt,
            caption: image.closest('figure')?.querySelector('figcaption')?.textContent ?? '',
          })),
        ),
        ...classed('cols', 'cols', ['2', '3', '4'], '3'),
        ...classed('look', 'is', ['slider', 'compare', 'logos', 'mosaic']),
        ...classed('zoom', 'has', ['zoom']),
      },
      parse: [{ tag: 'div.block-gallery' }],
      html: (attributes, all) => [
        'div',
        mergeAttributes({ class: 'block-gallery' }, all),
        ...pictures(attributes.images).map((item: any) =>
          item.caption ? ['figure', {}, img(item), ['figcaption', {}, String(item.caption)]] : img(item),
        ),
      ],
      view: (props) => {
        const dom = dress(el('div'), mergeAttributes({ class: 'block-gallery' }, props.HTMLAttributes));
        dom.append(
          ...pictures(props.node.attrs.images).map((item: any) => {
            const picture = el('img', { src: item.src, alt: item.alt, draggable: false });
            return item.caption ? el('figure', {}, picture, el('figcaption', { textContent: String(item.caption) })) : picture;
          }),
        );
        if (!pictures(props.node.attrs.images).length) {
          dom.classList.add('is-empty');
          dom.append(
            chooser(props, 'gallery', t('Galeria'), async () => {
              const items = await tools.pickMedia('image/', true);
              return items.length ? { images: items.filter((item) => item.url).map((item) => ({ src: item.url, alt: item.label })) } : null;
            }),
          );
        }
        return { dom };
      },
    }),
    atom('video', {
      attributes: {
        src: plain(null, (element) => element.querySelector('video')?.getAttribute('src') ?? null),
        poster: plain(null, (element) => element.querySelector('video')?.getAttribute('poster') || null),
        loop: plain(false, (element) => element.querySelector('video')?.hasAttribute('loop') ?? false),
        tracks: plain([], (element) =>
          [...element.querySelectorAll('track')].map((track) => ({
            src: track.getAttribute('src') ?? '',
            lang: track.getAttribute('srclang') ?? '',
          })),
        ),
        transcript: spoken,
      },
      parse: [{ tag: 'figure.block-video' }],
      html: (attributes, all) => [
        'figure',
        mergeAttributes({ class: 'block-video' }, all),
        ...(attributes.src
          ? [
              [
                'video',
                {
                  src: attributes.src,
                  controls: '',
                  preload: 'metadata',
                  ...(attributes.poster ? { poster: String(attributes.poster) } : {}),
                  ...(attributes.loop ? { loop: '' } : {}),
                },
                ...pictures(attributes.tracks).map((track, index) => [
                  'track',
                  {
                    kind: 'captions',
                    src: String(track.src ?? ''),
                    ...(isLanguage(track.lang) ? { srclang: track.lang } : {}),
                    label: isLanguage(track.lang) ? languageName(track.lang) : t('Napisy'),
                    ...(index ? {} : { default: '' }),
                  },
                ]),
              ],
            ]
          : []),
        ...transcript(attributes.transcript),
      ],
      view: (props) => ({
        dom: el(
          'figure',
          { className: 'block-video' },
          props.node.attrs.src
            ? el('video', {
                src: props.node.attrs.src,
                preload: 'metadata',
                ...(props.node.attrs.poster ? { poster: at(String(props.node.attrs.poster)) } : {}),
              })
            : chooser(props, 'video', t('Film z biblioteki'), () => one('video/')),
        ),
      }),
    }),
    atom('file', {
      attributes: {
        src: plain(null, (element) => element.querySelector('a')?.getAttribute('href') ?? null),
        alt: plain('', (element) => element.textContent),
      },
      parse: [{ tag: 'div.block-file' }],
      html: (attributes, all) => [
        'div',
        mergeAttributes({ class: 'block-file' }, all),
        ...(attributes.src ? [['a', { href: attributes.src, download: '' }, String(attributes.alt || t('Pobierz plik'))]] : []),
      ],
      view: (props) => ({
        dom: el(
          'div',
          { className: 'block-file' },
          props.node.attrs.src
            ? el('a', { textContent: props.node.attrs.alt || t('Pobierz plik') })
            : chooser(props, 'file', t('Plik do pobrania'), () => one('')),
        ),
      }),
    }),
    atom('embed', {
      attributes: { src: plain(null, (element) => element.querySelector('iframe')?.getAttribute('src') ?? null), transcript: spoken },
      parse: [{ tag: '.embed' }],
      html: (attributes, all) => [
        'figure',
        mergeAttributes({ class: 'embed' }, all),
        ...(frameSource(attributes.src)
          ? [['iframe', { src: frameSource(attributes.src), title: 'Film', loading: 'lazy', allowfullscreen: '' }]]
          : []),
        ...transcript(attributes.transcript),
      ],
      view: (props) => {
        // The address may come from the browser of another person, so it is checked before it becomes a frame.
        if (frameSource(props.node.attrs.src))
          return {
            dom: el('figure', { className: 'embed' }, el('iframe', { src: frameSource(props.node.attrs.src), title: t('Podgląd') })),
          };
        const input = el('input', { type: 'url', placeholder: 'https://www.youtube.com/watch?v=' }) as HTMLInputElement;
        input.setAttribute('aria-label', t('Adres filmu'));
        const box = chooser(props, 'video', t('Film z YouTube lub Vimeo'), async () => {
          const src = embedSource(input.value);
          if (!src) input.setCustomValidity(t('Podaj adres filmu z YouTube albo Vimeo.'));
          input.reportValidity();
          return src ? { src } : null;
        });
        input.oninput = () => input.setCustomValidity('');
        input.onkeydown = (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            box.querySelector('button')!.click();
          }
        };
        box.querySelector('button')!.textContent = t('Osadź film');
        box.querySelector('button')!.before(input);
        return { dom: el('figure', { className: 'embed' }, box) };
      },
    }),
    Node.create({
      name: 'column',
      content: 'block+',
      isolating: true,
      parseHTML: () => [{ tag: 'div.block-column' }],
      renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes({ class: 'block-column' }, HTMLAttributes), 0],
    }),
    container('columns', 'block-columns', 'div', 'column+', {
      ...classed('ratio', 'ratio', RATIOS),
      ...classed('gap', 'gap', ['none', 's', 'l']),
      ...classed('middle', 'is', ['centered']),
    }),
    container('group', 'block-group', 'section'),
    container('callout', 'block-callout', 'div', 'block+', classed('tone', 'is', ['warning', 'success'])),
    container('faq', 'block-faq', 'div', 'details+', classed('look', 'is', ['tabs'])),
    container('timeline', 'block-timeline', 'section'),
    Footnote,
    container('howto', 'block-howto', 'section'),
    Node.create({
      name: 'cover',
      group: 'block',
      content: 'block+',
      defining: true,
      isolating: true,
      addAttributes: () => ({ ...picture, ...classed('dim', 'dim', ['30', '50', '70']), ...classed('height', 'is', ['tall']) }),
      parseHTML: () => [{ tag: 'section.block-cover', contentElement: '.block-cover-inner' }],
      renderHTML: ({ node, HTMLAttributes }) =>
        [
          'section',
          mergeAttributes({ class: 'block-cover' }, HTMLAttributes),
          ...(node.attrs.src ? [img(node.attrs)] : []),
          ['div', { class: 'block-cover-inner' }, 0],
        ] as any,
    }),
    Node.create({
      name: 'mediaText',
      group: 'block',
      content: 'block+',
      defining: true,
      isolating: true,
      addAttributes: () => ({ ...picture, ...classed('side', 'is', ['right']) }),
      parseHTML: () => [{ tag: 'div.block-media', contentElement: (element: any) => element.querySelector(':scope > div') ?? element }],
      renderHTML: ({ node, HTMLAttributes }) =>
        ['div', mergeAttributes({ class: 'block-media' }, HTMLAttributes), ...(node.attrs.src ? [img(node.attrs)] : []), ['div', 0]] as any,
      addNodeView: () =>
        view((props) => {
          const contentDOM = el('div');
          const dom = dress(el('div'), mergeAttributes({ class: 'block-media' }, props.HTMLAttributes));
          dom.append(
            props.node.attrs.src
              ? el('img', { src: props.node.attrs.src, alt: props.node.attrs.alt, draggable: false })
              : chooser(props, 'image', t('Obraz obok tekstu'), () => one('image/')),
            contentDOM,
          );
          return { dom, contentDOM };
        }),
    }),
    container('buttons', 'block-buttons', 'div', 'button+'),
    Node.create({
      name: 'button',
      content: 'text*',
      marks: '',
      addAttributes: () => ({
        href: plain('', (element) => element.getAttribute('href') ?? ''),
        ...manner((element) => element),
        ...classed('look', 'is', ['outline']),
        ...classed('fill', 'is', ['stretched']),
        ...classed('icon', 'has-icon', BUTTON_ICONS),
      }),
      parseHTML: () => [{ tag: 'a.block-button', priority: 100 }],
      renderHTML: ({ node, HTMLAttributes }) => [
        'a',
        mergeAttributes(
          { class: 'block-button', href: safeUrl(String(node.attrs.href ?? '')) || '#', ...linkManner(node.attrs) },
          HTMLAttributes,
        ),
        0,
      ],
    }),
    Node.create({
      name: 'details',
      group: 'block',
      content: 'detailsSummary detailsBody',
      defining: true,
      isolating: true,
      parseHTML: () => [{ tag: 'details' }],
      renderHTML: ({ HTMLAttributes }) => ['details', mergeAttributes({ class: 'block-details' }, HTMLAttributes), 0],
      addNodeView: () =>
        view((props) => {
          const dom = dress(el('details', { open: true }), mergeAttributes({ class: 'block-details' }, props.HTMLAttributes));
          dom.addEventListener('toggle', () => {
            (dom as HTMLDetailsElement).open = true;
          });
          return { dom, contentDOM: dom };
        }),
      addKeyboardShortcuts() {
        return {
          Enter: () => {
            const { $from } = this.editor.state.selection;
            return $from.parent.type.name === 'detailsSummary' ? this.editor.commands.setTextSelection($from.after() + 2) : false;
          },
        };
      },
    }),
    Node.create({ name: 'detailsSummary', content: 'inline*', parseHTML: () => [{ tag: 'summary' }], renderHTML: () => ['summary', 0] }),
    Node.create({
      name: 'detailsBody',
      content: 'block+',
      parseHTML: () => [{ tag: 'div.block-details-body' }],
      renderHTML: () => ['div', { class: 'block-details-body' }, 0],
    }),
    atom('spacer', {
      attributes: classed('height', 'is', ['s', 'l']),
      parse: [{ tag: 'div.block-spacer' }],
      html: (_, all) => ['div', mergeAttributes({ class: 'block-spacer' }, all)],
      view: (props) => ({ dom: dress(el('div'), mergeAttributes({ class: 'block-spacer' }, props.HTMLAttributes)) }),
    }),
    atom('dynamic', {
      attributes: {
        block: plain('', (element) => element.dataset.block),
        data: plain({}, (element) => {
          try {
            return JSON.parse(element.dataset.attrs ?? '{}');
          } catch {
            return {};
          }
        }),
      },
      parse: [{ tag: 'div[data-block]' }],
      html: (attributes, all) => [
        'div',
        mergeAttributes({ class: 'block-dynamic', 'data-block': attributes.block, 'data-attrs': JSON.stringify(attributes.data) }, all),
      ],
      view: (props) => {
        const block = String(props.node.attrs.block ?? '');
        const data = props.node.attrs.data && typeof props.node.attrs.data === 'object' ? props.node.attrs.data : {};
        const dom = dress(el('div'), mergeAttributes({ class: 'block-dynamic' }, props.HTMLAttributes));
        const about = tools.describe(block);
        const body = el('div', { inert: true });
        const empty = el('p', { className: 'dynamic-empty' });
        fill(empty, icon(about.icon, 20));
        empty.append(about.label);
        body.append(empty);
        dom.append(body);
        void tools.preview(block, data).then((html) => {
          if (!html.trim()) return;
          fill(body, html);
          // Fields of a preview would take part in checking and sending the form of the entry.
          for (const field of body.querySelectorAll<HTMLInputElement>('input, select, textarea, button')) field.disabled = true;
        });
        return { dom };
      },
    }),
  ];
}
