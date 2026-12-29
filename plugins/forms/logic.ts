/**
 * Rules of forms that the server and the browser follow alike: names of fields, conditions and
 * sums. It has no imports, so the same file works in both places.
 */
export interface Input {
  label: string;
  type: string;
  required: boolean;
  options: string;
  /** Technical name for conditions and sums; made from the label when it is empty. */
  key?: string;
  show_if?: string;
  show_value?: string;
  formula?: string;
  unit?: string;
  max_mb?: number;
  consent?: string;
  /** A word of help under the field. */ hint?: string;
  /** List of the newsletter a sign-up goes to. */ list?: string;
}
export type Values = Record<string, string[]>;

const LETTERS: Record<string, string> = { ł: 'l', ß: 'ss', æ: 'ae', ø: 'o', đ: 'd' };
export const nameOf = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[łßæøđ]/g, (letter) => LETTERS[letter])
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
export const keyOf = (input: Pick<Input, 'key' | 'label'>): string => nameOf(input.key || input.label);
export const lines = (value: string | undefined): string[] =>
  String(value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
/** An option may carry a number for sums, as in `Large = 120`. */
export function choice(line: string): { label: string; value: number } {
  const match = /^(.*\S)\s*=\s*(-?\d+(?:[.,]\d+)?)$/.exec(line);
  return match ? { label: match[1], value: Number(match[2].replace(',', '.')) } : { label: line, value: 0 };
}
export const choices = (input: Input): { label: string; value: number }[] => lines(input.options).map(choice);

/** Which fields are to be filled in. A field can depend only on one before it, so there are no circles. */
export function visible(inputs: Input[], values: Values): boolean[] {
  const shown: boolean[] = [];
  inputs.forEach((input, index) => {
    const source = input.show_if ? inputs.slice(0, index).findIndex((other) => keyOf(other) === nameOf(input.show_if!)) : -1;
    // A condition about a field that does not exist hides nothing, so no answer is lost by a slip in the settings.
    if (source < 0) {
      shown.push(true);
      return;
    }
    const given = (values[keyOf(inputs[source])] ?? []).filter(Boolean);
    const wanted = lines(input.show_value).map((line) => choice(line).label.toLowerCase());
    shown.push(shown[source] && (wanted.length ? given.some((value) => wanted.includes(value.toLowerCase())) : given.length > 0));
  });
  return shown;
}

/** Numbers behind the answers: what somebody typed, or the sum of what the chosen options are worth. */
export function numbers(inputs: Input[], values: Values, shown = visible(inputs, values)): Record<string, number> {
  const found: Record<string, number> = {};
  inputs.forEach((input, index) => {
    const key = keyOf(input);
    if (key in found) return;
    const given = shown[index] ? (values[key] ?? []) : [];
    found[key] =
      input.type === 'calc'
        ? shown[index]
          ? calculate(input.formula ?? '', found)
          : 0
        : ['select', 'radio', 'checkboxes'].includes(input.type)
          ? choices(input)
              .filter((item) => given.includes(item.label))
              .reduce((sum, item) => sum + item.value, 0)
          : input.type === 'checkbox' || input.type === 'consent'
            ? Number(given.some(Boolean))
            : Number(String(given[0] ?? '').replace(',', '.')) || 0;
  });
  return found;
}
/** Works out a formula of numbers, names of fields, + - * / brackets, min, max and round. Anything else gives NaN. */
export function calculate(formula: string, known: Record<string, number>): number {
  const tokens = formula.toLowerCase().match(/\d+(?:[.,]\d+)?|[a-z_ąćęłńóśźżäöüß][\wąćęłńóśźżäöüß]*|[-+*/();]|\S/g) ?? [];
  let at = 0;
  const sum = (): number => {
    let value = product();
    while (tokens[at] === '+' || tokens[at] === '-') value = tokens[at++] === '+' ? value + product() : value - product();
    return value;
  };
  const product = (): number => {
    let value = single();
    while (tokens[at] === '*' || tokens[at] === '/') {
      const sign = tokens[at++];
      const next = single();
      value = sign === '*' ? value * next : next === 0 ? NaN : value / next;
    }
    return value;
  };
  const single = (): number => {
    const token = tokens[at++];
    if (token === undefined) return NaN;
    if (token === '-') return -single();
    if (token === '(') {
      const value = sum();
      return tokens[at++] === ')' ? value : NaN;
    }
    if (/^\d/.test(token)) return Number(token.replace(',', '.'));
    if (['min', 'max', 'round'].includes(token) && tokens[at] === '(') {
      const list: number[] = [];
      do {
        at++;
        list.push(sum());
      } while (tokens[at] === ';');
      if (tokens[at++] !== ')') return NaN;
      if (token !== 'round') return Math[token as 'min' | 'max'](...list);
      const scale = 10 ** Math.min(6, Math.max(0, list[1] ?? 0));
      return Math.round((list[0] + Number.EPSILON) * scale) / scale;
    }
    const name = nameOf(token);
    return Object.hasOwn(known, name) ? known[name] : NaN;
  };
  if (!tokens.length || formula.length > 500) return NaN;
  const value = sum();
  return at === tokens.length && Number.isFinite(value) ? value : NaN;
}
/** Two places at most, as people write sums. */
export const sumText = (value: number, unit: string | undefined, language: string): string =>
  Number.isFinite(value)
    ? `${new Intl.NumberFormat(language, { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(value) ? 0 : 2 }).format(value)}${unit ? ` ${unit}` : ''}`
    : '';
