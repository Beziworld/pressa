import { totalmem } from 'node:os';
import { getHeapStatistics, setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

const MB = 1048576;
let small: boolean | undefined;
/** Whether the application has to fit in little memory: the container, the computer, or the limit it was started with is small. */
export function isSmall(): boolean {
  if (small === undefined) {
    const allowed = process.constrainedMemory?.() || Infinity;
    small = Math.min(allowed, totalmem()) < 700 * MB || getHeapStatistics().heap_size_limit < 200 * MB;
  }
  return small;
}
let collector: (() => void) | null | undefined;
/**
 * Gives back the memory of large files that are not needed any more. The engine does it by itself,
 * but late, because it counts its own objects and not the bytes of pictures behind them.
 */
export function releaseMemory(): void {
  if (!isSmall()) return;
  if (collector === undefined)
    try {
      setFlagsFromString('--expose-gc');
      collector = runInNewContext('gc') as () => void;
    } catch {
      collector = null;
    }
  collector?.();
}
