import { expect, it } from 'vitest';
import { wordsIn } from '../src/core/words-in.ts';

it('counts the words of a paragraph of any length', () => {
  expect(wordsIn('<p>One <b>two</b></p><script>three</script>')).toEqual(['One', 'two']);
  expect(wordsIn(`<p>${'word '.repeat(960_000)}</p>`)).toHaveLength(960_000);
});
