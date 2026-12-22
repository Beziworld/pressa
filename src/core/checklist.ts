import { t } from './i18n.ts';
import { option } from './options.ts';
import { field, type Post } from './posts.ts';

/** What the team wants to have checked before an entry goes public. */
export interface CheckItem { text: string; type: string; required: boolean }
/** The ticked points of an entry, kept with it under this name. */
export const CHECKED = '_checklist';
const LIVE = ['publish', 'future', 'private'];

export const checklistFor = (type: string): CheckItem[] => option('checklist').filter((item) => item.text.trim() && (!item.type || item.type === type));
/** Stops an entry that goes public now, as long as a required point is open. One that is public already may be corrected at any time. */
export async function demandChecklist(type: string, previous: Post | undefined, status: string | undefined, ticked?: string[]): Promise<void> {
  if (!['publish', 'future'].includes(status ?? '') || (previous && LIVE.includes(previous.status))) return;
  const done = ticked ?? (previous ? await field<string[]>(CHECKED, previous, []) : []);
  const open = checklistFor(type).filter((item) => item.required && !done.includes(item.text));
  if (open.length) throw new Error(t('Przed publikacją odhacz na liście: {items}.', { items: open.map((item) => item.text).join(', ') }));
}
