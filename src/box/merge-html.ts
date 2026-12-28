import { safeHtml } from './safe-html.ts';

const PIECE =
  /<(script|style|template|noscript)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
/**
 * Joins a page with what a packaged plugin has made of it. Elements that were in the page before
 * stay exactly as they were, scripts and forms of others included. Everything new passes through
 * the same sieve as other HTML of such a plugin, so it can add a paragraph, but not a script.
 */
export function mergeHtml(before: string, after: string, slug = ''): string {
  if (after === before) return before;
  const known = new Set(before.match(PIECE) ?? []);
  let result = '';
  let at = 0;
  const text = (part: string): string => part.replace(/</g, '&lt;');
  for (const match of after.matchAll(PIECE)) {
    result += text(after.slice(at, match.index));
    at = match.index + match[0].length;
    const [piece] = match;
    if (known.has(piece)) {
      result += piece;
      continue;
    }
    if (match[1] || piece.startsWith('<!--')) continue;
    if (piece.startsWith('</')) {
      if (safeHtml(`${piece.replace('</', '<')}x${piece}`).includes('<') || known.has(piece))
        result += piece.toLowerCase().replace(/\s+/g, '');
      continue;
    }
    // One opening tag at a time: the sieve closes it, and only the part up to its end is taken.
    const clean = /^<(?:"[^"]*"|'[^']*'|[^'">])*>/.exec(safeHtml(piece, slug))?.[0];
    if (clean) result += clean;
  }
  return result + text(after.slice(at));
}
