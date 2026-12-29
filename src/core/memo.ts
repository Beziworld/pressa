import { isAsIf } from './db.ts';
import { option, optionMap } from './options.ts';

/**
 * Answers that cost the database much and change only together with published content, such as the
 * number of entries of a category. They are kept until the next change visitors can see, by the
 * same mark that renews finished pages.
 */
const store = globalThis as unknown as {
  __pressaMemo?: { version: string; found: Map<string, Promise<unknown>> };
  __pressaTexts?: Map<string, { mark: string; made: Promise<unknown> }>;
  __pressaWatching?: boolean;
};
const MOST = 500;
/** Answers that may be long, such as a part of the map of the site. */
const LONG = 12;
export async function remembered<T>(key: string, work: () => Promise<T>): Promise<T> {
  // Without anybody who notes changes, for example in tools of the command line, every answer is fresh.
  if (!store.__pressaWatching || !optionMap().size || isAsIf()) return work();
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
/** The present state of everything published, the text of single entries included; comments are left out. */
const textMark = (): string =>
  [...optionMap()]
    .filter(
      ([name, value]) =>
        name.startsWith('content_change_') && Array.isArray(value) && value.some((item) => !String(item).startsWith('comment:')),
    )
    .map(([name]) => name)
    .sort()
    .join(' ');
/** Like `remembered`, for answers that also depend on the texts of entries, which change without a new version of everything. */
export async function rememberedText<T>(key: string, work: () => Promise<T>): Promise<T> {
  if (!store.__pressaWatching || !optionMap().size || isAsIf()) return work();
  const texts = (store.__pressaTexts ??= new Map());
  const mark = `${option('content_version', '')} ${textMark()}`;
  const known = texts.get(key);
  if (known?.mark === mark) return known.made as Promise<T>;
  const made = work();
  texts.delete(key);
  texts.set(key, { mark, made });
  if (texts.size > LONG) texts.delete(texts.keys().next().value!);
  made.catch(() => {
    if (texts.get(key)?.made === made) texts.delete(key);
  });
  return made;
}
