import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiFor, postActions, savePluginSettings, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, meta, postTerms, savePost, saveTerm, type Post } from '../src/core/posts.ts';
import { all } from '../src/core/db.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let ola: User;
const on = async (...slugs: string[]): Promise<void> => {
  for (const slug of slugs) {
    stopPlugin(slug);
    await togglePlugin(slug, true);
  }
};
beforeEach(async () => {
  await freshSite();
  await setOption('active_plugins', []);
  syncPlugins();
  await setOption('site_url', 'https://example.com');
  await setOption('timezone', 'Europe/Warsaw');
  ola = await account('ola', 'administrator');
});
afterEach(async () => {
  await setOption('active_plugins', []);
  syncPlugins();
});

describe('a copy of an entry', () => {
  const copy = async (post: Post): Promise<Post> => {
    const [, action] = postActions().find(([key]) => key === 'duplicate-post/duplicate')!;
    await action.run((await findPost(post.id))!, ola);
    const [last] = await all<Post>('SELECT * FROM {posts} ORDER BY id DESC LIMIT 1');
    expect(last.id).not.toBe(post.id);
    return last;
  };
  const source = async (more: Record<string, unknown> = {}): Promise<Post> =>
    savePost({
      type: 'post',
      status: 'publish',
      title: 'Oryginał',
      content: '<p>Tekst</p>',
      excerpt: 'Krótko',
      author_id: ola.id,
      meta: { kolor: 'zielony', seo_title: 'Tytuł do Google', _social_sent: ['facebook'], _old_slugs: ['stary'], _bip_first: { at: 'x' } },
      ...more,
    });

  it('keeps fields and leaves the history of the original behind', async () => {
    await on('duplicate-post');
    const made = await copy(await source());
    expect(made).toMatchObject({ title: 'Oryginał (kopia)', status: 'draft', content: '<p>Tekst</p>', excerpt: 'Krótko' });
    const values = await meta(made.id);
    expect(values).toMatchObject({ kolor: 'zielony', seo_title: 'Tytuł do Google' });
    expect(Object.keys(values).filter((name) => name.startsWith('_') && name !== '_checklist')).toEqual([]);
  });

  it('stays closed to the same people and in the same language', async () => {
    await setOption('languages', ['pl', 'en']);
    await on('duplicate-post');
    const made = await copy(await source({ language: 'en', password: 'sezam', closed: 'users' }));
    expect(made).toMatchObject({ language: 'en', password: 'sezam', closed: 'users' });
  });

  it('leaves out values that may stand in one entry only', async () => {
    await on('duplicate-post');
    apiFor('duplicate-post').addPostFields('Znaki', [{ name: 'numer', label: 'Numer', type: 'text', unique: true }]);
    const made = await copy(await source({ meta: { numer: 'A-1', kolor: 'zielony' } }));
    expect(await meta(made.id)).toMatchObject({ kolor: 'zielony' });
    expect((await meta(made.id)).numer).toBeUndefined();
  });

  it('takes only the parts chosen in the settings', async () => {
    await on('duplicate-post');
    const term = await saveTerm({ taxonomy: 'category', name: 'Sport' });
    const post = await source({ terms: { category: [term] } });
    expect((await postTerms((await copy(post)).id, 'category')).map((item) => item.name)).toEqual(['Sport']);
    await savePluginSettings('duplicate-post', { parts: ['fields'] });
    const made = await copy(post);
    expect(made).toMatchObject({ content: '', excerpt: '', title: 'Oryginał (kopia)' });
    expect(await postTerms(made.id, 'category')).toEqual([]);
    const values = await meta(made.id);
    expect(values.kolor).toBe('zielony');
    expect(values.seo_title).toBeUndefined();
    await savePluginSettings('duplicate-post', { parts: ['seo'] });
    expect(await meta((await copy(post)).id)).toMatchObject({ seo_title: 'Tytuł do Google' });
    expect((await meta((await copy(post)).id)).kolor).toBeUndefined();
  });
});

describe('scripts of pages', () => {
  it('ask for addresses of plugins with the folder of the site in front', () => {
    for (const slug of [
      'newsroom',
      'podcast',
      'directory',
      'people',
      'papers',
      'jobs',
      'works',
      'school',
      'club',
      'parish',
      'office',
      'bip',
      'fields',
    ]) {
      const file = `plugins/${slug}/client.ts`;
      if (existsSync(file)) expect([slug, readFileSync(file, 'utf8').match(/['"`]\/pressa\//g)]).toEqual([slug, null]);
    }
  });
});
