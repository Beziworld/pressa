import sanitizeHtml from 'sanitize-html';

const COMMON = ['class', 'id', 'title', 'lang', 'dir', 'role', 'hidden', 'aria-*'];
/**
 * HTML of a packaged plugin. Without the right to scripts it may hold forms and pictures, but
 * nothing that runs. A form may be sent only to the page it stands on or to an address of the
 * same plugin, so it cannot act on the rest of the site or carry data away.
 */
export const safeHtml = (html: string, slug = ''): string =>
  sanitizeHtml(html, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'img',
      'figure',
      'figcaption',
      'video',
      'audio',
      'source',
      'track',
      'h1',
      'h2',
      'del',
      'ins',
      'details',
      'summary',
      'picture',
      'form',
      'input',
      'button',
      'select',
      'option',
      'optgroup',
      'textarea',
      'label',
      'fieldset',
      'legend',
      'output',
      'progress',
      'meter',
      'datalist',
    ],
    allowedAttributes: {
      span: ['data-use', 'data-part', 'data-argument'],
      '*': COMMON,
      a: ['href', 'name', 'target', 'rel', 'download'],
      img: ['src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding'],
      video: ['src', 'controls', 'poster', 'width', 'height', 'preload'],
      audio: ['src', 'controls', 'preload'],
      source: ['src', 'type', 'srcset', 'media'],
      track: ['src', 'kind', 'srclang', 'label', 'default'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan', 'scope'],
      ol: ['start', 'type'],
      details: ['open'],
      time: ['datetime'],
      form: ['method', 'enctype', 'action'],
      label: ['for'],
      button: ['type', 'name', 'value', 'disabled'],
      option: ['value', 'selected', 'disabled'],
      optgroup: ['label'],
      select: ['name', 'multiple', 'required', 'disabled', 'size'],
      input: [
        'tabindex',
        'type',
        'name',
        'value',
        'placeholder',
        'required',
        'checked',
        'disabled',
        'readonly',
        'min',
        'max',
        'step',
        'pattern',
        'maxlength',
        'autocomplete',
        'multiple',
        'accept',
        'list',
      ],
      textarea: ['name', 'rows', 'cols', 'placeholder', 'required', 'disabled', 'readonly', 'maxlength'],
      progress: ['value', 'max'],
      meter: ['value', 'min', 'max', 'low', 'high', 'optimum'],
      fieldset: ['disabled'],
    },
    // An attribute such as `hidden` means something without a value too, and the sieve would drop it.
    ...({ nonBooleanAttributes: [], allowedEmptyAttributes: ['alt', 'hidden', 'value'] } as object),
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
    transformTags: {
      // The only live parts a plugin may place are its own.
      span: (tagName, { 'data-use': use, 'data-part': part, 'data-argument': argument, ...attribs }) => ({
        tagName,
        attribs:
          use === 'live' && slug && part?.startsWith(`${slug}/`)
            ? { ...attribs, 'data-use': use, 'data-part': part, ...(argument ? { 'data-argument': argument } : {}) }
            : attribs,
      }),
      form: (tagName, { action, ...attribs }) => ({
        tagName,
        attribs: slug && action?.startsWith(`/pressa/${slug}/`) && /^[\w/-]+$/.test(action) ? { ...attribs, action } : attribs,
      }),
      a: (tagName, attribs) => ({ tagName, attribs: attribs.target === '_blank' ? { ...attribs, rel: 'noopener' } : attribs }),
    },
  });
