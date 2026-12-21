import { all, count, insert, now, run } from './db.ts';
import { option } from './options.ts';

export interface Activity { id: number; user_id: number | null; name: string; text: string; path: string; address: string; created_at: string }

/** Adds an entry to the log of what happened in the panel. A failure to write never stops the operation itself. */
export async function record(who: { id: number | null; name: string }, text: string, path: string, address: string): Promise<void> {
  try {
    await insert('activity', { user_id: who.id, name: who.name.slice(0, 190), text: text.slice(0, 480), path: path.slice(0, 480), address: address.slice(0, 60), created_at: now() });
  } catch (error) {
    console.error('[activity]', error);
  }
}
export async function listActivity(filter: { user?: number; search?: string; page?: number }, perPage = 50): Promise<{ items: Activity[]; pages: number }> {
  const where = ['1 = 1'];
  const params: (string | number)[] = [];
  if (filter.user) { where.push('user_id = ?'); params.push(filter.user); }
  if (filter.search) {
    const like = `%${filter.search.replace(/[%_!]/g, '!$&')}%`;
    where.push("(text LIKE ? ESCAPE '!' OR path LIKE ? ESCAPE '!' OR name LIKE ? ESCAPE '!')");
    params.push(like, like, like);
  }
  const total = await count(`SELECT COUNT(*) FROM {activity} WHERE ${where.join(' AND ')}`, ...params);
  const items = await all<Activity>(`SELECT * FROM {activity} WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, perPage, ((filter.page ?? 1) - 1) * perPage);
  return { items, pages: Math.ceil(total / perPage) };
}
export const pruneActivity = async (): Promise<number> => (await run('DELETE FROM {activity} WHERE created_at < ?', new Date(Date.now() - option('activity_days') * 864e5).toISOString())).changes;
