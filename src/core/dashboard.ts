import { option, setOption } from './options.ts';

/** How a person has arranged the start screen: the order of tiles in both columns and those put away. */
export interface Arrangement {
  main: string[];
  side: string[];
  hidden: string[];
}
export const TILES: Pick<Arrangement, 'main' | 'side'> = {
  main: ['todo', 'planned', 'recent', 'stats'],
  side: ['steps', 'draft', 'health', 'speed'],
};
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && /^[\w:-]{1,80}$/.test(item)).slice(0, 60) : [];
/** Tiles added by an update or a plugin after the arrangement was made stand at the end of their column. */
export function arranged(user: number, more: { key: string; column: 'main' | 'side' }[] = []): Arrangement {
  const saved = option<Partial<Arrangement>>(`prefs_dashboard_${user}`, {});
  const known = {
    main: [...TILES.main, ...more.filter((item) => item.column === 'main').map((item) => item.key)],
    side: [...TILES.side, ...more.filter((item) => item.column === 'side').map((item) => item.key)],
  };
  const all = [...known.main, ...known.side];
  const [main, side, hidden] = [strings(saved.main), strings(saved.side), strings(saved.hidden)].map((list) =>
    [...new Set(list)].filter((key) => all.includes(key)),
  );
  const placed = new Set([...main, ...side.filter((key) => !main.includes(key)), ...hidden]);
  return {
    main: [...main.filter((key) => !hidden.includes(key)), ...known.main.filter((key) => !placed.has(key))],
    side: [...side.filter((key) => !main.includes(key) && !hidden.includes(key)), ...known.side.filter((key) => !placed.has(key))],
    hidden,
  };
}
export const saveArrangement = (user: number, input: unknown): Promise<void> => {
  const { main, side, hidden } = (input ?? {}) as Record<string, unknown>;
  return setOption(`prefs_dashboard_${user}`, { main: strings(main), side: strings(side), hidden: strings(hidden) });
};
export const resetArrangement = (user: number): Promise<void> => setOption(`prefs_dashboard_${user}`, {});
