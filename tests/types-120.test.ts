import { afterEach, beforeEach, expect, it } from 'vitest';
import { all, get, insert, now, run } from '../src/core/db.ts';
import { exportConfig, importConfig } from '../src/core/config.ts';
import { addAction, removeAction } from '../src/core/hooks.ts';
import { option, setOption } from '../src/core/options.ts';
import { syncPlugins } from '../src/core/plugins.ts';
import { findPost, savePost, terms } from '../src/core/posts.ts';
import { resolve } from '../src/core/query.ts';
import { findRedirect } from '../src/core/redirects.ts';
import { renameInText, renameType, saveTypes } from '../src/core/rename-type.ts';
import { searchPosts } from '../src/core/search.ts';
import { sitemap } from '../src/core/sitemap.ts';
import { contentType, type ContentType, type Taxonomy } from '../src/core/types.ts';
import { escapeHtml } from '../src/core/util.ts';
import { freshSite } from './setup.ts';

const OFFER: ContentType = {
  name: 'offer',
  label: 'Oferty',
  singular: 'Oferta',
  slug: 'oferty',
  archive: true,
  supports: ['editor', 'excerpt'],
  taxonomies: ['branch'],
};
const BRANCH: Taxonomy = { name: 'branch', label: 'Branże', singular: 'Branża', slug: 'branza', hierarchical: true };
const block = (name: string, attributes: object): string =>
  `<div data-block="${name}" data-attrs="${escapeHtml(JSON.stringify(attributes))}"></div>`;

beforeEach(async () => {
  await freshSite();
  await setOption('content_types', [OFFER]);
  await setOption('taxonomies', [BRANCH]);
});
afterEach(async () => {
  removeAction('type.renamed');
  await setOption('active_plugins', []);
  syncPlugins();
});

it('moves everything that uses a type to its new technical name', async () => {
  await setOption('active_plugins', ['social', 'webhooks']);
  syncPlugins();
  await setOption('plugin_social', { types: 'post, offer' });
  await setOption('plugin_webhooks', {
    hooks: [{ url: 'https://example.com/', events: ['post.published'], only_types: ['post', 'offer'] }],
  });
  await setOption('roles', { ...option('roles'), seller: { label: 'Sprzedawca', caps: ['edit.offer', 'publish.offer', 'edit.post'] } });
  await setOption('seo', { ...option('seo'), title_offer: '%title%' });
  await setOption('layout_lock', ['offer']);
  await setOption('prefs_pins_1' as never, [{ url: '/admin/content/offer?status=draft', label: 'Oferty' }] as never);
  const entry = await savePost({ type: 'offer', title: 'Dach', status: 'publish', content: '<p>Papa offer</p>' });
  const page = await savePost({
    type: 'page',
    title: 'Lista',
    status: 'publish',
    content: `<p>offer</p>${block('listing', { type: 'offer', count: 6 })}`,
  });
  await insert('field_groups', {
    name: 'details',
    title: 'Szczegóły',
    active: 1,
    position: 0,
    location: JSON.stringify([[{ param: 'type', operator: '==', value: 'offer' }]]),
    fields: JSON.stringify([{ name: 'near', label: 'Podobne', type: 'relationship', postType: 'offer' }]),
  });
  await insert('plugin_records', {
    plugin: 'core',
    kind: 'view',
    ref: 'offer',
    data: JSON.stringify({ name: 'Moje', query: 'columns=term:branch', user: 1, shared: false }),
    created_at: now(),
  });
  const heard: string[][] = [];
  addAction('type.renamed', (...told) => void heard.push(told));

  expect(await renameType('type', 'offer', 'Oferta dachowa')).toBe('oferta_dachowa');

  expect((await findPost(entry.id))!.type).toBe('oferta_dachowa');
  expect((await findPost(entry.id))!.content).toContain('Papa offer');
  const text = (await findPost(page.id))!.content;
  expect(text).toContain('<p>offer</p>');
  expect(text).toContain('oferta_dachowa');
  expect(option('roles').seller.caps).toEqual(['edit.oferta_dachowa', 'publish.oferta_dachowa', 'edit.post']);
  expect(option<Record<string, any>>('seo', {})).toMatchObject({ title_oferta_dachowa: '%title%' });
  expect(option('seo')).not.toHaveProperty('title_offer');
  expect(option('layout_lock')).toEqual(['oferta_dachowa']);
  expect(option<any>('prefs_pins_1', [])[0].url).toBe('/admin/content/oferta_dachowa?status=draft');
  expect(option<any>('plugin_social', {}).types).toBe('post, oferta_dachowa');
  expect(option<any>('plugin_webhooks', {}).hooks[0].only_types).toEqual(['post', 'oferta_dachowa']);
  const group = (await get<any>("SELECT * FROM {field_groups} WHERE name = 'details'"))!;
  expect(group.location).toContain('oferta_dachowa');
  expect(group.fields).toContain('oferta_dachowa');
  expect((await get<any>("SELECT ref FROM {plugin_records} WHERE kind = 'view'"))!.ref).toBe('oferta_dachowa');
  expect(contentType('oferta_dachowa')).toMatchObject({ slug: 'oferty', was: ['offer'] });
  expect(contentType('offer')).toBeUndefined();
  expect(heard).toEqual([['type', 'offer', 'oferta_dachowa']]);
});

