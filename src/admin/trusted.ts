/**
 * The one place where text becomes markup in the panel. Scripts are taken out here, so text that
 * reaches a screen as markup stays harmless. Browsers that know Trusted Types send libraries
 * through the same rules and report every place that goes around them.
 */
interface Rules {
  createHTML: (html: string) => string;
  createScriptURL?: (address: string) => string;
}
type Factory = { createPolicy: (name: string, rules: Rules) => Rules };
const plain: Rules = { createHTML: (html) => html };
const { trustedTypes } = globalThis as unknown as { trustedTypes?: Factory };
/** Used only for a document that never becomes a part of the page, where nothing runs. */
const make = trustedTypes?.createPolicy('pressa', plain) ?? plain;

const RUNS = /^[\s\u0000-\u001f]*(javascript|vbscript|data:text\/html)/i;
const LINKS = /^(href|src|action|formaction|xlink:href)$/i;
/** Reads markup into a template, without scripts and without attributes that run code. */
function harmless(html: string): HTMLTemplateElement {
  // A template keeps parts such as rows of a table that a page alone would throw away.
  const holder = document.implementation.createHTMLDocument('').createElement('template');
  holder.innerHTML = make.createHTML(html);
  const walk = (part: DocumentFragment): void => {
    for (const item of part.querySelectorAll('*')) {
      if (item.localName === 'template') walk((item as HTMLTemplateElement).content);
      if (item.localName === 'script') {
        // Data for the application travels in such a tag and never runs.
        if (!/^application\/(ld\+)?json$/i.test(item.getAttribute('type') ?? '')) item.remove();
        continue;
      }
      for (const { name, value } of [...item.attributes])
        if (/^on/i.test(name) || name === 'srcdoc' || (LINKS.test(name) && RUNS.test(value))) item.removeAttribute(name);
    }
  };
  walk(holder.content);
  return holder;
}
trustedTypes?.createPolicy('default', {
  createHTML: (html) => {
    if (!html.includes('<')) return html;
    const inside = harmless(html).innerHTML;
    return /^\s*<body/i.test(html) ? `<body>${inside}</body>` : inside;
  },
  createScriptURL: (address) => {
    if (new URL(address, location.href).origin !== location.origin) throw new TypeError('Scripts come from this site only.');
    return address;
  },
});

/** Reads a whole page or a part of one into a document of its own. */
export const readPage = (html: string): Document => new DOMParser().parseFromString(make.createHTML(html), 'text/html');
/** Fills an element with markup, without scripts and without attributes that run code. */
export function fill(node: Element, html: string): void {
  (node instanceof HTMLTemplateElement ? node.content : node).replaceChildren(document.importNode(harmless(html).content, true));
}
