import { isMuted, noteUse, timed } from './permissions.ts';
import type { Post } from './posts.ts';
import { noteOverride } from './overrides.ts';

export type Shortcode = (attributes: Record<string, string>, content: string, post: Post | null) => string | Promise<string>;
const store = globalThis as unknown as { __pressaShortcodes?: Map<string, { run: Shortcode; owner: string }> };
const registry = (): Map<string, { run: Shortcode; owner: string }> => (store.__pressaShortcodes ??= new Map());

/** The handler returns HTML and is responsible for escaping the attributes it prints. */
export const addShortcode = (name: string, run: Shortcode, owner = 'core'): void => {
  noteOverride('shortcode', name, registry().get(name)?.owner, owner);
  registry().set(name, { run, owner });
};
export const removeShortcodes = (owner: string): void => {
  for (const [name, item] of registry()) if (item.owner === owner) registry().delete(name);
};
export const shortcodeNames = (): string[] => [...registry().keys()];

const decode = (value: string): string =>
  value
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
export const parseAttributes = (text: string): Record<string, string> =>
  Object.fromEntries(
    [...decode(text).matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g)].map(([, name, double, single, bare]) => [
      name.toLowerCase(),
      double ?? single ?? bare ?? '',
    ]),
  );

/** Stands for a bracket inside of a tag. Shortcodes work in text only, so a value can neither close an attribute nor become an address. */
const MASK = '\uE000';
const TAG = /<(?:!--[\s\S]*?-->|\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>)/gi;

/** Replaces `[name attr="x"]` and `[name]...[/name]`; `[[name]]` prints the tag literally. */
export async function doShortcodes(source: string, post: Post | null = null): Promise<string> {
  const names = [...registry()].filter(([, item]) => !isMuted(item.owner)).map(([name]) => name);
  if (!names.length || !source.includes('[')) return source;
  const html = source.replace(TAG, (element) => element.replaceAll('[', MASK));
  const tag = names.map((name) => name.replace(/[-]/g, '\\-')).join('|');
  const pattern = new RegExp(`\\[(\\[?)(${tag})((?:\\s[^\\]<>]*)?)\\](?:([\\s\\S]*?)\\[/\\2\\])?(\\]?)`, 'g');
  let output = '';
  let position = 0;
  for (const match of html.matchAll(pattern)) {
    const [whole, open, name, attributes, content = '', close] = match;
    output += html.slice(position, match.index);
    position = match.index + whole.length;
    if (open && close) output += whole.slice(1, -1);
    else {
      const { run, owner } = registry().get(name)!;
      noteUse(owner);
      const inner = content && (await doShortcodes(content, post));
      const rendered = await Promise.resolve(timed(owner, () => run(parseAttributes(attributes.replace(/\/$/, '')), inner, post))).catch(
        (error) => {
          console.error(`[shortcode] ${name}`, error);
          return '';
        },
      );
      output += `${open}${rendered}${close}`;
    }
  }
  return (output + html.slice(position))
    .replaceAll(MASK, '[')
    .replace(/<p>\s*(<(?:form|div|section|figure|ul|ol|table|nav)[\s\S]*?<\/(?:form|div|section|figure|ul|ol|table|nav)>)\s*<\/p>/g, '$1');
}
