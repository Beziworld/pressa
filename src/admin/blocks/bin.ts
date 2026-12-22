import { getHTMLFromFragment, type Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { removedBlocks } from './find';

export interface Thrown { id: number; at: number; text: string; html: string }
const DAYS = 7;
const MOST = 30;
/** Blocks this person has removed from the entry, kept in this browser for a week. */
export function startBin(editor: Editor, place: string, changed: () => void): { all(): Thrown[]; take(id: number): Thrown | undefined; clear(): void } {
  const key = `pressa:bin:${place}`;
  const read = (): Thrown[] => { try { return (JSON.parse(localStorage.getItem(key) ?? '[]') as Thrown[]).filter((item) => item.at > Date.now() - DAYS * 864e5); } catch { return []; } };
  let list = read();
  const keep = (): void => { try { if (list.length) localStorage.setItem(key, JSON.stringify(list)); else localStorage.removeItem(key); } catch { /* storage is full or disabled */ } };
  keep();
  editor.on('transaction', ({ transaction }) => {
    // What others remove is theirs, and going back brings blocks back by itself.
    if (!transaction.docChanged || transaction.getMeta('y-sync$') || transaction.getMeta('history$') || transaction.getMeta('preventUpdate')) return;
    const gone = removedBlocks(transaction.before, transaction.doc);
    if (!gone.length) return;
    const html = gone.map((node) => getHTMLFromFragment(Fragment.from(node), editor.schema)).join('');
    if (html.length > 200_000) return;
    const text = gone.map((node) => node.textContent).join(' ').trim();
    list = [{ id: Date.now() + Math.random(), at: Date.now(), text, html }, ...list].slice(0, MOST);
    keep();
    changed();
  });
  return {
    all: () => list,
    take(id) { const item = list.find((other) => other.id === id); list = list.filter((other) => other.id !== id); keep(); changed(); return item; },
    clear() { list = []; keep(); changed(); },
  };
}