it('moves everything that uses a taxonomy to its new technical name', async () => {
  const entry = await savePost({ type: 'offer', title: 'Dach', status: 'publish', content: '', terms: { branch: ['Budowa'] } as never });
  const page = await savePost({
    type: 'page',
    title: 'Lista',
    content: block('listing', { type: 'offer', filters: ['term:branch'], shown: ['date', 'term:branch'] }),
  });
  await insert('plugin_records', {
    plugin: 'core',
    kind: 'view',
    ref: 'offer',
    data: JSON.stringify({ name: 'Moje', query: 'columns=date,term:branch,term:branch2', user: 1, shared: false }),
    created_at: now(),
  });
  await setOption('seo', { ...option('seo'), title_tax_branch: '%title%' });
  const before = await all('SELECT id FROM {terms} WHERE taxonomy = ?', 'branch');
  await renameType('taxonomy', 'branch', 'sector');
  expect(await all('SELECT id FROM {terms} WHERE taxonomy = ?', 'sector')).toEqual(before);
  expect(contentType('offer')!.taxonomies).toEqual(['sector']);
  expect((await findPost(page.id))!.content).not.toContain('branch');
  expect(option('seo')).toHaveProperty('title_tax_sector');
  expect((await get<any>("SELECT data FROM {plugin_records} WHERE kind = 'view'"))!.data).toContain('date,term:sector,term:branch2');
  expect((await terms('sector', null)).length).toBe(before.length);
  expect(entry.id).toBeGreaterThan(0);
});

it('takes no name that is in use, wrong or not of this site', async () => {
  await expect(renameType('type', 'offer', 'post')).rejects.toThrow('zajęta');
  await expect(renameType('type', 'offer', 'branch')).rejects.toThrow('zajęta');
  await expect(renameType('type', 'offer', '123')).rejects.toThrow('literą');
  await expect(renameType('type', 'post', 'news')).rejects.toThrow('w panelu');
  expect(option('content_types')).toEqual([OFFER]);
});

it('gives back the former state when a part of the change fails', async () => {
  const entry = await savePost({ type: 'offer', title: 'Dach', content: '' });
  await setOption('roles', { ...option('roles'), broken: { label: 'Zepsuta' } as never });
  await expect(renameType('type', 'offer', 'deal')).rejects.toThrow();
  expect((await findPost(entry.id))!.type).toBe('offer');
  expect(contentType('offer')).toBeTruthy();
});

