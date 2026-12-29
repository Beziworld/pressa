import { mainLanguage } from './i18n.ts';
import { pairOf, saveVersion, type Segment } from './language-versions.ts';
import { findPost, type Post } from './posts.ts';
import type { User } from './users.ts';
import { siteAddress } from './options.ts';

/**
 * Files for translation agencies in XLIFF 1.2, the version every tool of translators reads.
 * Formatting inside a sentence travels as numbered `g` and `x` elements of the format.
 */
const text = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Characters XML does not allow would make the whole file unreadable.
// eslint-disable-next-line no-control-regex
const clean = (value: string): string => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
const MARK = /<g(\d+)>|<\/g\d+>|<x(\d+)\/>/g;
function encode(value: string, html: boolean): string {
  if (!html) return text(clean(value));
  let result = '';
  let position = 0;
  for (const match of value.matchAll(MARK)) {
    result +=
      text(clean(value.slice(position, match.index))) + (match[1] ? `<g id="${match[1]}">` : match[2] ? `<x id="${match[2]}"/>` : '</g>');
    position = match.index + match[0].length;
  }
  return result + text(clean(value.slice(position)));
}
const unescape = (value: string): string =>
  value.replace(/&(#x[\da-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (whole, name: string) => {
    const known: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
    if (known[name.toLowerCase()]) return known[name.toLowerCase()];
    const code = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
/** Content of a `source` or `target` element as a sentence with marks. */
function decode(xml: string): string {
  const open: string[] = [];
  let result = '';
  for (const [part] of xml.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[^>]*>|[^<]+/g)) {
    if (part.startsWith('<![CDATA[')) {
      result += part.slice(9, -3);
      continue;
    }
    if (!part.startsWith('<')) {
      result += unescape(part);
      continue;
    }
    const name = /^<\/?(?:[\w-]+:)?([\w-]+)/.exec(part)?.[1];
    const id = /\sid="(\d+)"/.exec(part)?.[1];
    if (name === 'x' && id) result += `<x${id}/>`;
    else if (name === 'g' && part.startsWith('</')) {
      const last = open.pop();
      if (last) result += `</g${last}>`;
    } else if (name === 'g' && id) {
      result += `<g${id}>`;
      if (part.endsWith('/>')) result += `</g${id}>`;
      else open.push(id);
    }
    // Marks of the tool of the translator, such as `mrk`, are left out and their words stay.
  }
  return result;
}

const STATE: Record<Segment['state'], string> = { new: 'new', same: 'needs-review-translation', done: 'translated' };
export async function exportXliff(ids: number[], code: string): Promise<{ xml: string; files: number }> {
  const files: string[] = [];
  for (const id of ids.slice(0, 1000)) {
    const post = await findPost(id);
    if (!post || post.status === 'trash' || (post.language || mainLanguage()) === code) continue;
    const { segments } = await pairOf(post, code);
    if (!segments.length) continue;
    const seen = new Set<string>();
    const units = segments
      .filter((item) => !seen.has(item.source) && seen.add(item.source))
      .map(
        (item, index) =>
          `      <trans-unit id="${index + 1}" xml:space="preserve"${item.state === 'done' ? ' approved="yes"' : ''}>\n        <source>${encode(item.source, item.html)}</source>\n        <target state="${STATE[item.state]}">${encode(item.target, item.html)}</target>\n      </trans-unit>`,
      );
    files.push(
      `  <file original="entry-${post.id}" source-language="${post.language || mainLanguage()}" target-language="${code}" datatype="html" product-version="${post.version}">\n    <header><note>${text(clean(`${post.title} (${siteAddress()})`))}</note></header>\n    <body>\n${units.join('\n')}\n    </body>\n  </file>`,
    );
  }
  return {
    xml: `<?xml version="1.0" encoding="UTF-8"?>\n<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">\n${files.join('\n')}\n</xliff>\n`,
    files: files.length,
  };
}

export interface XliffFile {
  id: number;
  language: string;
  units: Map<string, string>;
}
export function readXliff(source: string): XliffFile[] {
  const xml = source.replace(/^\uFEFF/, '');
  // Entities declared in a file are a way of making a small file huge, and no tool of translators needs them.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Ten plik ma niedozwoloną część DOCTYPE.');
  if (!/<(?:[\w-]+:)?xliff\b/i.test(xml)) throw new Error('To nie jest plik XLIFF.');
  if (/<(?:[\w-]+:)?xliff\b[^>]*\sversion="2/i.test(xml))
    throw new Error('Ten plik ma wersję 2. Poproś biuro o XLIFF 1.2, czyli taki, jaki dostało.');
  const files: XliffFile[] = [];
  for (const [, head, body] of xml.matchAll(/<(?:[\w-]+:)?file\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?file>/g)) {
    const id = Number(/\soriginal="entry-(\d+)"/.exec(head)?.[1]);
    const language = /\starget-language="([^"]+)"/.exec(head)?.[1]?.split('-')[0].toLowerCase() ?? '';
    if (!id || !language) continue;
    const units = new Map<string, string>();
    for (const [, unit] of body.matchAll(/<(?:[\w-]+:)?trans-unit\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?trans-unit>/g)) {
      const read = (name: string): string | null =>
        new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`).exec(
          unit.replace(/<(?:[\w-]+:)?(alt-trans|seg-source)\b[\s\S]*?<\/(?:[\w-]+:)?\1>/g, ''),
        )?.[1] ?? null;
      const [from, to] = [read('source'), read('target')];
      if (from !== null && to !== null && to.trim()) units.set(decode(from), decode(to));
    }
    files.push({ id, language, units });
  }
  if (!files.length) throw new Error('W pliku nie ma treści z tej witryny.');
  return files;
}
export interface Imported {
  title: string;
  id: number;
  kept: number;
  /** Sentences of the file the entry no longer has. */ gone: number;
}
/** Saves translations from a file as drafts, or into the versions that are already there. */
export async function importXliff(
  source: string,
  user: User,
  may: (post: Post) => boolean,
): Promise<{ saved: Imported[]; skipped: number }> {
  const result: { saved: Imported[]; skipped: number } = { saved: [], skipped: 0 };
  for (const file of readXliff(source)) {
    const post = await findPost(file.id);
    if (!post || post.status === 'trash' || !file.units.size || !may(post)) {
      result.skipped++;
      continue;
    }
    const { segments, target } = await pairOf(post, file.language);
    // A version that is already there is an entry of its own, with its own author and rights.
    if (target && !may(target)) {
      result.skipped++;
      continue;
    }
    const memory = new Map(segments.filter((item) => item.state !== 'new').map((item) => [item.source, item.target]));
    for (const [from, to] of file.units) memory.set(from, to);
    const known = new Set(segments.map((item) => item.source));
    const { post: saved, kept } = await saveVersion(post, file.language, memory, user);
    result.saved.push({ title: saved.title, id: saved.id, kept, gone: [...file.units.keys()].filter((from) => !known.has(from)).length });
  }
  return result;
}
