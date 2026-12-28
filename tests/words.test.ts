import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { lookAfter } from '../src/admin/blocks/words.ts';

const paragraph = (text: string): Y.XmlElement => {
  const block = new Y.XmlElement('paragraph');
  block.insert(0, [new Y.XmlText(text)]);
  return block;
};
const columns = (...texts: string[]): Y.XmlElement => {
  const block = new Y.XmlElement('columns');
  block.insert(0, texts.map(paragraph));
  return block;
};
const read = (doc: Y.Doc): string[] =>
  (doc.getXmlFragment('text').toArray() as Y.XmlElement[]).map((block) =>
    block
      .toString()
      .replace(/<\/?paragraph>/g, '|')
      .replace(/\|+/g, '|')
      .replace(/<\/?columns>/g, '#'),
  );
const inner = (doc: Y.Doc, index: number, ...path: number[]): Y.XmlText =>
  [index, ...path, 0].reduce<any>((item, step) => item.get(step), doc.getXmlFragment('text'));
/** Two windows with a slow connection between them: nothing passes until `meet`. */
function pair(...blocks: Y.XmlElement[]) {
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  a.getXmlFragment('text').insert(0, blocks);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a), 'remote');
  const lost: { words: string; bringBack: () => void }[] = [];
  for (const doc of [a, b]) lookAfter(doc, doc.getXmlFragment('text'), (words, bringBack) => lost.push({ words, bringBack }));
  const meet = async (): Promise<void> => {
    for (let round = 0; round < 3; round++) {
      const [fromA, fromB] = [Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)), Y.encodeStateAsUpdate(b, Y.encodeStateVector(a))];
      Y.applyUpdate(b, fromA, 'remote');
      Y.applyUpdate(a, fromB, 'remote');
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  const move = (doc: Y.Doc, from: number, to: number): void =>
    doc.transact(() => {
      const list = doc.getXmlFragment('text');
      const copy = (list.get(from) as Y.XmlElement).clone();
      list.delete(from, 1);
      list.insert(to, [copy]);
    });
  return { a, b, lost, meet, move };
}

describe('words in a block that somebody moves', () => {
  it('go with it to the new place', async () => {
    const { a, b, meet, move, lost } = pair(paragraph('one'), paragraph('two'));
    move(a, 0, 1);
    inner(b, 0).insert(3, ' mine');
    inner(b, 0).insert(0, 'all ');
    await meet();
    expect(read(a)).toEqual(['|two|', '|all one mine|']);
    expect(read(b)).toEqual(read(a));
    expect(lost).toEqual([]);
  });
  it('go with it also when the other window had seen only a part of them', async () => {
    const { a, b, meet, move } = pair(paragraph('one'), paragraph('two'));
    inner(b, 0).insert(3, ' first');
    await meet();
    inner(b, 0).insert(9, ' second');
    move(a, 0, 1);
    inner(a, 1).insert(0, 'hers ');
    await meet();
    expect(read(a)[1]).toBe('|hers one first second|');
    expect(read(b)).toEqual(read(a));
  });
  it('are never lost, whatever both do at once', async () => {
    let seed = 5;
    const random = (limit: number): number => (seed = (seed * 48271) % 2147483647) % limit;
    for (let round = 0; round < 300; round++) {
      const { a, b, meet, move } = pair(paragraph('The first paragraph'), paragraph('Second one, longer'), paragraph('And the third here'));
      const from = random(3);
      move(a, from, random(3));
      const at = random(3);
      const text = inner(b, at);
      const words = `<${round}>`;
      text.insert(random(text.length + 1), words);
      await meet();
      expect(read(a), String(round)).toEqual(read(b));
      expect(read(a).join('').split(words)).toHaveLength(2);
      expect(read(a)).toHaveLength(3);
    }
  });
  it('are found inside of columns', async () => {
    const { a, b, meet, move } = pair(columns('left', 'right'), paragraph('two'));
    move(a, 0, 1);
    inner(b, 0, 1).insert(5, ' side');
    await meet();
    expect(read(a)[1]).toBe('#|left|right side|#');
    expect(read(b)).toEqual(read(a));
  });
  it('can be brought back when the block was removed', async () => {
    const { a, b, meet, lost } = pair(paragraph('one'), paragraph('two'));
    a.getXmlFragment('text').delete(0, 1);
    inner(b, 0).insert(3, ' mine');
    await meet();
    expect(read(b)).toEqual(['|two|']);
    expect(lost.map((item) => item.words)).toEqual(['one mine']);
    lost[0].bringBack();
    await meet();
    expect(read(a)).toEqual(['|one mine|', '|two|']);
  });
  it('can be brought back when only their column was removed', async () => {
    const { a, b, meet, lost } = pair(columns('left', 'right'), paragraph('two'));
    (a.getXmlFragment('text').get(0) as Y.XmlElement).delete(1, 1);
    inner(b, 0, 1).insert(5, ' side');
    await meet();
    expect(lost.map((item) => item.words)).toEqual(['right side']);
    lost[0].bringBack();
    await meet();
    expect(read(a)).toEqual(['#|left|#', '|right side|', '|two|']);
  });
  it('leave blocks of others and own removals in peace', async () => {
    const { a, b, meet, lost } = pair(paragraph('one'), paragraph('two'), paragraph('three'));
    inner(b, 0).insert(3, ' x');
    b.getXmlFragment('text').delete(0, 1);
    a.getXmlFragment('text').delete(1, 1);
    await meet();
    expect(read(a)).toEqual(['|three|']);
    expect(lost).toEqual([]);
  });
});
