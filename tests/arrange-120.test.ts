import { beforeAll, expect, test } from 'vitest';
import { buildTree, findMenu, saveMenu, silentItems } from '../src/core/menus.ts';
import { setOption } from '../src/core/options.ts';
import { findTerm, postTerms, savePost, saveTerm, termLink, trashPost } from '../src/core/posts.ts';
import { findRedirect } from '../src/core/redirects.ts';
import { mergeTerms } from '../src/core/term-merge.ts';
import { PATTERN } from '../src/core/types.ts';
import { offerUndo, undo } from '../src/core/undo.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit, type Visit } from '../src/core/visit.ts';
import { renderArea } from '../src/core/widgets.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
beforeAll(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
});
const visit = <T>(user: User | null, work: () => Promise<T>, page?: object): Promise<T> => {
  const url = new URL('http://site.test/');
  return duringVisit({ request: new Request(url), url, user, address: '1.1.1.1', page } as unknown as Visit, work);
};
const post = async (title: string, more: object = {}): Promise<number> =>
  (await savePost({ type: 'post', title, content: '<p>x</p>', status: 'publish', ...more } as never, undefined, admin.id)).id;

test('a line of a menu may be meant for guests or for members, with everything below', async () => {
  const id = await saveMenu('Main', [
    { kind: 'url', url: '/a/', label: 'All' },
    { kind: 'url', url: '/in/', label: 'Sign in', who: 'guests' },
    { kind: 'url', url: '/me/', label: 'Account', who: 'members' },
    { kind: 'url', url: '/me/orders/', label: 'Orders', depth: 1 },
    { kind: 'url', url: '/z/', label: 'Last', who: 'nonsense' },
  ]);
  const { items } = (await findMenu(id))!;
  expect(items.at(-1)).not.toHaveProperty('who');
  const labels = async (user: User | null): Promise<string[]> =>
    (await visit(user, () => buildTree(items, '/'))).flatMap((node) => [node.label, ...node.children.map((child) => child.label)]);
  expect(await labels(null)).toEqual(['All', 'Sign in', 'Last']);
  expect(await labels(admin)).toEqual(['All', 'Account', 'Orders', 'Last']);
});

test('lines that lead to hidden or missing content are named', async () => {
  const [shown, draft, gone] = [await post('Shown'), await post('Draft', { status: 'draft' }), await post('Gone')];
  await trashPost(gone);
  const id = await saveMenu('Silent', [
    ...[shown, draft, gone, 9999].map((ref) => ({ kind: 'post', ref })),
    { kind: 'url', url: '/', label: 'x' },
  ]);
  expect(await silentItems((await findMenu(id))!.items)).toEqual([
    { label: 'Draft', why: 'unpublished' },
    { label: 'Gone', why: 'gone' },
    { label: '4', why: 'gone' },
  ]);
});

test('a widget shows blocks of a pattern, for chosen people and in chosen places', async () => {
  const pattern = await post('Box', { type: PATTERN, content: '<p>From the pattern</p>' });
  const put = (settings: object): Promise<unknown> =>
    setOption('widgets', { side: [{ type: 'pattern', settings: { pattern, ...settings } }] });
  const at = (kind: string) => ({ context: { query: { kind, root: kind === 'front' } }, options: {} });
  await put({});
  expect(await visit(null, () => renderArea('side'))).toContain('From the pattern');
  await put({ show_who: 'members' });
  expect(await visit(null, () => renderArea('side'))).toBe('');
  expect(await visit(admin, () => renderArea('side'))).toContain('From the pattern');
  await put({ show_rules: [{ where: 'lists' }] });
  expect(await visit(null, () => renderArea('side'), at('single'))).toBe('');
  expect(await visit(null, () => renderArea('side'), at('home'))).toContain('From the pattern');
  await put({ show_except: [{ where: 'posts' }] });
  expect(await visit(null, () => renderArea('side'), at('single'))).toBe('');
  expect(await visit(null, () => renderArea('side'), at('home'))).toContain('From the pattern');
});

test('terms are merged with entries, addresses and menus, and the merge can be taken back', async () => {
  const [stay, go] = [await saveTerm({ taxonomy: 'category', name: 'News' }), await saveTerm({ taxonomy: 'category', name: 'Newz' })];
  const child = await saveTerm({ taxonomy: 'category', name: 'Below', parent_id: go });
  const [both, only] = [await post('Both', { terms: { category: [stay, go] } }), await post('Only', { terms: { category: [go] } })];
  const menu = await saveMenu('Terms', [{ kind: 'term', ref: go }]);
  const old = termLink((await findTerm(go))!);
  const steps = await mergeTerms([go, stay], stay);
  expect(await findTerm(go)).toBeUndefined();
  for (const id of [both, only]) expect((await postTerms(id, 'category')).map((term) => term.id)).toEqual([stay]);
  expect([(await findTerm(child))!.parent_id, (await findMenu(menu))!.items[0].ref]).toEqual([stay, stay]);
  expect((await findRedirect(old))?.location).toBe(termLink((await findTerm(stay))!));
  const back = await offerUndo(admin.id, 'merge', steps);
  expect(await undo(Number((back as { id?: number })?.id ?? back), admin.id)).toBe('Cofnięto.');
  expect((await postTerms(both, 'category')).map((term) => term.id).sort()).toEqual([stay, go].sort());
  expect((await postTerms(only, 'category')).map((term) => term.id)).toEqual([go]);
  expect([(await findTerm(child))!.parent_id, (await findMenu(menu))!.items[0].ref]).toEqual([go, go]);
  expect(await findRedirect(old)).toBeNull();
  const tag = await saveTerm({ taxonomy: 'post_tag', name: 'News' }).catch(() => 0);
  if (tag) await expect(mergeTerms([tag], stay)).rejects.toThrow('Scalić');
  await expect(mergeTerms([stay], stay)).rejects.toThrow('Zaznacz');
});
