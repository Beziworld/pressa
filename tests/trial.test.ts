import { expect, it } from 'vitest';
import { compareLooks, lookOf } from '../src/core/trial.ts';

const page = (body: string, title = 'Shop'): string =>
  `<html><head><title>${title}</title><style>p{}</style></head><body>${body}<script>var a = "hidden"</script></body></html>`;
it('says what has changed on a page in words people understand', () => {
  const now = lookOf(200, page('<h1>Hello</h1><p>Old price <a href="/">home</a></p>'));
  expect(now.words).toEqual(['Hello', 'Old', 'price', 'home']);
  expect(compareLooks('/', now, lookOf(200, page('<h1>Hello</h1><p class="x">Old price <a href="/new">home</a></p>')))).toEqual({
    path: '/',
    state: 'same',
    notes: [],
  });
  const changed = compareLooks('/', now, lookOf(200, page('<h1>Hello</h1><p>New price</p>', 'Store')));
  expect(changed.state).toBe('changed');
  expect(changed.notes.join('\n')).toMatch(/Shop.*Store[\s\S]*Old home[\s\S]*New[\s\S]*1 → 0/);
});
it('tells a broken page from one that was missing before', () => {
  const fine = lookOf(200, page('a'));
  expect(compareLooks('/', fine, null).state).toBe('broken');
  expect(compareLooks('/', fine, lookOf(500, page('b'))).state).toBe('broken');
  expect(compareLooks('/', fine, lookOf(404, page('b'))).state).toBe('broken');
  expect(compareLooks('/', lookOf(404, page('b')), lookOf(404, page('b'))).state).toBe('same');
  expect(compareLooks('/', null, fine).state).toBe('unknown');
});
