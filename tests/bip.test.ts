import { beforeEach, expect, it } from 'vitest';
import bip from '../plugins/bip/plugin.ts';
import { START, treeHtml, type Change } from '../plugins/bip/model.ts';
import { renderBlock } from '../src/core/blocks.ts';
import { applyFilters } from '../src/core/hooks.ts';
import { setOption } from '../src/core/options.ts';
import { declareNeeds } from '../src/core/permissions.ts';
import { apiFor, screens, stopPlugin } from '../src/core/plugins.ts';
import { findPost, meta, savePost, trashPost, type Post } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let ola: User;
const api = () => apiFor('bip');
beforeEach(async () => {
  await freshSite();
  [boss, ola] = [await account('boss', 'administrator'), await account('ola', 'editor')];
  await setOption('active_plugins', ['bip']);
  await setOption('plugin_bip', {
    unit: 'Gmina <Próbna>',
    address: 'Rynek 1\n00-001 Próbna',
    people: [{ name: 'Ola Nowak', phone: '123', email: 'ola@example.com' }],
  });
  stopPlugin('bip');
  declareNeeds('bip', bip.needs);
  bip.register(api());
});
const entry = (more: Record<string, unknown> = {}): Promise<Post> =>
  savePost(
    {
      type: 'bip',
      title: 'Majątek',
      content: '<p>Treść</p>',
      status: 'publish',
      author_id: ola.id,
      meta: { bip_maker: 'Skarbnik', bip_made: '2026-03-01' },
      ...more,
    },
    undefined,
    ola.id,
  );
const log = async (post: Post): Promise<Change[]> =>
  (await api().records.list<Change>('change', { ref: String(post.id) })).map((row) => row.data);

it('writes down by itself who published what, and every later change', async () => {
  const post = await entry();
  const first = (await meta(post.id))._bip_first;
  expect(first.by).toBe(ola.name);
  await savePost({ title: 'Majątek gminy', content: '<p>Nowa</p>', meta: { bip_why: 'Uchwała 12' } }, post.id, boss.id);
  // A save without any change leaves no trace, and the reason does not come back.
  await savePost({ title: 'Majątek gminy' }, post.id, boss.id);
  await savePost({ meta: { bip_archive: true } }, post.id, boss.id);
  await savePost({ status: 'draft' }, post.id, boss.id);
  await savePost({ status: 'publish' }, post.id, ola.id);
  await trashPost(post.id);
  expect((await log(post)).reverse().map(({ what, parts, by, why }) => [what, parts, by, why])).toEqual([
    ['made', [], ola.name, ''],
    ['changed', ['tytuł', 'treść'], boss.name, 'Uchwała 12'],
    ['changed', ['archiwum'], boss.name, ''],
    ['gone', [], boss.name, ''],
    ['back', [], ola.name, ''],
    ['gone', [], ola.name, ''],
  ]);
  expect((await meta(post.id))._bip_first).toEqual(first);
});
it('shows the card, the bar, the limits and the archive to visitors', async () => {
  const post = await entry({
    meta: {
      bip_maker: 'Skarbnik & spółka',
      bip_made: '2026-03-01',
      bip_archive: true,
      bip_limited: true,
      bip_limit_scope: 'Dane osób',
      bip_limit_law: 'art. 5 ust. 2',
      bip_limit_who: 'Wójt',
    },
  });
  const html = await contentHtml((await findPost(post.id))!);
  for (const part of [
    'https://www.gov.pl/web/bip',
    'Gmina &lt;Próbna&gt;',
    'Skarbnik &amp; spółka',
    '1 marca 2026',
    ola.name,
    'Informacja archiwalna',
    'art. 5 ust. 2',
    'name="type" value="bip"',
    'Rejestr zmian (1)',
  ])
    expect(html).toContain(part);
  const plain = await savePost({ type: 'post', title: 'Wpis', content: '<p>x</p>', status: 'publish' }, undefined, boss.id);
  expect(await contentHtml(plain)).not.toContain('bip-');
});
it('arranges subjects as a tree and moves old ones out of it', async () => {
  const parent = await entry({ title: 'Budżet', position: 1 });
  await entry({ title: 'Rok 2026', parent_id: parent.id });
  const old = await entry({ title: 'Rok 2001', parent_id: parent.id, meta: { bip_maker: 'x', bip_made: '2001-01-01', bip_archive: true } });
  await entry({ title: 'Sierota', parent_id: old.id });
  expect((await treeHtml()).replace(/<a [^>]*>|<\/a>/g, '')).toBe('<ul><li>Sierota</li><li>Budżet<ul><li>Rok 2026</li></ul></li></ul>');
  expect(await renderBlock('bip-archive', {}, null)).toContain('Rok 2001');
  expect(await renderBlock('bip-office', {}, null)).toContain('Rynek 1<br>00-001 Próbna');
});
it('makes a starting set once and points out what is missing', async () => {
  const screen = screens().find((item) => item.plugin === 'bip')!;
  const context = { url: new URL('http://x/admin/x/bip/check'), user: boss, params: new URLSearchParams() };
  expect(await screen.actions!.start(new FormData(), context)).toContain(String(START.length));
  const bare = await savePost({ type: 'bip', title: 'Bez metryczki', status: 'publish' }, undefined, boss.id);
  await savePost({ status: 'publish' }, (await findPost(bare.id - START.length))!.id, boss.id);
  const html = await screen.render(context);
  expect(html).toContain('Bez metryczki</a><br><small>kto wytworzył informację, data wytworzenia');
  expect(html).toMatch(/status ok">Osoba redagująca/);
  expect(html).toMatch(/status pending">Znak graficzny BIP/);
  const answer = await applyFilters('request', null, new URL('http://x/bip/'));
  expect(answer?.headers.get('location')).toBe('/bip/bip-menu/');
});
