import { isTest } from './options.ts';

/** A copy for tests that nobody has opened for this long stops its periodic work, and takes it up again with the next visit. */
const REST = 2 * 864e5;
const store = globalThis as unknown as { __pressaLastVisit?: number };
export const noteVisit = (): void => {
  store.__pressaLastVisit = Date.now();
};
export function isResting(date = new Date()): boolean {
  store.__pressaLastVisit ??= Date.now();
  return isTest() && date.getTime() - store.__pressaLastVisit > REST;
}
