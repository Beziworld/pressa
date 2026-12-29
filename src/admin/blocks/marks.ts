import { Mark } from '@tiptap/core';
import { INKS_OWN } from '@/core/swatches';

/** Backgrounds of a highlight. Without one the browser and the theme decide what `mark` looks like. */
export const HIGHLIGHTS = ['coral', 'mint', 'accent', ...INKS_OWN];
const LANGUAGE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i;
/** Languages written from right to left; a fragment in one of them needs its own direction. */
const RIGHT_TO_LEFT = /^(?:ar|dv|fa|he|ku|ps|ug|ur|yi)\b/i;
export const isLanguage = (code: unknown): code is string => typeof code === 'string' && LANGUAGE.test(code);

/** Small letters above the line, as in m². A footnote is a `sup` too, but it is a block of its own kind. */
export const Superscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript superscript',
  parseHTML: () => [{ tag: 'sup', getAttrs: (element) => ((element as HTMLElement).classList.contains('note') ? false : null) }],
  renderHTML: () => ['sup', 0],
});
/** Small letters below the line, as in H₂O. */
export const Subscript = Mark.create({
  name: 'subscript',
  excludes: 'subscript superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: () => ['sub', 0],
});
/** Words marked as with a pen. */
export const Highlight = Mark.create({
  name: 'highlight',
  addAttributes: () => ({
    tone: {
      default: null,
      parseHTML: (element: HTMLElement) => HIGHLIGHTS.find((value) => element.classList.contains(`mark-${value}`)) ?? null,
      renderHTML: (attributes) => (HIGHLIGHTS.includes(attributes.tone) ? { class: `mark-${attributes.tone}` } : {}),
    },
  }),
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => ['mark', HTMLAttributes, 0],
});
/** Words in another language than the rest, so a screen reader says them right and a dictionary leaves them alone. */
export const Spoken = Mark.create({
  name: 'spoken',
  inclusive: false,
  clearable: false,
  addAttributes: () => ({
    lang: {
      default: null,
      parseHTML: (element: HTMLElement) => element.getAttribute('lang'),
      renderHTML: (attributes) =>
        isLanguage(attributes.lang) ? { lang: attributes.lang, ...(RIGHT_TO_LEFT.test(attributes.lang) ? { dir: 'rtl' } : {}) } : {},
    },
  }),
  parseHTML: () => [
    {
      tag: 'span[lang]',
      consuming: false,
      getAttrs: (element) => (isLanguage((element as HTMLElement).getAttribute('lang')) ? null : false),
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
});
