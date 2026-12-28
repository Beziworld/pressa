import { afterEach, beforeEach, expect, it } from 'vitest';
import { readFindings } from '../plugins/consent/plugin.ts';
import { vendorOf } from '../plugins/consent/vendors.ts';
import { all, insert } from '../src/core/db.ts';
import { applyFilters, type PageContext } from '../src/core/hooks.ts';
import { withLanguage } from '../src/core/i18n.ts';
import { setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins } from '../src/core/plugins.ts';
import { pruneContacts } from '../src/core/privacy.ts';
import { draftPolicy, policyText } from '../src/core/policy.ts';
import { savePost } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import { account, freshSite } from './setup.ts';

const context = {} as PageContext;
async function use(...slugs: string[]): Promise<void> {
  for (const slug of ['consent', 'insert-code', 'forms']) stopPlugin(slug);
  await setOption('active_plugins', slugs);
  syncPlugins();
}
beforeEach(async () => {
  await freshSite();
  await setOption('plugin_insert-code', {
    head: '<script src="https://stats.example/a.js"></script>',
    head_for: 'statistics',
    footer: '<script>needed()</script>',
    footer_for: '',
  });
});
afterEach(() => use());

it('holds back code that needs a consent, and only that', async () => {
  await use('insert-code');
  expect(await applyFilters('head', '', context)).not.toContain('<template');
  await use('insert-code', 'consent');
  expect((await applyFilters('head', '', context)).trim()).toBe(
    '<template data-consent="statistics"><script src="https://stats.example/a.js"></script></template>',
  );
  expect(await applyFilters('footer', '', context)).toContain('\n<script>needed()</script>');
});
it('puts a button in the place of a film and leaves the address to follow', async () => {
  const boss = await account('boss', 'administrator');
  const post = await savePost(
    { type: 'post', title: 'A', content: '<p>https://www.youtube.com/watch?v=abcdefghijk</p>' },
    undefined,
    boss.id,
  );
  await use();
  expect(await contentHtml(post)).toMatch(/^<div class="embed"><iframe/);
  await use('consent');
  const html = await contentHtml(post);
  expect(html.replace(/<template[\s\S]*?<\/template>/g, '')).not.toContain('<iframe');
  expect(html).toContain('youtube.com');
  await setOption('plugin_consent', { media: false });
  expect(await contentHtml(post)).not.toContain('<template');
});
it('gives both answers the same form', async () => {
  await use('consent');
  const [, answers] = /<div class="consent-answers">(.*?)<\/div>/.exec(await applyFilters('footer', '', context))!;
  const buttons = [...answers.matchAll(/<button ([^>]*)>/g)].map((match) => match[1].replace(/data-consent-\w+/, ''));
  expect(buttons).toHaveLength(2);
  expect(buttons[0]).toBe(buttons[1]);
});
it('asks once, whatever the language of the page', async () => {
  await setOption('languages', ['en']);
  await use('consent');
  const version = async (code: string) =>
    /data-version="(\w+)"/.exec(await withLanguage(code, true, () => applyFilters('footer', '', context)))![1];
  expect(await version('en')).toBe(await version('pl'));
});
it('records an answer without anything about the person', async () => {
  await use('consent');
  const version = /data-version="(\w+)"/.exec(await applyFilters('footer', '', context))![1];
  const save = (body: unknown) => {
    const url = new URL('http://localhost/pressa/consent/save');
    return pluginRoute('consent/save')!({
      request: new Request(url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
      url,
      user: null,
      address: '1.2.3.4',
      sure: false,
    });
  };
  const id = '3f2b0c9e-1111-4222-8333-444455556666';
  for (const bad of ['x', { id: 'me', version, choices: {} }, { id, version: 'old', choices: {} }])
    expect((await save(bad)).status).toBe(204);
  await save({ id, version, choices: { statistics: true, marketing: false, other: true, media: 'yes' }, email: 'a@b.pl' });
  const rows = await all<{ ref: string; data: string }>("SELECT ref, data FROM {plugin_records} WHERE plugin = 'consent'");
  expect(rows.map((row) => [row.ref, JSON.parse(row.data)])).toEqual([[id, { version, choices: { statistics: true, marketing: false } }]]);
});
it('drafts a policy from what the site does', async () => {
  const boss = await account('boss', 'administrator');
  await setOption('comments_enabled', false);
  await use();
  const plain = await policyText();
  expect([plain.includes('<h2>Formularze</h2>'), plain.includes('<h2>Komentarze</h2>')]).toEqual([false, false]);
  await setOption('plugin_forms', { keep_days: 77 });
  await use('forms', 'consent', 'insert-code');
  const full = await policyText();
  expect(full).toContain('po 77 dniach');
  expect(full).toContain('dopiero po Twojej zgodzie');
  expect(await draftPolicy(boss.id)).toMatchObject({ type: 'page', status: 'draft', title: 'Polityka prywatności' });
});
it('sorts what a scan has found and keeps nothing it did not expect', () => {
  const page = ['/'];
  const text = JSON.stringify({
    none: { hosts: { 'fonts.googleapis.com': page, '<b>': page }, traces: { _ga: page } },
    all: { hosts: { 'fonts.googleapis.com': page, 'www.youtube.com': ['/film/'] }, traces: { _ga: page, _fbp: page } },
    before: ['_ga'],
    pages: 4,
  });
  expect(readFindings(text)).toEqual({
    pages: 4,
    found: [
      { name: '_ga', kind: 'trace', vendor: 'Google Analytics', early: true, known: true, pages: page },
      { name: 'fonts.googleapis.com', kind: 'host', vendor: 'Google Fonts', early: true, known: false, pages: page },
      { name: '_fbp', kind: 'trace', vendor: 'Meta (Facebook)', early: false, known: false, pages: page },
      { name: 'www.youtube.com', kind: 'host', vendor: 'YouTube', early: false, known: false, pages: ['/film/'] },
    ],
  });
  expect(() => readFindings('x')).toThrow();
  expect(vendorOf('www.youtube.com')).toEqual({ name: 'YouTube', purpose: 'media' });
  expect(vendorOf('notyoutube.com').name).toBe('');
});
it('forgets how to reach people who commented long ago, only when asked to', async () => {
  const boss = await account('boss', 'administrator');
  const post = await savePost({ type: 'post', title: 'A' }, undefined, boss.id);
  for (const created_at of ['2020-01-01T00:00:00.000Z', new Date().toISOString()])
    await insert('comments', {
      post_id: post.id,
      parent_id: null,
      user_id: null,
      author: 'Ola',
      email: 'ola@example.com',
      url: '',
      content: 'x',
      status: 'approved',
      created_at,
    });
  expect(await pruneContacts()).toBe(0);
  await setOption('contact_days', 365);
  expect(await pruneContacts()).toBe(1);
  expect((await all('SELECT author, email FROM {comments} ORDER BY id')).map((row) => [row.author, row.email])).toEqual([
    ['Ola', ''],
    ['Ola', 'ola@example.com'],
  ]);
});
