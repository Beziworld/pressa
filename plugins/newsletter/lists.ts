import { option, setOption } from '@/core/options';
import { lists } from './people';

/**
 * Names of the lists for fields of settings and blocks, which are read without waiting for the
 * database. They are kept as an option, so every process of the server sees a change.
 */
export const listNames = (): Record<string, string> => option<Record<string, string>>('newsletter_lists', {});
export async function noteLists(): Promise<void> {
  const names = Object.fromEntries((await lists()).map((one) => [String(one.id), one.name]));
  if (JSON.stringify(names) !== JSON.stringify(listNames())) await setOption('newsletter_lists', names);
}