it('tells a new name from a new type in the form', async () => {
  await savePost({ type: 'offer', title: 'Dach', status: 'publish', content: '' });
  expect(await saveTypes([{ ...OFFER, name: 'deal' }], [BRANCH])).toEqual([{ kind: 'type', from: 'offer', to: 'deal' }]);
  // Nothing tells whether this is the same type.
  await expect(saveTypes([{ ...OFFER, name: 'car', label: 'Auta', slug: 'auta' }], [BRANCH])).rejects.toThrow('Oferty');
  expect(contentType('deal')).toBeTruthy();
  // A type taken off the list is only hidden.
  expect(await saveTypes([], [BRANCH])).toEqual([]);
  expect(await all("SELECT id FROM {posts} WHERE type = 'deal'")).toHaveLength(1);
});

it('keeps choices of a form opened under the old name of a taxonomy', async () => {
  await saveTypes([OFFER], [{ ...BRANCH, name: 'sector' }]);
  expect(contentType('offer')!.taxonomies).toEqual(['sector']);
});

it('leads from former addresses of a type and a taxonomy', async () => {
  const entry = await savePost({ type: 'offer', title: 'Dach', slug: 'dach', status: 'publish', content: '' });
  await saveTypes([{ ...OFFER, slug: 'realizacje' }], [{ ...BRANCH, slug: 'sektor' }]);
  expect((await findRedirect('/oferty/dach/'))?.location).toBe('/realizacje/dach');
  expect((await findRedirect('/oferty/'))?.location).toBe('/realizacje/');
  expect((await findRedirect('/branza/budowa/'))?.location).toBe('/sektor/budowa');
  // The way back leaves no circle.
  await saveTypes([OFFER], [BRANCH]);
  expect(await findRedirect('/oferty/dach/')).toBeNull();
  expect((await findRedirect('/realizacje/dach/'))?.location).toBe('/oferty/dach');
  expect(entry.slug).toBe('dach');
});

it('carries a new name to another copy of the site with the files of settings', async () => {
  const entry = await savePost({ type: 'offer', title: 'Dach', content: '' });
  await renameType('type', 'offer', 'deal');
  const files = await exportConfig();
  // The other copy still has the old name.
  await run("UPDATE {posts} SET type = 'offer' WHERE id = ?", entry.id);
  await setOption('content_types', [OFFER]);
  await importConfig(files);
  expect((await findPost(entry.id))!.type).toBe('deal');
  expect(contentType('deal')).toBeTruthy();
});

it('leaves blocks alone whose settings only look like the name', () => {
  const html = block('listing', { type: 'post', title: 'offer' });
  expect(renameInText(html, { kind: 'type', from: 'offer', to: 'deal' })).toBe(html);
});

it('arranges the list of a type the way its settings say', async () => {
  for (const [title, position] of [
    ['Beta', 1],
    ['Alfa', 3],
    ['Gama', 2],
  ] as const)
    await savePost({ type: 'offer', title, position, status: 'publish', content: '<p>Blacharstwo</p>' });
  const titles = async (more: Partial<ContentType>): Promise<string[]> => {
    await setOption('content_types', [{ ...OFFER, ...more }]);
    return (await resolve(new URL('http://localhost/oferty/'))).result.posts.map((post) => post.title);
  };
  expect(await titles({ order: 'title' })).toEqual(['Alfa', 'Beta', 'Gama']);
  expect(await titles({ order: 'position' })).toEqual(['Beta', 'Gama', 'Alfa']);
  expect(await titles({ order: 'title', per_page: 2 })).toEqual(['Alfa', 'Beta']);
});

it('keeps an unlisted type out of the search and the site map, and its address working', async () => {
  await savePost({ type: 'offer', title: 'Blacharstwo', slug: 'blacharstwo', status: 'publish', content: '' });
  const found = async (): Promise<number> => (await searchPosts('blacharstwo')).total;
  expect(await found()).toBe(1);
  expect(await sitemap()).toContain('/oferty/blacharstwo');
  await setOption('content_types', [{ ...OFFER, unlisted: true }]);
  expect(await found()).toBe(0);
  expect(await sitemap()).not.toContain('/oferty/blacharstwo');
  expect((await resolve(new URL('http://localhost/oferty/blacharstwo/'))).kind).toBe('single');
});
