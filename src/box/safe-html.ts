import sanitizeHtml from 'sanitize-html';

const COMMON = ['class', 'id', 'title', 'lang', 'dir', 'role', 'hidden', 'aria-*'];
/** HTML of a packaged plugin. Without the right to scripts it may hold forms and pictures, but nothing that runs. */
export const safeHtml = (html: string): string => sanitizeHtml(html, {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'figure', 'figcaption', 'video', 'audio', 'source', 'h1', 'h2', 'del', 'ins', 'details', 'summary', 'picture', 'form', 'input', 'button', 'select', 'option', 'optgroup', 'textarea', 'label', 'fieldset', 'legend', 'output', 'progress', 'meter', 'datalist'],
  allowedAttributes: {
    '*': COMMON, a: ['href', 'name', 'target', 'rel', 'download'], img: ['src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding'], video: ['src', 'controls', 'poster', 'width', 'height', 'preload'], audio: ['src', 'controls', 'preload'], source: ['src', 'type', 'srcset', 'media'],
    td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan', 'scope'], ol: ['start', 'type'], details: ['open'], time: ['datetime'], form: ['method', 'enctype'], label: ['for'], button: ['type', 'name', 'value', 'disabled'], option: ['value', 'selected', 'disabled'], optgroup: ['label'], select: ['name', 'multiple', 'required', 'disabled', 'size'],
    input: ['type', 'name', 'value', 'placeholder', 'required', 'checked', 'disabled', 'readonly', 'min', 'max', 'step', 'pattern', 'maxlength', 'autocomplete', 'multiple', 'accept', 'list'], textarea: ['name', 'rows', 'cols', 'placeholder', 'required', 'disabled', 'readonly', 'maxlength'], progress: ['value', 'max'], meter: ['value', 'min', 'max', 'low', 'high', 'optimum'], fieldset: ['disabled'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'], allowProtocolRelative: false,
  transformTags: { a: (tagName, attribs) => ({ tagName, attribs: attribs.target === '_blank' ? { ...attribs, rel: 'noopener' } : attribs }) },
});
