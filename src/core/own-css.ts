/** Styles written by the owner in the customizer, kept with the other settings of the appearance. */
export const OWN_CSS = 'look_css';
export const OWN_CSS_LIMIT = 50_000;

/** Text of styles that cannot end the element it stands in. */
export const safeCss = (css: unknown): string => String(css ?? '').replace(/<(?=\/|!--)/g, '\\3c ');

/**
 * The line where a bracket, a comment or a quotation begins that has no end, or where one ends that
 * has never begun. A browser drops everything after such a place without a word.
 */
export function openLine(css: string): number | null {
  const open: { sign: string; line: number }[] = [];
  const PAIRS: Record<string, string> = { '}': '{', ')': '(', ']': '[' };
  let line = 1;
  for (let at = 0; at < css.length; at += 1) {
    const sign = css[at];
    if (sign === '\n') line += 1;
    else if (sign === '\\') at += 1;
    else if (sign === '/' && css[at + 1] === '*') {
      const end = css.indexOf('*/', at + 2);
      if (end < 0) return line;
      line += css.slice(at, end).split('\n').length - 1;
      at = end + 1;
    } else if (sign === '"' || sign === "'") {
      const start = line;
      for (at += 1; at < css.length && css[at] !== sign && css[at] !== '\n'; at += 1) if (css[at] === '\\') at += 1;
      if (css[at] !== sign) return start;
    } else if ('{(['.includes(sign)) open.push({ sign, line });
    else if (PAIRS[sign] && open.pop()?.sign !== PAIRS[sign]) return line;
  }
  return open.at(-1)?.line ?? null;
}
