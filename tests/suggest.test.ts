import { getSchema } from '@tiptap/core';
import { DOMSerializer, type Node as Block, type Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { beforeEach, describe, expect, it } from 'vitest';
import { asSuggestion, listSuggestions, settle, suggestions } from '../src/admin/blocks/suggest.ts';
import { compareVersions, reconcile, versionsOf } from '../src/core/editing.ts';
import { excerpt, findPost, queryPosts, savePost, workingText } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import { cleanHtml, forVisitors } from '../src/core/util.ts';
import { account, freshSite } from './setup.ts';

const schema: Schema = getSchema([StarterKit, ...suggestions(['paragraph', 'heading', 'blockquote', 'bulletList', 'codeBlock'])]);
const p = (...parts: (string | Block)[]): Block =>
  schema.node(
    'paragraph',
    null,
    parts.filter((part) => part !== '').map((part) => (typeof part === 'string' ? schema.text(part) : part)),
  );
const start = (...blocks: Block[]): EditorState => EditorState.create({ schema, doc: schema.node('doc', null, blocks) });
/** The text with [added] and {removed} words, one line for each block with + or - in front of whole blocks. */
const show = (doc: Block): string =>
  doc.children
    .map((block) => {
      const words = (node: Block): string =>
        node.isText
          ? node.marks.some((mark) => mark.type.name === 'suggestAdded')
            ? `[${node.text}]`
            : node.marks.some((mark) => mark.type.name === 'suggestRemoved')
              ? `{${node.text}}`
              : node.text!
          : node.children.map(words).join(node.inlineContent ? '' : '|');
      const [state] = JSON.parse(String(block.attrs.suggest ?? '[]')) as string[];
      return `${state === 'added' ? '+' : state === 'removed' ? '-' : ''}${words(block)}`;
    })
    .join('\n');
const at = (state: EditorState, from: number, to = from): EditorState =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
const suggest = (state: EditorState, change: (tr: Transaction) => Transaction, by = 'Anna'): EditorState =>
  state.apply(asSuggestion(state, change(state.tr), by));

describe('suggested changes', () => {
  it('keep old words beside the new ones', () => {
    let state = suggest(at(start(p('old text')), 1, 4), (tr) => tr.insertText('new'));
    expect(show(state.doc)).toBe('{old}[new] text');
    expect(state.selection.from).toBe(7);
    for (const letter of 'er') state = suggest(state, (tr) => tr.insertText(letter));
    expect(show(state.doc)).toBe('{old}[newer] text');
    expect(listSuggestions(state.doc)).toMatchObject([{ by: 'Anna', added: 'newer', removed: 'old' }]);
    expect(show(state.apply(settle(state, true)).doc)).toBe('newer text');
    expect(show(state.apply(settle(state, false)).doc)).toBe('old text');
  });
  it('take back own added words for good and walk over removed ones', () => {
    let state = suggest(at(start(p('abc')), 4), (tr) => tr.insertText('xy'));
    state = suggest(state, (tr) => tr.delete(5, 6));
    expect(show(state.doc)).toBe('abc[x]');
    state = at(start(p('abcd')), 4);
    for (let step = 0; step < 2; step++) {
      const { from } = state.selection;
      state = suggest(state, (tr) => tr.delete(from - 1, from));
    }
    expect(show(state.doc)).toBe('a{bc}d');
    expect(state.selection.from).toBe(2);
    expect(listSuggestions(state.doc)).toHaveLength(1);
  });
  it('of two people stay apart', () => {
    let state = suggest(at(start(p('one two')), 1, 4), (tr) => tr.deleteSelection());
    state = suggest(at(state, 8), (tr) => tr.insertText('!'), 'Jan');
    const [first, second] = listSuggestions(state.doc);
    expect([first.by, second.by]).toEqual(['Anna', 'Jan']);
    state = state.apply(settle(state, true, [second.id]));
    expect(show(state.doc)).toBe('{one} two!');
  });
  it('cover blocks that are split, added and removed', () => {
    let state = suggest(at(start(p('onetwo'), p('last')), 4), (tr) => tr.split(4));
    expect(show(state.doc)).toBe('-onetwo\n+one\n+two\nlast');
    const { from } = state.selection;
    state = suggest(state, (tr) => tr.insertText('X', from));
    expect(show(state.doc)).toBe('-onetwo\n+one\n+Xtwo\nlast');
    expect(show(state.apply(settle(state, true)).doc)).toBe('one\nXtwo\nlast');
    expect(show(state.apply(settle(state, false)).doc)).toBe('onetwo\nlast');
    state = suggest(start(p('a'), p('b')), (tr) => tr.delete(0, 3));
    expect(show(state.doc)).toBe('-a\nb');
    state = suggest(start(p('a')), (tr) => tr.setNodeMarkup(1 - 1, schema.nodes.heading, { level: 2 }));
    expect(show(state.doc)).toBe('-a\n+a');
    expect(show(state.apply(settle(state, true)).doc)).toBe('a');
    expect(state.apply(settle(state, true)).doc.child(0).type.name).toBe('heading');
  });
  it('never slip through in code, neither a block nor words', () => {
    const code = start(schema.node('codeBlock', null, [schema.text('run()')]), p('x'));
    let state = suggest(at(code, 6), (tr) => tr.insertText(';'));
    expect(show(state.doc)).toBe('-run()\n+run();\nx');
    state = suggest(state, (tr) => tr.insertText('!'));
    expect(show(state.doc)).toBe('-run()\n+run();!\nx');
    const words = start(p('see ', schema.text('npm i', [schema.mark('code')]), ' now'));
    expect(show(suggest(at(words, 7), (tr) => tr.insertText('Z')).doc)).toBe('-see npm i now\n+see npZm i now');
  });
  it('of one person are not decided or erased by another', () => {
    let state = suggest(at(start(p('text')), 5), (tr) => tr.insertText(' Annas'), 'Anna');
    const [annas] = listSuggestions(state.doc);
    const heading = suggest(state, (tr) => tr.setNodeMarkup(0, schema.nodes.heading, { level: 2 }), 'Ben: the 2nd');
    const bens = listSuggestions(heading.doc).find((item) => item.by === 'Ben: the 2nd')!;
    expect(Date.parse(bens.at)).toBeGreaterThan(0);
    const accepted = heading.apply(settle(heading, true, [bens.id])).doc;
    expect(show(accepted)).toBe('text[ Annas]');
    expect(listSuggestions(accepted)).toMatchObject([{ id: annas.id }]);
    state = suggest(at(state, 5, 11), (tr) => tr.deleteSelection(), 'Ben');
    expect(listSuggestions(state.doc)).toHaveLength(2);
    const ben = listSuggestions(state.doc).find((item) => item.by === 'Ben')!;
    expect(show(state.apply(settle(state, false, [ben.id])).doc)).toBe('text[ Annas]');
    expect(show(state.apply(settle(state, true, [ben.id])).doc)).toBe('text');
    expect(forVisitors(render(state.doc))).toBe('<p>text</p>');
    const block = suggest(start(p('a')), (tr) => tr.insert(3, p('Anna')), 'Anna');
    expect(show(suggest(block, (tr) => tr.delete(3, 9), 'Ben').doc)).toBe('a\n+Anna');
  });
  it('always lead to exactly what was meant, or back to what was there', () => {
    let seed = 3;
    const random = (limit: number): number => (seed = (seed * 48271) % 2147483647) % limit;
    for (let round = 0; round < 500; round++) {
      const origin = start(p('Alpha beta'), p('Gamma'), p('Delta epsilon zeta'));
      let [state, plain] = [origin, origin];
      // The same edit is made with and without suggestions; the first one starts from a clean text, so positions agree.
      const [a, b] = [1 + random(origin.doc.content.size - 1), 1 + random(origin.doc.content.size - 1)].sort((x, y) => x - y);
      const edit = (tr: Transaction): Transaction => {
        const kind = random(3);
        return kind === 0
          ? tr.setSelection(TextSelection.between(tr.doc.resolve(a), tr.doc.resolve(b))).deleteSelection()
          : kind === 1
            ? tr.insertText('new', TextSelection.near(tr.doc.resolve(a)).from)
            : tr.split(TextSelection.near(tr.doc.resolve(a)).from);
      };
      const change = edit(plain.tr);
      plain = plain.apply(change);
      state = state.apply(asSuggestion(state, change, 'Anna'));
      state.doc.check();
      expect(show(state.apply(settle(state, true)).doc), `accept ${round}`).toBe(show(plain.doc));
      expect(show(state.apply(settle(state, false)).doc), `reject ${round}`).toBe(show(origin.doc));
      // What visitors get is the text with everything rejected, computed from the stored HTML alone.
      const html = render(state.doc);
      expect(forVisitors(html), `visitors ${round}`).toBe(render(origin.doc));
    }
  });
});
/** Writes a document the way the editor stores it. The serializer needs a page, so this small one stands in for it. */
function render(doc: Block): string {
  const write = (spec: any, inner: string): string => {
    const [tag, attributes, hole] = spec;
    const list = attributes && typeof attributes === 'object' && !Array.isArray(attributes) ? attributes : {};
    return `<${tag}${Object.entries(list)
      .map(([name, value]) => ` ${name}="${value}"`)
      .join('')}>${hole === 0 || attributes === 0 ? inner : ''}</${tag}>`;
  };
  const one = (node: Block): string =>
    node.isText
      ? node.marks.reduce((text, mark) => write(DOMSerializer.marksFromSchema(schema)[mark.type.name](mark, true), text), node.text!)
      : write(DOMSerializer.nodesFromSchema(schema)[node.type.name](node), node.children.map(one).join(''));
  return doc.children.map(one).join('');
}

describe('text for visitors', () => {
  const html =
    '<p>old <del data-suggest="removed:a" data-by="A">gone <strong>x</strong></del><ins data-suggest="added:a" data-by="A">secret</ins></p><h2 data-suggest="added:b" data-by="A">plan</h2><p class="is-wide" data-suggest="removed:c" data-at="2026">stays</p><p><del>own</del></p>';
  const clean = '<p>old gone <strong>x</strong></p><p class="is-wide">stays</p><p><del>own</del></p>';
  beforeEach(freshSite);
  it('has no suggestions anywhere', async () => {
    expect(forVisitors(cleanHtml(html))).toBe(clean);
    const user = await account('boss', 'editor');
    const post = await savePost({ type: 'post', status: 'publish', title: 'T', content: html }, undefined, user.id);
    expect(post.content).toBe(clean);
    expect(workingText(post)).toContain('secret');
    expect(await contentHtml(post)).not.toContain('secret');
    expect(excerpt(post)).not.toContain('plan');
    expect((await queryPosts({ type: 'post', search: 'secret' })).total).toBe(0);
    const later = await savePost({ title: 'T2' }, post.id, user.id);
    expect(workingText(later)).toBe(workingText(post));
    const joined = await reconcile({ title: 'T2', content: workingText(post).replace('old', 'older') }, later, 1);
    expect(joined.content).toContain('older');
    expect(joined.content).toContain('secret');
    const [, first] = await versionsOf(later);
    expect((await compareVersions(later, first.id, 0, []))!.changes).toBe(0);
    await savePost({ content: '<p>plain</p>' }, post.id, user.id);
    expect((await findPost(post.id))!.working).toBeNull();
  });
});
