import { visitorKey } from './antispam.ts';
import { all, get, insert, now, run, update } from './db.ts';
import { labels, t } from './i18n.ts';
import { option } from './options.ts';
import { touchPages } from './page-cache.ts';
import { escapeHtml } from './util.ts';
import { inTurn } from './users.ts';

/** One click instead of a comment. Nothing is stored in the browser; a mark made of the address stops a second vote and is gone after a month. */
export const SIGNS: Record<string, string> = { like: '👍', love: '❤️', fun: '😄', wow: '😮', sad: '😢', thanks: '🙏' };
export const SIGN_NAMES: Record<string, string> = labels({
  like: 'Podoba mi się',
  love: 'Uwielbiam',
  fun: 'Bawi mnie',
  wow: 'Zaskakuje',
  sad: 'Smuci',
  thanks: 'Dziękuję',
});
const MEMORY = 30 * 864e5;
export const offered = (): string[] => Object.keys(SIGNS).filter((name) => option('reactions').includes(name));

export const reactionsOf = async (postId: number): Promise<Map<string, number>> =>
  new Map(
    (await all('SELECT name, COUNT(*) AS total FROM {reactions} WHERE post_id = ? GROUP BY name', postId)).map((row) => [
      String(row.name),
      Number(row.total),
    ]),
  );
/** Adds a reaction, changes it to another one, or takes it back when the same was clicked again. Returns what is left. */
export async function react(postId: number, name: string, address: string): Promise<string> {
  if (!offered().includes(name)) throw new Error('Nie ma takiej reakcji.');
  const visitor = visitorKey(`reaction:${postId}`, address);
  const left = await inTurn(`reaction:${visitor}`, async () => {
    const mine = await get('SELECT id, name FROM {reactions} WHERE post_id = ? AND visitor = ?', postId, visitor);
    if (!mine) await insert('reactions', { post_id: postId, name, visitor, created_at: now() });
    else if (mine.name === name) {
      await run('DELETE FROM {reactions} WHERE id = ?', mine.id);
      return '';
    } else await update('reactions', mine.id, { name });
    return name;
  });
  await touchPages([`comment:${postId}`]);
  return left;
}
export const pruneReactions = async (): Promise<number> =>
  (await run("UPDATE {reactions} SET visitor = '' WHERE visitor != '' AND created_at < ?", new Date(Date.now() - MEMORY).toISOString()))
    .changes;

export async function reactionsHtml(postId: number, back: string, mine = ''): Promise<string> {
  const names = offered();
  if (!names.length) return '';
  const totals = await reactionsOf(postId);
  return `<form method="post" action="/pressa/reaction" class="reactions" id="reakcje"><input type="hidden" name="post" value="${postId}"><input type="hidden" name="back" value="${escapeHtml(back)}">${names.map((name) => `<button name="name" value="${name}" aria-pressed="${name === mine}" title="${escapeHtml(t(SIGN_NAMES[name]))}"><span aria-hidden="true">${SIGNS[name]}</span><span class="visually-hidden">${escapeHtml(t(SIGN_NAMES[name]))}</span> ${totals.get(name) ?? 0}</button>`).join('')}</form>`;
}
