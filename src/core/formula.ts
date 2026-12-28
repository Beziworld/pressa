/**
 * Formulas of computed fields and rules: `cena * (1 + vat / 100)`, `koniec >= poczatek`,
 * `join(" "; imie; nazwisko)`. The language knows only values and the functions below, so a
 * formula can neither run code nor reach anything outside of the entry. Arguments are separated
 * with semicolons, because a comma may be a decimal sign.
 */
export type Value = number | string | boolean | null | Value[];
type Scope = (name: string) => unknown;
type Node = (scope: Scope) => Value;
export class FormulaError extends Error {}

const TOKEN = /\s*(?:(\d+(?:[.,]\d+)?)|"((?:[^"\\]|\\.)*)"|([\p{L}_][\p{L}\p{N}_.]*)|(<=|>=|!=|<>|&&|\|\||[-+*/%()<>=;!]))/uy;
interface Token {
  kind: 'number' | 'text' | 'name' | 'sign' | 'end';
  value: string;
}
function tokens(source: string): Token[] {
  const list: Token[] = [];
  TOKEN.lastIndex = 0;
  const text = source.trim();
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match) throw new FormulaError(text.slice(at, at + 12).trim());
    const [, number, words, name, sign] = match;
    list.push(
      number !== undefined
        ? { kind: 'number', value: number.replace(',', '.') }
        : words !== undefined
          ? { kind: 'text', value: words.replace(/\\(.)/g, '$1') }
          : name !== undefined
            ? { kind: 'name', value: name }
            : { kind: 'sign', value: sign },
    );
    if (list.length > 500) throw new FormulaError('…');
  }
  return [...list, { kind: 'end', value: '' }];
}

const flat = (list: Value[]): Value[] => list.flatMap((item) => (Array.isArray(item) ? flat(item) : [item]));
/** A number out of a value; empty and unreadable ones count as nothing. */
const num = (value: Value): number => {
  const one = Array.isArray(value) ? (value[0] ?? null) : value;
  const read = typeof one === 'boolean' ? Number(one) : typeof one === 'string' ? Number(one.replace(',', '.').trim() || NaN) : one;
  return typeof read === 'number' && Number.isFinite(read) ? read : 0;
};
const words = (value: Value): string =>
  Array.isArray(value) ? value.map(words).join(', ') : value === null || value === false ? '' : value === true ? '1' : String(value);
const holds = (value: Value): boolean =>
  Array.isArray(value) ? value.length > 0 : typeof value === 'string' ? value !== '' && value !== '0' : !!value;
const numeric = (value: Value): boolean =>
  typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && /^\s*-?\d+([.,]\d+)?\s*$/.test(value));
const compare = (a: Value, b: Value): number =>
  numeric(a) && numeric(b) ? num(a) - num(b) : words(a).localeCompare(words(b), 'pl', { sensitivity: 'base' });
const day = (value: Value): number => Date.parse(words(value).slice(0, 10));
const numbers = (list: Value[]): number[] =>
  flat(list)
    .filter((item) => item !== null && item !== '')
    .map(num);
const tidy = (value: number): number => (Number.isFinite(value) ? Number(value.toPrecision(14)) : 0);

export const FUNCTIONS: Record<string, (args: Value[]) => Value> = {
  round: ([value, places = 0]) => {
    const power = 10 ** Math.min(8, Math.max(0, Math.trunc(num(places))));
    return tidy((Math.sign(num(value)) * Math.round(Math.abs(num(value)) * power + 1e-9)) / power);
  },
  floor: ([value]) => Math.floor(num(value)),
  ceil: ([value]) => Math.ceil(num(value)),
  abs: ([value]) => Math.abs(num(value)),
  min: (args) => {
    const list = numbers(args);
    return list.length ? Math.min(...list) : null;
  },
  max: (args) => {
    const list = numbers(args);
    return list.length ? Math.max(...list) : null;
  },
  sum: (args) => tidy(numbers(args).reduce((total, item) => total + item, 0)),
  avg: (args) => {
    const list = numbers(args);
    return list.length ? tidy(list.reduce((total, item) => total + item, 0) / list.length) : null;
  },
  count: (args) => flat(args).filter((item) => item !== null && item !== '' && item !== false).length,
  join: ([between = '', ...rest]) => flat(rest).map(words).filter(Boolean).join(words(between)),
  lower: ([value]) => words(value).toLowerCase(),
  upper: ([value]) => words(value).toUpperCase(),
  length: ([value]) => (Array.isArray(value) ? value.length : [...words(value)].length),
  days: ([to, from]) => {
    const difference = (day(to) - day(from)) / 864e5;
    return Number.isFinite(difference) ? Math.round(difference) : null;
  },
  today: () => new Date().toISOString().slice(0, 10),
  year: ([value]) => {
    const year = new Date(day(value)).getUTCFullYear();
    return Number.isFinite(year) ? year : null;
  },
  not: ([value]) => !holds(value),
  empty: ([value]) => !holds(value),
};

