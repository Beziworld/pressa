import { Schema } from '@tiptap/pm/model';
import { expect, it } from 'vitest';
import { flowing } from '../src/admin/blocks/flow.ts';
import { flowAround } from '../src/core/blocks.ts';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    text: {},
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    heading: { group: 'block', content: 'text*' },
    image: { group: 'block', content: 'text*', attrs: { wrap: { default: null } } },
    group: { group: 'block', content: 'block+' },
  },
});
const p = (length: number) => schema.node('paragraph', null, length ? [schema.text('a'.repeat(length))] : []);
const image = (wrap: string | null = 'left') => schema.node('image', { wrap });
const heading = () => schema.node('heading', null, [schema.text('h')]);
/** The same content as the site draws it, reduced to the number of blocks inside of the flowing part. */
const onSite = (kinds: ('i' | number | 'h' | '&')[]): number => {
  const html = flowAround(
    kinds
      .map((kind) =>
        kind === 'i'
          ? '<figure class="block-image wrap-left"><img></figure>'
          : kind === 'h'
            ? '<h2>h</h2>'
            : kind === '&'
              ? `<p>${'&amp;'.repeat(150)}</p>`
              : `<p>${'a'.repeat(kind)}</p>`,
      )
      .join(''),
  );
  return (/<div class="block-flow">([\s\S]*?)<\/div>/.exec(html)?.[1].match(/<(figure|p)\b/g) ?? []).length;
};
it('marks the same blocks in the editor as the site puts next to a picture', () => {
  for (const kinds of [
    ['i', 10, 10, 'h', 10],
    ['i', 'h', 10],
    [10, 'i', 300, 300, 300, 300],
    ['i', 700, 1, 1],
    ['i'],
    ['i', 0, 20],
    ['i', '&', 5, 5],
  ] as ('i' | number | 'h' | '&')[][]) {
    const doc = schema.node(
      'doc',
      null,
      kinds.map((kind) =>
        kind === 'i'
          ? image()
          : kind === 'h'
            ? heading()
            : kind === '&'
              ? schema.node('paragraph', null, [schema.text('&'.repeat(150))])
              : p(kind),
      ),
    );
    expect(flowing(doc).length, String(kinds)).toBe(onSite(kinds));
  }
});
it('looks into groups and leaves other pictures alone', () => {
  const doc = schema.node('doc', null, [image(null), p(5), schema.node('group', null, [image('right'), p(5)])]);
  expect(flowing(doc).map(({ first }) => first)).toEqual([false, true]);
});
