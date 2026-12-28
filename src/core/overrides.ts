/** Names two plugins wanted for themselves. The later one has them, and the panel tells the owner. */
export interface Override {
  kind: 'shortcode' | 'block' | 'widget';
  name: string;
  owners: string[];
}
const store = globalThis as unknown as { __pressaOverrides?: Map<string, Override> };
const list = (): Map<string, Override> => (store.__pressaOverrides ??= new Map());
export function noteOverride(kind: Override['kind'], name: string, before: string | undefined, after: string | undefined): void {
  // A plugin or a theme may replace what the site itself brings; that is how it is changed on purpose.
  if (!before || !after || before === after || [before, after].some((owner) => ['core', 'site', 'theme'].includes(owner))) return;
  const key = `${kind}:${name}`;
  list().set(key, { kind, name, owners: [...new Set([...(list().get(key)?.owners ?? []), before, after])] });
}
export const overridden = (): Override[] => [...list().values()];
export const forgetOverrides = (owner: string): void => {
  for (const [key, item] of list()) if (item.owners.includes(owner)) list().delete(key);
};
