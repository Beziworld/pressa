import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * What one request did, for the developer bar: queries, listeners and parts of the page with the
 * time each of them took. Nothing is measured unless somebody has switched the bar on, and values
 * given to queries are left out, because they may hold personal data.
 */
export interface Measured {
  kind: 'query' | 'hook' | 'part';
  name: string;
  owner: string;
  ms: number;
  rows?: number;
}
export interface Profile {
  start: number;
  list: Measured[];
  facts: Record<string, string>;
}
const store = ((globalThis as unknown as { __pressaProfile?: AsyncLocalStorage<Profile> }).__pressaProfile ??= new AsyncLocalStorage());
export const DEV_COOKIE = 'pressa_dev';
const MOST = 3000;
/** Whose code is running, kept by `permissions.ts` in the same place. */
export const ownerNow = (): string =>
  (globalThis as unknown as { __pressaOwner?: AsyncLocalStorage<string> }).__pressaOwner?.getStore() ?? 'core';

export const profiled = <T>(profile: Profile | null, work: () => T): T => (profile ? store.run(profile, work) : work());
export const newProfile = (): Profile => ({ start: performance.now(), list: [], facts: {} });
export const currentProfile = (): Profile | undefined => store.getStore();
export const noteFact = (name: string, value: string): void => {
  const profile = store.getStore();
  if (profile) profile.facts[name] = value;
};

/** Measures work when the bar is on. An element that contains others counts their time as well. */
export function measured<T>(kind: Measured['kind'], name: string, owner: string, work: () => T): T {
  const profile = store.getStore();
  if (!profile || profile.list.length >= MOST) return work();
  const begin = performance.now();
  const note = (value?: unknown): void =>
    void profile.list.push({ kind, name, owner, ms: performance.now() - begin, ...(Array.isArray(value) ? { rows: value.length } : {}) });
  let result: T;
  try {
    result = work();
  } catch (error) {
    note();
    throw error;
  }
  if (result instanceof Promise) result.then(note, () => note());
  else note(result);
  return result;
}
