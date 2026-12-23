import { option, optionMap } from './options.ts';

/**
 * Answers that cost the database much and change only together with published content, such as the
 * number of entries of a category. They are kept until the next change visitors can see, by the
 * same mark that renews finished pages.
 */
const store = globalThis as unknown as { __pressaMemo?: { version: string; found: Map<string, Promise<unknown>> }; __pressaWatching?: boolean };
const MOST = 500;
export async function remembered<T>(key: string, work: () => Promise<T>): Promise<T> {
  // Without anybody who notes changes, for example in tools of the command line, every answer is fresh.
  if (!store.__pressaWatching || !optionMap().size) return work();
  const version = option('content_version', '');
  let memo = store.__pressaMemo;
  if (memo?.version !== version || memo.found.size > MOST) memo = store.__pressaMemo = { version, found: new Map() };
  const known = memo.found.get(key) as Promise<T> | undefined;
  if (known) return known;
  const made = work();
  memo.found.set(key, made);
  const { found } = memo;
  made.catch(() => found.delete(key));
  return made;
}
