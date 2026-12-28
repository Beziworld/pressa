/**
 * Reads values PHP has written with `serialize`: numbers, texts and arrays. Objects are refused,
 * because nothing here needs them. A damaged value gives undefined.
 */
export type Php = string | number | boolean | null | Php[] | { [key: string]: Php };
export function unserialize(source: string): unknown {
  // Lengths of texts are counted in bytes.
  const bytes = Buffer.from(source);
  let at = 0;
  const until = (mark: string): string => {
    const end = bytes.indexOf(mark, at);
    if (end < 0) throw new Error('end');
    const part = bytes.subarray(at, end).toString();
    at = end + mark.length;
    return part;
  };
  const value = (depth: number): Php => {
    if (depth > 60) throw new Error('depth');
    const kind = String.fromCharCode(bytes[at]);
    at += 2;
    if (kind === 'N') return null;
    if (kind === 'b') return until(';') === '1';
    if (kind === 'i' || kind === 'd') return Number(until(';'));
    if (kind === 's') {
      const size = Number(until(':'));
      const start = at + 1;
      const text = bytes.subarray(start, start + size).toString();
      at = start + size + 2;
      if (at > bytes.length) throw new Error('size');
      return text;
    }
    if (kind !== 'a') throw new Error('kind');
    const count = Number(until(':'));
    if (!(count >= 0 && count < 100_000)) throw new Error('count');
    at++;
    const entries: [string, Php][] = [];
    for (let index = 0; index < count; index++) {
      const key = value(depth + 1);
      entries.push([String(key), value(depth + 1)]);
    }
    at++;
    return entries.every(([key], index) => key === String(index))
      ? entries.map(([, item]) => item)
      : Object.fromEntries(entries.filter(([key]) => !['__proto__', 'constructor', 'prototype'].includes(key)));
  };
  try {
    return /^(?:[aisbd]:|N;)/.test(source) ? value(0) : undefined;
  } catch {
    return undefined;
  }
}
export const isMap = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
/** An array of PHP whose numbers do not run from zero is still a list. */
export const listOf = (value: unknown): any[] =>
  Array.isArray(value) ? value : isMap(value) ? Object.values(value) : value === undefined || value === null || value === '' ? [] : [value];
