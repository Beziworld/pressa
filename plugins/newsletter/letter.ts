import { Parser } from 'htmlparser2';
import { escapeHtml } from '@/core/util';

/**
 * Turns the text of an entry into a letter. Mail programs read little of today's HTML: no scripts,
 * no forms, no style sheets in many of them. So every element gets its style on itself, columns
 * stand one under another, and what cannot work in a letter becomes a link to the page.
 */
export interface LetterLook {
  color: string;
  /** Address of the site, for links and pictures without one. */ site: string;
  /** Page where the letter can be read with everything. */ page: string;
  /** Words for films and other things that only work on a page. */ watch: string;
}
const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const STYLES: Record<string, string> = {
  p: 'margin:0 0 18px;font-size:17px;line-height:1.6',
  h1: 'margin:32px 0 14px;font-size:28px;line-height:1.25',
  h2: 'margin:32px 0 12px;font-size:23px;line-height:1.3',
  h3: 'margin:26px 0 10px;font-size:19px;line-height:1.35',
  h4: 'margin:22px 0 8px;font-size:17px;line-height:1.4',
  ul: 'margin:0 0 18px;padding:0 0 0 24px',
  ol: 'margin:0 0 18px;padding:0 0 0 24px',
  li: 'margin:0 0 8px;font-size:17px;line-height:1.6',
  blockquote: 'margin:0 0 18px;padding:4px 0 4px 18px;border-left:3px solid #c9ced8',
  figure: 'margin:0 0 20px',
  figcaption: 'margin:6px 0 0;font-size:14px;line-height:1.5;color:#5b6472',
  hr: 'margin:28px 0;border:0;border-top:1px solid #dfe3ea',
  table: 'width:100%;margin:0 0 20px;border-collapse:collapse',
  th: 'padding:8px 10px;border-bottom:2px solid #c9ced8;text-align:left;font-size:15px',
  td: 'padding:8px 10px;border-bottom:1px solid #dfe3ea;font-size:15px;vertical-align:top',
  pre: 'margin:0 0 18px;padding:14px;background:#f3f5f9;white-space:pre-wrap;word-break:break-word;font-size:14px',
  code: 'font-size:0.92em',
};
const KEPT = new Set([
  ...Object.keys(STYLES),
  'a',
  'img',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'sub',
  'sup',
  'br',
  'thead',
  'tbody',
  'tr',
  'small',
  'mark',
]);
/** Dropped together with everything inside. */
const GONE = new Set([
  'script',
  'style',
  'form',
  'button',
  'input',
  'select',
  'textarea',
  'svg',
  'noscript',
  'template',
  'nav',
  'object',
  'dialog',
  'head',
  'title',
]);
const PLAYED = new Set(['iframe', 'video', 'audio']);
const VOID = new Set(['br', 'img', 'hr']);

