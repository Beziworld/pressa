import { all } from './db.ts';
import { t } from './i18n.ts';
import type { Media } from './media.ts';
import { escapeHtml, sizeText } from './util.ts';

/**
 * Touches for people who read a page in a browser: pictures that open large, a button that copies
 * code, and the kind and size of a file before it is downloaded. Feeds and letters do without them.
 */
const words = (values: Record<string, string>): string => escapeHtml(JSON.stringify(values));
/** Adds one more helper to a block that may have some already. */
const helped = (tag: string, name: string, more: string): string =>
  / data-use="/.test(tag)
    ? tag.replace(/ data-use="([^"]*)"/, (_, now: string) => ` data-use="${now} ${name}"${more}`)
    : tag.replace(/>$/, ` data-use="${name}"${more}>`);

export async function pageTouches(source: string): Promise<string> {
  let html = source;
  if (/\bhas-zoom\b/.test(html)) {
    const said = ` data-zoom="${words({ open: t('Powiększ zdjęcie'), close: t('Zamknij'), before: t('Poprzednie zdjęcie'), after: t('Następne zdjęcie') })}"`;
    html = html.replace(/<(?:figure|div)\b[^>]*\bclass="[^"]*\bblock-(?:image|gallery)\b[^"]*"[^>]*>/g, (tag) =>
      // Two pictures compared with a handle lie one on the other, so a click has another meaning there.
      /\bhas-zoom\b/.test(tag) && !/\bis-compare\b/.test(tag) ? helped(tag, 'zoom', said) : tag,
    );
  }
  if (html.includes('<pre'))
    html = html.replace(/<pre\b[^>]*>(?=<code\b)/g, (tag) =>
      helped(tag, 'copy', ` data-copy="${words({ copy: t('Kopiuj'), done: t('Skopiowano') })}"`),
    );
  return html.includes('class="block-file') ? fileFacts(html) : html;
}
/** Nobody should learn that a link is a film of two gigabytes after the click. */
async function fileFacts(html: string): Promise<string> {
  const LINK = /(<div class="block-file\b[^>]*><a\b[^>]*?\shref="\/uploads\/([\w./-]+)[^"]*"[^>]*>)([^<]*)(<\/a>)/g;
  const files = [...new Set([...html.matchAll(LINK)].map((match) => match[2]))].slice(0, 200);
  if (!files.length) return html;
  const sizes = new Map(
    (await all<Media>(`SELECT file, bytes FROM {media} WHERE file IN (${files.map(() => '?').join(', ')})`, ...files)).map((row) => [
      row.file,
      Number(row.bytes),
    ]),
  );
  return html.replace(LINK, (whole, open: string, file: string, text: string, close: string) => {
    const bytes = sizes.get(file);
    if (!bytes) return whole;
    const kind = /\.(\w{1,8})$/.exec(file)?.[1].toUpperCase();
    return `${open}${text} <small>${escapeHtml([kind, sizeText(bytes)].filter(Boolean).join(', '))}</small>${close}`;
  });
}
