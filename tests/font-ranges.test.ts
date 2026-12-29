import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const FONTS = 'node_modules/@fontsource-variable';
/** Marks set above or below letters of the languages of the panel: acute, caron, ogonek, dot above and ring. */
const MARKS = [0x301, 0x30c, 0x328, 0x307, 0x30a];
const covers = (ranges: string, code: number): boolean =>
  ranges.split(',').some((range) => {
    const [from, to = from] = range.trim().slice(2).split('-');
    return parseInt(from!, 16) <= code && code <= parseInt(to!, 16);
  });

/**
 * A file that offers both `c` and a loose acute, but not `ć`, makes browsers build the letter from
 * the two parts, and the mark lands beside the letter. Such a file must not name the marks at all.
 */
test('files with plain letters do not offer loose marks', () => {
  const wrong = readdirSync(FONTS).flatMap((font) =>
    [...readFileSync(`${FONTS}/${font}/index.css`, 'utf8').matchAll(/unicode-range:\s*([^;}]+)/g)]
      .map((found) => found[1]!)
      .filter((ranges) => covers(ranges, 0x63) && !covers(ranges, 0x107) && MARKS.some((mark) => covers(ranges, mark)))
      .map((ranges) => `${font}: ${ranges}`),
  );
  expect(wrong).toEqual([]);
});
