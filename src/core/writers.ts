import type * as Y from 'yjs';
import { all, get, json, run, type Row } from './db.ts';
import { TEXT } from './judge.ts';
import { pairWords } from './merge.ts';
import { workingText, type Post } from './posts.ts';
import { escapeHtml } from './util.ts';
import { mapWords, wordsIn } from './words-in.ts';

/**
 * Who wrote which words. The words of a text are counted in the order of reading, and each run
 * of them belongs to a person, or to nobody when that is not known.
 */
export type Run = [person: number | null, words: number];
export interface Word {
  text: string;
  by: number | null;
}
const pack = (words: Word[]): Run[] => {
  const runs: Run[] = [];
  for (const { by } of words) {
    const last = runs.at(-1);
    if (last && last[0] === by) last[1]++;
    else runs.push([by, 1]);
  }
  return runs;
};
const unpack = (runs: Run[], html: string): Word[] => {
  const people = runs.flatMap(([by, length]) => Array<number | null>(length).fill(by));
  return wordsIn(html).map((text, index) => ({ text, by: people[index] ?? null }));
};

/** Words of a document written together, each with the person whose window it came from. */
export function wordsOfDoc(doc: Y.Doc, people: Map<number, number | null>): Word[] {
  const words: Word[] = [];
  const read = (node: Y.XmlFragment | Y.XmlElement | Y.XmlText): void => {
    let word = '';
    let voices = new Map<number | null, number>();
    const end = (): void => {
      if (word) words.push({ text: word, by: [...voices].sort((a, b) => b[1] - a[1])[0][0] });
      word = '';
      voices = new Map();
    };
    for (let item = (node as unknown as { _start: Y.Item | null })._start; item; item = item.right as Y.Item | null) {
      if (item.deleted) continue;
      const content = item.content as unknown as { str?: string; type?: Y.XmlElement };
      if (content.type) {
        end();
        read(content.type);
        continue;
      }
      if (typeof content.str !== 'string') continue;
      const by = people.get(item.id.client) ?? null;
      for (const letter of content.str)
        if (/\s/.test(letter)) end();
        else {
          word += letter;
          voices.set(by, (voices.get(by) ?? 0) + 1);
        }
    }
    end();
  };
  read(doc.getXmlFragment(TEXT));
  return words;
}
/** Gives words of a new text to those who wrote them before; the rest belongs to `author`. */
export function giveWords(html: string, before: Word[], author: number | null): Word[] {
  const words = wordsIn(html).map((text): Word => ({ text, by: author }));
  for (const [old, now] of pairWords(
    before.map((word) => word.text),
    words.map((word) => word.text),
  ))
    words[now].by = before[old].by;
  return words;
}
export async function writersOf(post: Post): Promise<Run[]> {
  const row = await get('SELECT version, runs FROM {doc_writers} WHERE post_id = ?', post.id);
  return row && row.version === post.version ? json<Run[]>(row.runs, []) : [];
}
/**
 * Notes who wrote the saved text. What the document written together knows is used first; words it
 * took from an earlier text belong to those who wrote them then.
 */
export async function noteWriters(
  saved: Post,
  before: { html: string; runs: Run[] } | null,
  author: number | null,
  together?: Word[],
): Promise<void> {
  const html = workingText(saved);
  const old = before ? unpack(before.runs, before.html) : [];
  let words = giveWords(html, old, together ? null : author);
  if (together) {
    const live = giveWords(html, together, null);
    words = live.map((word, index) => (word.by === null ? words[index] : word));
  }
  const runs = JSON.stringify(pack(words));
  const { changes } = await run('UPDATE {doc_writers} SET version = ?, runs = ? WHERE post_id = ?', saved.version, runs, saved.id);
  if (!changes) await run('INSERT INTO {doc_writers} (post_id, version, runs) VALUES (?, ?, ?)', saved.id, saved.version, runs);
}
/** The colour of a person: the same in the text, at the cursor and in the history. */
export const COLORS = ['#b3261e', '#0b6644', '#7a4b00', '#6b3fa0', '#0b6b7a', '#a12b6b', '#2145d6', '#4d6100'];
export const colorOf = (person: number): string => COLORS[person % COLORS.length];
/** The text with the words of each person in the colour of that person, and the share of everybody. */
export async function paintWriters(
  html: string,
  runs: Run[],
): Promise<{ html: string; people: { id: number; name: string; words: number }[] }> {
  const ids = [...new Set(runs.map(([by]) => by).filter((by) => by !== null))];
  const names = new Map(
    (ids.length ? await all<Row>(`SELECT id, name FROM {users} WHERE id IN (${ids.map(() => '?').join(', ')})`, ...ids) : []).map((row) => [
      Number(row.id),
      String(row.name),
    ]),
  );
  const totals = new Map<number, number>();
  const groups: { from: number; to: number; by: number }[] = [];
  let at = 0;
  for (const [by, length] of runs) {
    if (by !== null && names.has(by)) {
      groups.push({ from: at, to: at + length, by });
      totals.set(by, (totals.get(by) ?? 0) + length);
    }
    at += length;
  }
  const owner = new Map(groups.map((group) => [group.from, group.by]));
  return {
    html: mapWords(
      html,
      (from, text) => {
        const by = owner.get(from)!;
        return `<span class="written-by" style="--person:${colorOf(by)}" title="${escapeHtml(names.get(by)!)}">${text}</span>`;
      },
      groups,
    ),
    people: [...totals].map(([id, words]) => ({ id, name: names.get(id)!, words })).sort((a, b) => b.words - a.words),
  };
}
