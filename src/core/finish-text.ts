import hljs from 'highlight.js/lib/common';
import temml from 'temml';
import { chartHtml, dataOf, type ChartKind } from './chart.ts';
import { PANEL, t } from './i18n.ts';
import { decode } from './blocks.ts';
import { escapeHtml, plain, slugify } from './util.ts';

/**
 * The last touches of a text: numbers of footnotes, the table of contents, colours of code,
 * formulas, charts and tables for phones. Everything is done here, so a page needs no script
 * for it and a reader without styles still gets the whole text.
 */
export const TOC = '<nav data-toc="';
export function finishText(source: string): string {
  let html = source;
  if (html.includes('<pre'))
    html = html.replace(/<pre([^>]*)><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g, (whole, outer: string, inner: string, code: string) =>
      paint(whole, outer, inner, code),
    );
  // What stands in code is shown as it is, so the rest leaves it alone.
  const kept: string[] = [];
  const hide = (part: string): string => `\uE001${kept.push(part) - 1}\uE001`;
  html = html.replace(/<(pre|code|script|style|textarea|svg)\b[\s\S]*?<\/\1>/g, hide);
  if (/\\\(|\\\[/.test(html))
    html = html
      .replace(/\\\(([^<>]{1,2000}?)\\\)/g, (_, tex: string) => hide(formula(decode(tex), false)))
      .replace(/\\\[([^<>]{1,4000}?)\\\]/g, (_, tex: string) => hide(formula(decode(tex), true)));
  if (html.includes('<table'))
    html = html.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/g, (whole, attributes: string, body: string) =>
      dressTable(whole, attributes, body, hide),
    );
  if (/\bis-(?:slider|compare|tabs)\b/.test(html))
    html = html.replace(/<div class="([^"]*\bblock-(gallery|faq)\b[^"]*)"/g, (whole, classes: string, block: string) => {
      const look = /\bis-(slider|compare|tabs)\b/.exec(classes)?.[1];
      return !look || (look === 'tabs') !== (block === 'faq')
        ? whole
        : `${whole} data-use="${look}"${look === 'tabs' ? '' : ` data-words="${escapeHtml(JSON.stringify(look === 'slider' ? { before: t('Poprzednie zdjęcie'), after: t('Następne zdjęcie'), name: t('Karuzela zdjęć') } : { handle: t('Ile widać pierwszego zdjęcia') }))}"`}`;
    });
  if (/class="(?:transcript|block-file)\b|<track\b|title="Film"/.test(html)) html = placeWords(html);
  if (html.includes('class="note"')) html = footnotes(html);
  if (html.includes(TOC)) html = contents(html);
  return kept.length
    ? html.replace(/\uE001(\d+)\uE001/g, (_, index: string) =>
        kept[Number(index)].replace(/\uE001(\d+)\uE001/g, (__, inner: string) => kept[Number(inner)]),
      )
    : html;
}
/**
 * Words that the editor puts in by itself are stored in the language of the person who wrote.
 * Readers get them in the language of the page; words typed by hand stay as they are.
 */
function placeWords(html: string): string {
  const said = (text: string): boolean => PANEL.some((code) => t('Pobierz plik', undefined, code) === text);
  return html
    .replace(
      /(<details class="transcript[^>]*>\s*<summary>)[^<]*(<\/summary>)/g,
      (_, open: string, close: string) => `${open}${escapeHtml(t('Transkrypcja'))}${close}`,
    )
    .replace(/<track\b[^>]*>/g, (tag) =>
      PANEL.some((code) => tag.includes(` label="${escapeHtml(t('Napisy', undefined, code))}"`))
        ? tag.replace(/ label="[^"]*"/, ` label="${escapeHtml(t('Napisy'))}"`)
        : tag,
    )
    .replace(/(<iframe\b[^>]* title=")Film"/g, (_, open: string) => `${open}${escapeHtml(t('Film'))}"`)
    .replace(/(<div class="block-file[^>]*><a\b[^>]*>)([^<]*)(<\/a>)/g, (whole, open: string, text: string, close: string) =>
      said(text) ? `${open}${escapeHtml(t('Pobierz plik'))}${close}` : whole,
    );
}
const LANGUAGE = /\blanguage-([\w+#-]{1,20})/;
function paint(whole: string, outer: string, inner: string, code: string): string {
  const name = LANGUAGE.exec(inner)?.[1]?.toLowerCase();
  if (!name || !hljs.getLanguage(name) || /<span/.test(code)) return whole;
  try {
    return `<pre${outer} data-language="${escapeHtml(hljs.getLanguage(name)!.name ?? name)}"><code${inner}>${hljs.highlight(decode(code.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')), { language: name, ignoreIllegals: true }).value}</code></pre>`;
  } catch {
    return whole;
  }
}
/** A formula written in TeX becomes MathML, which browsers and screen readers know on their own. */
export function formula(tex: string, large: boolean): string {
  try {
    return temml.renderToString(tex, { displayMode: large, throwOnError: true, trust: false, maxSize: [20, 200], maxExpand: 200 });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

const CELL = /<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/g;
const KIND = /\bhas-chart-(bar|line|pie)\b/;
function dressTable(whole: string, attributes: string, body: string, hide: (part: string) => string): string {
  const classes = /class="([^"]*)"/.exec(attributes)?.[1] ?? '';
  const [sorts, cards, chart] = [
    /\bhas-sort\b/.test(classes),
    /\bhas-cards\b/.test(classes),
    KIND.exec(classes)?.[1] as ChartKind | undefined,
  ];
  if (!sorts && !cards && !chart) return whole;
  const rows = [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
    [...row.matchAll(CELL)].map(([, , , cell]) => plain(cell)),
  );
  const head = rows[0] ?? [];
  let table = whole;
  if (cards) {
    let line = -1;
    table = table.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/g, (row) => {
      line++;
      let at = -1;
      return line === 0 && /<th\b/.test(row)
        ? row.replace('<tr', '<tr class="is-head"')
        : row.replace(CELL, (cell, tag: string, own: string, inside: string) => {
            at++;
            return head[at] ? `<${tag}${own} data-label="${escapeHtml(head[at])}">${inside}</${tag}>` : cell;
          });
    });
  }
  if (sorts)
    table = `<div class="table-scroll" data-use="table" data-words="${escapeHtml(JSON.stringify({ up: t('rosnąco'), down: t('malejąco'), sort: t('Sortuj według: {name}', { name: '{name}' }) }))}">${table}</div>`;
  const data = chart ? dataOf(rows) : null;
  if (!chart || !data) return table;
  return `<figure class="block-chart">${hide(chartHtml(chart, data))}<details><summary>${escapeHtml(t('Pokaż dane w tabeli'))}</summary>${table}</details></figure>`;
}

/** Notes stand in the text as `<sup class="note" title="…">` and move to a list at the end, or to where the block for them is. */
function footnotes(html: string): string {
  const notes: string[] = [];
  const text = html.replace(/<sup\b([^>]*\bclass="note"[^>]*)>[\s\S]*?<\/sup>/g, (_, attributes: string) => {
    const note = decode(/\btitle="([^"]*)"/.exec(attributes)?.[1] ?? '').trim();
    if (!note) return '';
    // The same source quoted twice keeps one number.
    const known = notes.indexOf(note);
    const number = known >= 0 ? known + 1 : notes.push(note);
    return `<sup class="note"${known >= 0 ? '' : ` id="przypis-${number}"`}><a href="#zrodlo-${number}" role="doc-noteref" aria-label="${escapeHtml(t('Przypis {number}', { number }))}">${number}</a></sup>`;
  });
  if (!notes.length) return text;
  const linked = (note: string): string =>
    escapeHtml(note).replace(
      /https?:\/\/[^\s<]+[^\s<.,;)]/g,
      (address) => `<a href="${address}" rel="noopener">${address.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>`,
    );
  const list = `<section class="footnotes" role="doc-endnotes" aria-label="${escapeHtml(t('Przypisy'))}"><ol>${notes.map((note, index) => `<li id="zrodlo-${index + 1}">${linked(note)} <a href="#przypis-${index + 1}" role="doc-backlink" aria-label="${escapeHtml(t('Wróć do tekstu'))}">↩</a></li>`).join('')}</ol></section>`;
  const place = '<div data-notes=""></div>';
  return text.includes(place) ? text.replace(place, () => list) : `${text}${list}`;
}

/** Headings get addresses, and the block with contents a list of them. */
function contents(source: string): string {
  const used = new Set([...source.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
  const found: { level: number; id: string; text: string }[] = [];
  const html = source.replace(/<h([23])\b([^>]*)>([\s\S]*?)<\/h\1>/g, (whole, level: string, attributes: string, inside: string) => {
    const text = plain(inside.replace(/<sup class="note"[\s\S]*?<\/sup>/g, ''));
    if (!text) return whole;
    let id = /\sid="([^"]+)"/.exec(attributes)?.[1];
    if (!id) {
      const base = slugify(text).slice(0, 60) || 'sekcja';
      id = base;
      for (let number = 2; used.has(id); number++) id = `${base}-${number}`;
      used.add(id);
    }
    found.push({ level: Number(level), id, text });
    return / id="/.test(attributes) ? whole : `<h${level} id="${id}"${attributes}>${inside}</h${level}>`;
  });
  return html.replace(/<nav data-toc="([23])" data-title="([^"]*)"><\/nav>/g, (_, depth: string, title: string) => {
    const list = found.filter((item) => item.level <= Number(depth));
    if (list.length < 2) return '';
    let inside = '';
    let open = false;
    for (const [index, item] of list.entries()) {
      const link = `<a href="#${escapeHtml(item.id)}">${escapeHtml(item.text)}</a>`;
      if (item.level === 3 && index) {
        inside += `${open ? '' : '<ol>'}<li>${link}</li>`;
        open = true;
      } else {
        inside += `${open ? '</ol>' : ''}${index ? '</li>' : ''}<li>${link}`;
        open = false;
      }
    }
    return `<nav class="block-toc" aria-label="${title || escapeHtml(t('Spis treści'))}">${title ? `<p>${title}</p>` : ''}<ol>${inside}${open ? '</ol>' : ''}</li></ol></nav>`;
  });
}
