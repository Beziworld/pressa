import { option } from './options.ts';

/** Hostings stop accounts that keep the processor busy for long. With this setting on, work in the background rests after every step, so it takes about a quarter of the time. */
const PART = 3;
const LONGEST = 15_000;
export const isCalm = (): boolean => option('calm');
export async function rest(worked: number): Promise<void> {
  if (!isCalm() || process.env.VITEST) return;
  await new Promise((resolve) => {
    setTimeout(resolve, Math.min(LONGEST, Math.max(20, worked * PART)));
  });
}
