import { all, get, insert, run, transaction } from './db.ts';
import { mainLanguage } from './i18n.ts';
import { menus, saveMenu } from './menus.ts';
import { deleteTerm, findTerm, termLink, type Term } from './posts.ts';
import { followMoves, freeAddress } from './redirects.ts';
import { termStep, type Step } from './undo.ts';

const postsOf = async (id: number): Promise<number[]> =>
  (await all('SELECT post_id FROM {term_links} WHERE term_id = ?', id)).map((row) => Number(row.post_id));

/**
 * Makes one term out of several: their entries, terms below and places in menus go to the one that
 * stays, and old addresses lead to it. Returns what brings everything back.
 */
export async function mergeTerms(ids: number[], into: number): Promise<Step[]> {
  const target = await findTerm(into);
  const others = (await Promise.all([...new Set(ids)].filter((id) => id !== into).map((id) => findTerm(id)))).filter(
    (term): term is Term => !!term,
  );
  if (!target) throw new Error('Wybierz pozycję, która zostanie.');
  if (!others.length) throw new Error('Zaznacz pozycje, które mają się z nią połączyć.');
  const code = (term: Term): string => term.language || mainLanguage();
  if (others.some((term) => term.taxonomy !== target.taxonomy || code(term) !== code(target)))
    throw new Error('Scalić można tylko pozycje w tym samym języku.');
  const steps: Step[] = [];
  const moves: [string, string][] = [];
  for (const term of others) {
    const step = await termStep(term.id);
    if (step?.what !== 'term') continue;
    const own = new Set(await postsOf(into));
    const added = step.posts.filter((post) => !own.has(Number(post)));
    const below = (await all('SELECT id FROM {terms} WHERE parent_id = ?', term.id)).map((row) => Number(row.id));
    const from = termLink(term);
    await transaction(async () => {
      for (const post of added) await insert('term_links', { post_id: post, term_id: into });
      await run('UPDATE {terms} SET parent_id = ? WHERE parent_id = ? AND id <> ?', into, term.id, into);
      // The one that stays may lie below the one that goes.
      if (below.includes(into)) await run('UPDATE {terms} SET parent_id = ? WHERE id = ?', term.parent_id, into);
      await run("UPDATE {post_meta} SET value = ? WHERE name = 'seo_primary' AND value = ?", String(into), String(term.id));
    });
    for (const menu of await menus()) {
      if (!menu.items.some((item) => item.kind === 'term' && item.ref === term.id)) continue;
      const items = menu.items.map((item) => (item.kind === 'term' && item.ref === term.id ? { ...item, ref: into } : item));
      await saveMenu(menu.name, items, menu.id);
      const after = (await menus()).find((item) => item.id === menu.id)!.items;
      steps.push({ what: 'menu', id: menu.id, name: menu.name, items: menu.items, after });
    }
    await deleteTerm(term.id);
    // A way back goes from the end, so the term is there again before the places that name it.
    steps.push({ what: 'merged', id: term.id, into, added, below, from }, step);
    moves.push([from, termLink(target)]);
  }
  await followMoves(moves);
  return steps;
}
/** Takes back what a merge has added to the term that stayed. */
export async function unmerge({ id, ...step }: Extract<Step, { what: 'merged' }>): Promise<boolean> {
  if (!(await findTerm(id))) return false;
  for (const post of step.added) await run('DELETE FROM {term_links} WHERE term_id = ? AND post_id = ?', step.into, post);
  for (const child of step.below)
    if (await get('SELECT 1 AS found FROM {terms} WHERE id = ?', child))
      await run('UPDATE {terms} SET parent_id = ? WHERE id = ?', id, child);
  await freeAddress(step.from);
  return true;
}