export function toLetter(html: string, look: LetterLook): string {
  let out = '';
  let gone = 0;
  let played = 0;
  const absolute = (address = ''): string => {
    try {
      const url = new URL(address, `${look.site}/`);
      return /^(https?|mailto|tel):$/.test(url.protocol) ? url.href : '';
    } catch {
      return '';
    }
  };
  const film = (address: string): void => {
    const url = absolute(address);
    out += `<p style="${STYLES.p}"><a href="${escapeHtml(url && !url.includes('/uploads/') ? url.replace(/^https:\/\/www\.youtube-nocookie\.com\/embed\/([\w-]+).*/, 'https://www.youtube.com/watch?v=$1').replace(/^https:\/\/player\.vimeo\.com\/video\/(\d+).*/, 'https://vimeo.com/$1') : look.page)}" style="color:${look.color};font-weight:bold">&#9654; ${escapeHtml(look.watch)}</a></p>`;
  };
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (gone) {
          if (GONE.has(name)) gone++;
          return;
        }
        if (GONE.has(name)) {
          gone++;
          return;
        }
        if (PLAYED.has(name)) {
          if (!played++) film(attributes.src ?? '');
          return;
        }
        if (played || !KEPT.has(name)) return;
        if (name === 'img') {
          const source = absolute(attributes.src);
          // Pictures of lists and icons are left out, and so is one without an address.
          if (!source || /^data:/.test(attributes.src ?? '')) return;
          const width = Math.min(560, Number(attributes.width) || 560);
          out += `<img src="${escapeHtml(source)}" alt="${escapeHtml(attributes.alt ?? '')}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0">`;
        } else if (name === 'a') {
          const target = absolute(attributes.href);
          const button = /\b(button|wp-block-button__link|block-button)\b/.test(attributes.class ?? '');
          out += target
            ? `<a href="${escapeHtml(target)}" style="${button ? `display:inline-block;margin:0 8px 14px 0;padding:12px 22px;background:${look.color};color:#ffffff;text-decoration:none;font-weight:bold;border-radius:6px` : `color:${look.color}`}">`
            : '<a>';
        } else
          out += `<${name}${STYLES[name] ? ` style="${STYLES[name]}"` : ''}${name === 'th' ? ' scope="col"' : ''}${/^(td|th)$/.test(name) && /^\d+$/.test(attributes.colspan ?? '') ? ` colspan="${attributes.colspan}"` : ''}>`;
      },
      ontext(text) {
        if (!gone && !played) out += escapeHtml(text);
      },
      onclosetag(name) {
        if (gone) {
          if (GONE.has(name)) gone--;
          return;
        }
        if (PLAYED.has(name)) {
          played = Math.max(0, played - 1);
          return;
        }
        if (!played && KEPT.has(name) && !VOID.has(name)) out += `</${name}>`;
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  // An empty paragraph left by something dropped would only make a hole.
  for (let before = ''; before !== out;) {
    before = out;
    out = out.replace(/<(p|li|ul|ol|figure|h\d|a|blockquote)( style="[^"]*")?>\s*<\/\1>/g, '');
  }
  return out.trim();
}
/** The same letter as plain text, in the order in which it is read aloud. */
export function toText(html: string): string {
  let out = '';
  const links: string[] = [];
  const lists: number[] = [];
  const line = (count = 1): void => {
    out = out.replace(/[ \t]+$/, '');
    while (!out.endsWith('\n'.repeat(count)) && out) out += '\n';
  };
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (/^(p|h\d|blockquote|figure|table|pre|ul|ol|div)$/.test(name)) line(lists.length ? 1 : 2);
        if (name === 'ul') lists.push(-1);
        else if (name === 'ol') lists.push(0);
        if (name === 'li') {
          line();
          const last = lists.length - 1;
          if (lists[last] >= 0) out += `${++lists[last]}. `;
          else out += '- ';
        }
        if (name === 'br' || name === 'tr') line();
        if (name === 'hr') {
          line(2);
          out += '---';
          line(2);
        }
        if (name === 'img' && attributes.alt) out += `[${attributes.alt}]`;
        if (name === 'a') links.push(attributes.href ?? '');
      },
      ontext(text) {
        const clean = text.replace(/\s+/g, ' ');
        out += /\s$/.test(out) || !out ? clean.replace(/^ /, '') : clean;
      },
      onclosetag(name) {
        if (name === 'a') {
          const link = links.pop();
          const shown = out.slice(-200);
          if (link && !shown.endsWith(link.replace(/^mailto:/, ''))) out += ` (${link.replace(/^mailto:/, '')})`;
        }
        if (name === 'ul' || name === 'ol') lists.pop();
        if (name === 'td' || name === 'th') out += '  ';
        if (/^(p|h\d|blockquote|figure|table|pre|ul|ol|div)$/.test(name)) line(lists.length ? 1 : 2);
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
/** The whole letter: a table for the frame, one column, a hidden line for the list of messages, and the way out at the end. */
export function frame({
  title,
  preview,
  body,
  footer,
  color,
  logo,
  site,
  language,
}: {
  title: string;
  preview: string;
  body: string;
  footer: string;
  color: string;
  logo: string;
  site: string;
  language: string;
}): string {
  const head = logo
    ? `<img src="${escapeHtml(logo)}" alt="${escapeHtml(site)}" height="44" style="display:block;height:44px;width:auto;border:0">`
    : `<strong style="font-size:19px;color:${color}">${escapeHtml(site)}</strong>`;
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(title)}</title><style>@media (prefers-color-scheme:dark){.nl-out{background:#14181f!important}.nl-in{background:#1d232d!important}.nl-in,.nl-in p,.nl-in li,.nl-in td,.nl-in h1,.nl-in h2,.nl-in h3,.nl-in h4{color:#eef1f6!important}.nl-foot,.nl-foot a{color:#aab3c2!important}}</style></head><body style="margin:0;padding:0"><div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;opacity:0">${escapeHtml(preview)}${'&#847;&zwnj;&nbsp;'.repeat(30)}</div><table role="presentation" class="nl-out" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f6;${FONT}"><tr><td align="center" style="padding:28px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:624px"><tr><td class="nl-in" style="padding:32px;background:#ffffff;color:#1b2433;border-radius:8px"><div style="margin:0 0 26px">${head}</div><div role="article" aria-label="${escapeHtml(title)}">${body}</div></td></tr><tr><td class="nl-foot" style="padding:22px 32px;color:#5b6472;font-size:13px;line-height:1.6">${footer}</td></tr></table></td></tr></table></body></html>`;
}
/** Links of a letter in order, and the letter with a mark in place of each, to be filled in for every reader. */
export function markLinks(html: string): { html: string; links: string[] } {
  const links: string[] = [];
  return {
    html: html.replace(/(<a\b[^>]*\shref=")(https?:[^"]+)(")/g, (_, start: string, address: string, end: string) => {
      const url = address.replaceAll('&amp;', '&');
      let at = links.indexOf(url);
      if (at < 0) at = links.push(url) - 1;
      return `${start}%%LINK${at}%%${end}`;
    }),
    links,
  };
}

/** What a mail program leaves of a letter, for looking at it before it goes. */
export const PROGRAMS: Record<string, { label: string; width: number; dark?: boolean; change: (html: string) => string }> = {
  gmail: { label: 'Gmail', width: 700, change: (html) => html },
  phone: { label: 'Gmail, iPhone', width: 375, change: (html) => html },
  dark: {
    label: 'Apple Mail',
    width: 700,
    dark: true,
    change: (html) => html.replace('@media (prefers-color-scheme:dark){', '@media all{'),
  },
  // Desktop Outlook draws letters with Word: no rounded corners, no largest width, no style sheet rules it does not know.
  outlook: {
    label: 'Outlook (Windows)',
    width: 700,
    change: (html) =>
      html
        .replace(/<style>[\s\S]*?<\/style>/, '')
        .replace(/border-radius:[^;"]+;?/g, '')
        .replace(/max-width:[^;"]+;?/g, '')
        .replace(/font-family:[^"]*?sans-serif/g, "font-family:'Calibri','Segoe UI',sans-serif"),
  },
  plain: {
    label: 'Gmail',
    width: 700,
    change: (html) =>
      html.replace(
        /<img\b([^>]*?)alt="([^"]*)"[^>]*>/g,
        (_, __, alt: string) => `<span style="display:block;padding:18px;border:1px solid #ccc;color:#666">${alt}</span>`,
      ),
  },
};
