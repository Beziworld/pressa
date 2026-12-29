import type { Param } from '@/core/db';
import { fold, words as wordsIn } from '@/core/seo/words';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { say } from './entry';

/** Lists of these plugins that visitors narrow and page through. The database does the choosing, so a list may hold any number of entries. */
export interface Condition {
  sql: string;
  params: Param[];
}
/** What the address of the page says under a name. */
export const asked = (name: string, most = 100): string => (currentVisit()?.url.searchParams.get(name) ?? '').trim().slice(0, most);
export const askedPage = (): number => Math.min(1e5, Math.max(1, Math.floor(Number(asked('strona'))) || 1));

/**
 * Forms of a word under which a database may keep it. SQLite takes `a` and `A` for the same
 * letter, but not `ł` and `Ł`, so words with such letters are looked for in the usual three ways.
 */
const formsOf = (word: string): string[] => {
  const low = word.toLowerCase();
  // eslint-disable-next-line no-control-regex -- The question is whether the word has only basic letters.
  return /^[\x00-\x7f]*$/.test(word) ? [word] : [...new Set([word, low, low.toUpperCase(), low[0].toUpperCase() + low.slice(1)])];
};
/**
 * Entries that have every word in the title, the excerpt, the text or one of the fields. Use it with
 * `open`, because it reads the text. A text with blocks meant for some people only is looked for
 * in the index, which holds what everybody may read; a match in the text itself would reveal the rest.
 */
export function withWords(words: string, fields: string[] = []): Condition[] {
  return words
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => {
      const likes = formsOf(word).map((form) => `%${form.replace(/[%_!]/g, '!$&')}%`);
      const any = (column: string): string => likes.map(() => `${column} LIKE ? ESCAPE '!'`).join(' OR ');
      const plain = fold(word);
      const indexed = wordsIn(plain).join() === plain;
      return {
        sql: `${any('p.title')} OR ${any('p.excerpt')} OR (p.content NOT LIKE '%data-when=%' AND (${any('p.content')}))${indexed ? ' OR p.id IN (SELECT post_id FROM {search_words} WHERE word LIKE ?)' : ''}${fields.length ? ` OR p.id IN (SELECT post_id FROM {field_facts} WHERE name IN (${fields.map(() => '?').join(', ')}) AND (${any('word')}))` : ''}`,
        params: [...likes, ...likes, ...likes, ...(indexed ? [`${plain}%`] : []), ...(fields.length ? [...fields, ...likes] : [])],
      };
    });
}
/** Links to the neighbouring pages of a list. What the visitor has chosen stays in the address. */
export function pagerHtml(page: number, pages: number): string {
  if (pages < 2) return '';
  const url = currentVisit()?.url;
  const link = (to: number): string => {
    const query = new URLSearchParams(url?.searchParams);
    if (to > 1) query.set('strona', String(to));
    else query.delete('strona');
    return escapeHtml(`${url?.pathname ?? ''}${query.size ? `?${query}` : ''}`);
  };
  return `<nav class="kit-pager" aria-label="${say('Strony listy')}">${page > 1 ? `<a href="${link(page - 1)}" rel="prev">${say('Poprzednia')}</a>` : ''}<span>${say('Strona {page} z {pages}', { page, pages })}</span>${page < pages ? `<a href="${link(page + 1)}" rel="next">${say('Następna')}</a>` : ''}</nav>`;
}
export const wordsField = (): string =>
  `<label>${say('Szukaj')}<input type="search" name="szukaj" value="${escapeHtml(asked('szukaj'))}" maxlength="100"></label>`;
export const choiceField = (name: string, label: string, options: [string, string][], chosen = asked(name)): string =>
  options.length
    ? `<label>${say(label)}<select name="${name}"><option value="">${say('Wszystkie')}</option>${options.map(([value, text]) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(text)}</option>`).join('')}</select></label>`
    : '';
/** The form above a list. The link that clears it appears only when there is something to clear. */
export function narrowHtml(fields: string[], names: string[]): string {
  const path = escapeHtml(currentVisit()?.url.pathname ?? '');
  return `<form class="kit-form" method="get" action="${path}" role="search"><div class="kit-two">${fields.join('')}</div><p class="kit-go"><button>${say('Pokaż')}</button>${names.some((name) => asked(name)) ? `<a href="${path}">${say('Wyczyść')}</a>` : ''}</p></form>`;
}
