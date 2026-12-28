import { blockTypes, decode } from './blocks.ts';
import type { Field } from './fields.ts';
import { escapeHtml } from './util.ts';

/**
 * Cuts content into sentences-in-context for a translator and puts the result back together.
 * Formatting inside a paragraph travels as numbered marks, so the translator can move it with
 * the words but can neither add nor lose markup.
 */
export interface Text {
  source: string;
  html: boolean;
}
type Put = (translated: string[]) => string;

const INLINE = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'cite',
  'del',
  'dfn',
  'em',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
]);
const TOKENS = /<!--[\s\S]*?-->|<(?:pre|code|script|style)\b[^>]*>[\s\S]*?<\/(?:pre|code|script|style)>|<[^>]+>|\[[^\]\s][^\]]*\]/gi;
const MARK = /<(\/?)g(\d+)>|<x(\d+)\/>/g;
export const hasWords = (text: string): boolean => /\p{L}{2}/u.test(text.replace(MARK, ' ').replace(/&#?\w+;/g, ' '));

/** Collects texts in one list for the whole entry; every part knows how to rebuild itself from the translated list. */
export class Collector {
  readonly texts: Text[] = [];

  plain(source: string): Put {
    if (!source || !hasWords(source)) return () => source;
    const index = this.texts.push({ source, html: false }) - 1;
    return (translated) => translated[index];
  }

  html(source: string): Put {
    const parts: Put[] = [];
    let run: { text: string; tag: boolean }[] = [];
    const flush = (): void => {
      if (run.length) parts.push(this.run(run));
      run = [];
    };
    let position = 0;
    const text = (value: string): void => {
      if (value) run.push({ text: value, tag: false });
    };
    for (const match of source.matchAll(TOKENS)) {
      text(source.slice(position, match.index));
      position = match.index + match[0].length;
      const name = match[0].match(/^<\/?([a-z0-9]+)/i)?.[1].toLowerCase();
      const whole = /^<(code)\b/i.test(match[0]) && match[0].length > 6 && match[0].endsWith('>') && match[0].includes('</');
      if (!name || INLINE.has(name) || whole || name === 'br') run.push({ text: match[0], tag: true });
      else {
        flush();
        parts.push(this.tag(match[0]));
      }
    }
    text(source.slice(position));
    flush();
    return (translated) => parts.map((part) => part(translated)).join('');
  }

  /** Text of a paragraph with its formatting replaced by marks. */
  private run(items: { text: string; tag: boolean }[]): Put {
    const raw = items.map((item) => item.text).join('');
    const kept: string[] = [];
    const open: number[] = [];
    const marked = items.map(({ text, tag }) => {
      if (!tag) return text;
      const single = !text.startsWith('<') || /^<(!--|br|code)/i.test(text);
      if (!single && text.startsWith('</')) {
        const number = open.pop();
        if (number === undefined) return null;
        kept[number * 2 + 1] = text;
        return `</g${number}>`;
      }
      const number = kept.length / 2;
      kept.push(text, '');
      if (single) return `<x${number}/>`;
      open.push(number);
      return `<g${number}>`;
    });
    // Markup that crosses paragraphs cannot be marked, so such a fragment stays as it is.
    if (marked.includes(null) || open.length) return () => raw;
    const [, before, core, after] = marked.join('').match(/^(\s*)([\s\S]*?)(\s*)$/)!;
    if (!hasWords(core)) return () => raw;
    const index = this.texts.push({ source: core, html: true }) - 1;
    return (translated) => {
      const output = translated[index];
      let position = 0;
      let html = before;
      for (const match of output.matchAll(MARK)) {
        html += safe(output.slice(position, match.index)) + kept[Number(match[2] ?? match[3]) * 2 + (match[1] ? 1 : 0)];
        position = match.index + match[0].length;
      }
      return html + safe(output.slice(position)) + after;
    };
  }

  /** Attributes that people read, and the texts in settings of server-rendered blocks. */
  private tag(source: string): Put {
    const parts: Put[] = [];
    let position = 0;
    const block = source.match(/\sdata-block="([\w-]+)"/)?.[1];
    for (const match of source.matchAll(/(\s(alt|title|aria-label|data-attrs)=")([^"]*)"/g)) {
      const put = match[2] === 'data-attrs' ? this.settings(block ?? '', match[3]) : this.plain(decode(match[3]));
      const from = position;
      parts.push(
        () => source.slice(from, match.index) + match[1],
        (translated) => `${match[2] === 'data-attrs' ? put(translated) : escapeHtml(put(translated))}"`,
      );
      position = match.index + match[0].length;
    }
    const rest = source.slice(position);
    return (translated) => parts.map((part) => part(translated)).join('') + rest;
  }
  private settings(name: string, source: string): Put {
    try {
      const put = this.fields(blockTypes().find((block) => block.name === name)?.fields ?? [], JSON.parse(decode(source)));
      return (translated) => escapeHtml(JSON.stringify(put(translated)));
    } catch {
      return () => source;
    }
  }

  /** Values of declared fields that hold text; numbers, links and choices stay. */
  fields(fields: Field[], values: Record<string, any>): (translated: string[]) => Record<string, any> {
    const changes = fields.flatMap((field): [string, (translated: string[]) => any][] => {
      const value = values?.[field.name];
      if (field.type === 'text' || field.type === 'textarea') return typeof value === 'string' ? [[field.name, this.plain(value)]] : [];
      if (field.type === 'wysiwyg') return typeof value === 'string' ? [[field.name, this.html(value)]] : [];
      if (field.type === 'link') {
        if (!value?.label) return [];
        const put = this.plain(value.label);
        return [[field.name, (translated) => ({ ...value, label: put(translated) })]];
      }
      if (field.type === 'group') return value ? [[field.name, this.fields(field.fields ?? [], value)]] : [];
      if ((field.type === 'repeater' || field.type === 'flexible') && Array.isArray(value)) {
        const rows = value.map((row) =>
          this.fields(
            field.type === 'repeater'
              ? (field.fields ?? [])
              : (field.layouts?.find((layout) => layout.name === row?._layout)?.fields ?? []),
            row,
          ),
        );
        return [[field.name, (translated) => rows.map((row) => row(translated))]];
      }
      return [];
    });
    return (translated) => ({ ...values, ...Object.fromEntries(changes.map(([name, put]) => [name, put(translated)])) });
  }
}

const safe = (text: string): string =>
  text
    .replace(/&(?!#?\w+;)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
const names = (text: string): string => (text.match(/\{\w+\}/g) ?? []).sort().join();
/** Whether a translation kept every mark, each once and properly nested, and every name in braces. */
export function isFaithful(text: Text, translated: unknown): translated is string {
  if (typeof translated !== 'string' || !translated.trim() || names(text.source) !== names(translated)) return false;
  if (!text.html) return true;
  const list = (value: string): string[] => [...value.matchAll(MARK)].map((match) => match[0]);
  const found = list(translated);
  if (found.toSorted().join() !== list(text.source).toSorted().join()) return false;
  const open: string[] = [];
  for (const mark of found) {
    if (mark.startsWith('<g')) open.push(mark.slice(1));
    else if (mark.startsWith('</') && open.pop() !== mark.slice(2)) return false;
  }
  return !open.length;
}
