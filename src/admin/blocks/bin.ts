import { getHTMLFromFragment, type Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { removedBlocks } from './find';

export interface Thrown {
  id: number;
  at: number;
  text: string;
  html: string;
}
const DAYS = 7;
const MOST = 30;
const PREFIX = 'pressa:bin:';
const fresh = (list: Thrown[]): Thrown[] => list.filter((item) => item.at > Date.now() - DAYS * 864e5);
const read = (key: string): Thrown[] => {
  try {
    return fresh(JSON.parse(localStorage.getItem(key) ?? '[]') as Thrown[]);
  } catch {
    return [];
  }
};
const write = (key: string, list: Thrown[]): void => {
  try {
    if (list.length) localStorage.setItem(key, JSON.stringify(list));
    else localStorage.removeItem(key);
  } catch {
    /* storage is full or disabled */
  }
};
/** Blocks this person has removed from the entry, kept in this browser for a week and only for their account. */
export function startBin(
  editor: Editor,
  account: string,
  place: string,
  changed: () => void,
): { all(): Thrown[]; take(id: number): Thrown | undefined; clear(): void } {
  const key = `${PREFIX}${account}:${place}`;
  try {
    for (const name of Object.keys(localStorage)) if (name.startsWith(PREFIX)) write(name, read(name));
  } catch {
    /* storage is disabled */
  }
  // Another tab may have the same entry open, so the list is read again before every change.
  addEventListener('storage', (event) => {
    if (event.key === key) changed();
  });
  editor.on('transaction', ({ transaction }) => {
    // What others remove is theirs, and going back brings blocks back by itself.
    if (
      !transaction.docChanged ||
      transaction.getMeta('y-sync$') ||
      transaction.getMeta('history$') ||
      transaction.getMeta('preventUpdate')
    )
      return;
    const gone = removedBlocks(transaction.before, transaction.doc);
    if (!gone.length) return;
    const html = gone.map((node) => getHTMLFromFragment(Fragment.from(node), editor.schema)).join('');
    if (html.length > 200_000) return;
    write(
      key,
      [
        {
          id: Date.now() + Math.random(),
          at: Date.now(),
          text: gone
            .map((node) => node.textContent)
            .join(' ')
            .trim(),
          html,
        },
        ...read(key),
      ].slice(0, MOST),
    );
    changed();
  });
  return {
    all: () => read(key),
    take(id) {
      const list = read(key);
      write(
        key,
        list.filter((other) => other.id !== id),
      );
      changed();
      return list.find((other) => other.id === id);
    },
    clear() {
      write(key, []);
      changed();
    },
  };
}
