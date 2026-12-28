import { getSchema } from '@tiptap/core';
import type { Node as Block } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { expect, it } from 'vitest';
import { findAll, removedBlocks } from '../src/admin/blocks/find.ts';

const schema = getSchema([StarterKit]);
const p = (...parts: (string | Block)[]): Block =>
  schema.node(
    'paragraph',
    null,
    parts.map((part) => (typeof part === 'string' ? schema.text(part) : part)),
  );
const doc = (...blocks: Block[]): Block => schema.node('doc', null, blocks);
const words = (text: Block, query: string, exact?: boolean): string[] =>
  findAll(text, query, exact).map(({ from, to }) => text.textBetween(from, to));

it('finds words across formatting, in every block, in any case', () => {
  const text = doc(
    p('Żółta ', schema.text('łó', [schema.mark('bold')]), 'dka i ŁÓDKA'),
    schema.node('blockquote', null, [p('łódka')]),
    p('łód', schema.node('hardBreak'), 'ka'),
  );
  expect(words(text, 'łódka')).toEqual(['łódka', 'ŁÓDKA', 'łódka']);
  expect(words(text, 'łódka', true)).toEqual(['łódka', 'łódka']);
  expect(words(text, '')).toEqual([]);
  expect(findAll(doc(p('aaaa')), 'aa')).toEqual([
    { from: 1, to: 3 },
    { from: 3, to: 5 },
  ]);
  expect(words(doc(p('İstanbul x İ')), 'x')).toEqual(['x']);
});
it('tells removed blocks from moved, joined and changed ones', () => {
  const before = doc(p('one'), p('two'), p('three'));
  const state = EditorState.create({ schema, doc: before });
  const gone = (change: (tr: EditorState['tr']) => unknown): string[] => {
    const { tr } = state;
    change(tr);
    return removedBlocks(before, tr.doc).map((node) => node.textContent);
  };
  expect(gone((tr) => tr.delete(5, 10))).toEqual(['two']);
  expect(gone((tr) => tr.delete(0, 10))).toEqual(['one', 'two']);
  expect(gone((tr) => tr.join(5))).toEqual([]);
  expect(gone((tr) => tr.insertText('x', 2))).toEqual([]);
  expect(gone((tr) => tr.delete(0, 5).insert(5, p('one')))).toEqual([]);
  expect(gone((tr) => tr.delete(0, before.content.size))).toEqual(['one', 'two', 'three']);
  const only = doc(p('only one'));
  expect(removedBlocks(only, doc(p())).map((node) => node.textContent)).toEqual(['only one']);
  expect(removedBlocks(doc(p('x')), doc(p()))).toEqual([]);
  const quote = (...blocks: Block[]): Block => schema.node('blockquote', null, blocks);
  expect(removedBlocks(doc(quote(p('a b'), p('c d'))), doc(quote(p('c d')))).map((node) => node.textContent)).toEqual(['a b']);
  expect(removedBlocks(doc(quote(p('a b'))), doc(quote(p()))).map((node) => node.textContent)).toEqual(['a b']);
  expect(removedBlocks(doc(p('a'), schema.node('horizontalRule')), doc(p('a')))).toHaveLength(1);
  expect(removedBlocks(doc(p('a'), p()), doc(p('a')))).toEqual([]);
});
