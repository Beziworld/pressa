import type { Field } from './fields.ts';

/**
 * Lists kept as text: one thing in a line, with its parts divided by a mark. The text is what a
 * block stores and reads, so contents written earlier, other programs and people who type it by
 * hand all keep working; the editor only shows every line as real fields.
 */
export interface Lines {
  /** `bar` divides parts with `|`, `space` ends the first part at the first space, `quiz` is a question with answers under it. */
  format?: 'bar' | 'space' | 'quiz';
  /** Fields of one line, in the order of its parts. */
  fields: Field[];
  /** Words of the button that adds a line. */
  button?: string;
}
type Row = Record<string, any>;
export interface Answer {
  text: string;
  right: boolean;
}
const linesOf = (text: unknown): string[] =>
  String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
const flat = (value: unknown): string =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

export function readLines(text: unknown, { format = 'bar', fields }: Lines): Row[] {
  const names = fields.map((field) => field.name);
  if (format === 'quiz') {
    const list: { question: string; answers: Answer[]; why: string }[] = [];
    for (const line of linesOf(text)) {
      const last = list.at(-1);
      if (/^[-*]\s/.test(line) && last) last.answers.push({ text: line.slice(2).trim(), right: line.startsWith('*') });
      else if (line.startsWith('>') && last) last.why = line.slice(1).trim();
      else list.push({ question: line, answers: [], why: '' });
    }
    return list;
  }
  return linesOf(text).map((line) => {
    if (names.length === 1) return { [names[0]]: line };
    const parts = format === 'space' ? [/^\S+/.exec(line)![0], line.replace(/^\S+\s*/, '')] : line.split('|').map((part) => part.trim());
    return Object.fromEntries(names.map((name, index) => [name, parts[index] ?? '']));
  });
}
export function writeLines(rows: Row[], { format = 'bar', fields }: Lines): string {
  const names = fields.map((field) => field.name);
  if (format === 'quiz')
    return rows
      .filter((row) => flat(row.question))
      .map((row) =>
        [
          // A question that begins like an answer would be read as one.
          flat(row.question).replace(/^(?:[-*]\s+|>\s*)+/, ''),
          ...((row.answers ?? []) as Answer[]).filter((one) => flat(one.text)).map((one) => `${one.right ? '*' : '-'} ${flat(one.text)}`),
          ...(flat(row.why) ? [`> ${flat(row.why)}`] : []),
        ].join('\n'),
      )
      .join('\n');
  return rows
    .map((row) => {
      if (names.length === 1) return flat(row[names[0]]);
      const parts = names.map((name) => flat(row[name]));
      if (format === 'space') return [parts[0].replace(/\s/g, ''), parts[1]].filter(Boolean).join(' ');
      while (parts.length && !parts.at(-1)) parts.pop();
      // The mark that divides parts cannot stand inside of one.
      return parts.map((part) => part.replace(/\s*\|\s*/g, ', ')).join(' | ');
    })
    .filter(Boolean)
    .join('\n');
}
/** Whether everything in a line is empty, so there is nothing to keep. */
export const isEmptyRow = (row: Row): boolean =>
  Object.values(row).every((value) => (Array.isArray(value) ? value.every((one) => !one || !one.text) : !value));
/** A field with its words, and the words of fields inside of it, said in another language. */
export function fieldWords(field: Field, say: (text: string) => string): Field {
  const all = (list: Field[]): Field[] => list.map((one) => fieldWords(one, say));
  return {
    ...field,
    label: say(field.label),
    ...(field.help ? { help: say(field.help) } : {}),
    ...(field.button ? { button: say(field.button) } : {}),
    ...(field.options ? { options: Object.fromEntries(Object.entries(field.options).map(([key, label]) => [key, say(label)])) } : {}),
    ...(field.fields ? { fields: all(field.fields) } : {}),
    ...(field.lines
      ? {
          lines: {
            ...field.lines,
            fields: all(field.lines.fields),
            ...(field.lines.button ? { button: say(field.lines.button) } : {}),
          },
        }
      : {}),
  };
}