const cache = new Map<string, { run: Node; names: string[] }>();
/** Reads a formula once; an unreadable one throws an error that names the place. */
export function parse(source: string): { run: Node; names: string[] } {
  const known = cache.get(source);
  if (known) return known;
  const list = tokens(source);
  const names = new Set<string>();
  let at = 0;
  let depth = 0;
  const sign = (...values: string[]): string | null =>
    list[at].kind === 'sign' && values.includes(list[at].value) ? list[at++].value : null;
  const need = (value: string): void => {
    if (!sign(value)) throw new FormulaError(list[at].value || value);
  };
  const word = (value: string): boolean => (list[at].kind === 'name' && list[at].value.toLowerCase() === value ? !!++at : false);
  const either = (): Node => {
    let left = both();
    while (sign('||') || word('or') || word('lub')) {
      const [a, b] = [left, both()];
      left = (scope) => holds(a(scope)) || holds(b(scope));
    }
    return left;
  };
  const both = (): Node => {
    let left = compared();
    while (sign('&&') || word('and') || word('oraz')) {
      const [a, b] = [left, compared()];
      left = (scope) => holds(a(scope)) && holds(b(scope));
    }
    return left;
  };
  const compared = (): Node => {
    const left = added();
    const how = sign('=', '!=', '<>', '<', '<=', '>', '>=');
    if (!how) return left;
    const right = added();
    return (scope) => {
      const result = compare(left(scope), right(scope));
      return how === '='
        ? result === 0
        : how === '<'
          ? result < 0
          : how === '<='
            ? result <= 0
            : how === '>'
              ? result > 0
              : how === '>='
                ? result >= 0
                : result !== 0;
    };
  };
  const added = (): Node => {
    let left = multiplied();
    for (let how = sign('+', '-'); how; how = sign('+', '-')) {
      const [a, b, plus] = [left, multiplied(), how === '+'];
      left = (scope) => {
        const [x, y] = [a(scope), b(scope)];
        return plus && [x, y].some((item) => typeof item === 'string' && item !== '' && !numeric(item))
          ? words(x) + words(y)
          : tidy(num(x) + (plus ? num(y) : -num(y)));
      };
    }
    return left;
  };
  const multiplied = (): Node => {
    let left = single();
    for (let how = sign('*', '/', '%'); how; how = sign('*', '/', '%')) {
      const [a, b, what] = [left, single(), how];
      left = (scope) => {
        const [x, y] = [num(a(scope)), num(b(scope))];
        return what === '*' ? tidy(x * y) : y === 0 ? null : tidy(what === '/' ? x / y : x % y);
      };
    }
    return left;
  };
  const single = (): Node => {
    if (++depth > 100) throw new FormulaError('(');
    try {
      if (sign('-')) {
        const value = single();
        return (scope) => -num(value(scope));
      }
      if (sign('!')) {
        const value = single();
        return (scope) => !holds(value(scope));
      }
      if (sign('(')) {
        const value = either();
        need(')');
        return value;
      }
      const { kind, value } = list[at++];
      if (kind === 'number') return () => Number(value);
      if (kind === 'text') return () => value;
      if (kind !== 'name') throw new FormulaError(value || source.slice(-8));
      if (sign('(')) {
        const args: Node[] = [];
        if (!sign(')')) {
          do args.push(either());
          while (sign(';'));
          need(')');
        }
        const name = value.toLowerCase();
        if (name === 'if') {
          const [test, yes, no = () => null] = args;
          if (!yes) throw new FormulaError('if');
          return (scope) => (holds(test(scope)) ? yes(scope) : no(scope));
        }
        if (!Object.hasOwn(FUNCTIONS, name)) throw new FormulaError(value);
        return (scope) => FUNCTIONS[name](args.map((arg) => arg(scope)));
      }
      names.add(value.split('.')[0]);
      return (scope) => scope(value) as Value;
    } finally {
      depth--;
    }
  };
  const run = either();
  if (list[at].kind !== 'end') throw new FormulaError(list[at].value);
  const result = { run, names: [...names] };
  if (cache.size > 500) cache.clear();
  cache.set(source, result);
  return result;
}
/** A value by its name; `pozycje.cena` gives a list with the value of every row. */
export const lookUp =
  (values: Record<string, any>, outer?: Record<string, any>): Scope =>
  (name) => {
    const [first, ...rest] = name.split('.');
    const start = Object.hasOwn(values, first) ? values[first] : outer && Object.hasOwn(outer, first) ? outer[first] : null;
    const found = rest.reduce<any>(
      (value, key) =>
        Array.isArray(value)
          ? value.map((item) => item?.[key] ?? null)
          : value && typeof value === 'object' && Object.hasOwn(value, key)
            ? value[key]
            : null,
      start,
    );
    return found === undefined || (found && typeof found === 'object' && !Array.isArray(found)) ? null : found;
  };
export const compute = (source: string, values: Record<string, any>, outer?: Record<string, any>): Value => {
  const result = parse(source).run(lookUp(values, outer));
  return Array.isArray(result) ? words(result) : result;
};
export const isTrue = (source: string, values: Record<string, any>, outer?: Record<string, any>): boolean =>
  holds(parse(source).run(lookUp(values, outer)));
