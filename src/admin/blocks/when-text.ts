/** The parts of a condition such as `members;from=2026-12-01T10:00`, which `src/core/when.ts` reads on the server. */
export interface Parts {
  who: string;
  from: string;
  until: string;
}
export function partsOf(value: string): Parts {
  const items = value.split(';');
  const time = (name: string): string => items.find((item) => item.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
  return { who: items.find((item) => item === 'guests' || item === 'members') ?? '', from: time('from'), until: time('until') };
}
export const joined = ({ who, from, until }: Parts): string =>
  [who, from && `from=${from}`, until && `until=${until}`].filter(Boolean).join(';');
