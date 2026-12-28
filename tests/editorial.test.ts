import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, count, run } from '../src/core/db.ts';
import { addFilter, applyFilters, removeOwner } from '../src/core/hooks.ts';
import { sendMail } from '../src/core/mail.ts';
import { addNote, deleteNote, listNotes, notesMark, resolveNote, returnPost, waitingFor } from '../src/core/notes.ts';
import { loadOptions, option, setOption } from '../src/core/options.ts';
import { cachedPage, keepPage, pageKey, watchContent } from '../src/core/page-cache.ts';
import { allowsHost, asOwner, declareNeeds, demand, describeNeeds, guardNetwork } from '../src/core/permissions.ts';
import { apiFor, stopPlugin } from '../src/core/plugins.ts';
import { findPost, permalink, savePost, workingText, type Post } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import { keepNotes } from '../src/core/merge.ts';
import { withoutNotes } from '../src/core/util.ts';
import { shareEntry, shareLinks, sharedEntry, stopSharing } from '../src/core/share.ts';
import { resolve } from '../src/core/query.ts';
import { findEntry } from '../src/core/service.ts';
import { visiblePattern, plainPattern, withPatterns } from '../src/core/patterns.ts';
import { contentTypes, PATTERN } from '../src/core/types.ts';
import type { User } from '../src/core/users.ts';
import { flushVitals, measure, report, speedReport, vitalsScript } from '../src/core/vitals.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
let writer: User;
let post: Post;
const sent = vi.fn<(message: { to: string }) => Promise<void>>(async () => undefined);
beforeEach(async () => {
  removeOwner('test');
  await freshSite();
  boss = await account('boss', 'editor');
  writer = await account('writer', 'contributor');
  post = await savePost({ type: 'post', status: 'pending', title: 'Draft', author_id: writer.id }, undefined, writer.id);
  sent.mockClear();
  addFilter('mail.transport', () => ({ name: 't', send: sent as never }), 10, 'test');
});

describe('patterns', () => {
  const use = (id: number): string => `<div class="block-dynamic" data-block="pattern" data-attrs="{&quot;id&quot;:${id}}"></div>`;
  it('show the same words everywhere and change everywhere at once', async () => {
    const pattern = await savePost(
      { type: PATTERN, status: 'publish', title: 'Footer', content: '<p class="is-wide">Call <strong>us</strong></p>' },
      undefined,
      boss.id,
    );
    const page = await savePost(
      { type: 'page', status: 'publish', title: 'P', content: `<p>a</p>${use(pattern.id)}<p>b</p>` },
      undefined,
      boss.id,
    );
    expect(await contentHtml(page)).toBe('<p>a</p><p class="is-wide">Call <strong>us</strong></p><p>b</p>');
    await savePost({ content: '<p>Write<ins data-suggest="added:a" data-by="x"> secretly</ins></p>' }, pattern.id, boss.id);
    expect(await contentHtml(page)).toBe('<p>a</p><p>Write</p><p>b</p>');
    await savePost({ status: 'draft' }, pattern.id, boss.id);
    expect(await contentHtml(page)).toBe('<p>a</p><p>b</p>');
  });
  it('end when they contain themselves, and show nothing but patterns', async () => {
    const one = await savePost({ type: PATTERN, status: 'publish', title: 'One', content: '<p>1</p>' }, undefined, boss.id);
    const two = await savePost({ type: PATTERN, status: 'publish', title: 'Two', content: `<p>2</p>${use(one.id)}` }, undefined, boss.id);
    await savePost({ content: `<p>1</p>${use(two.id)}${use(post.id)}` }, one.id, boss.id);
    const page = await savePost({ type: 'page', status: 'publish', title: 'P', content: use(one.id) }, undefined, boss.id);
    expect(await contentHtml(page)).toBe('<p>1</p><p>2</p>');
  });
  it('are written out whole for a copy, go along in a package, and keep the original while a translation is a draft', async () => {
    await setOption('languages', ['de']);
    const inner = await savePost({ type: PATTERN, status: 'publish', title: 'Inner', content: '<p>in</p>' }, undefined, boss.id);
    const outer = await savePost(
      { type: PATTERN, status: 'publish', title: 'Outer', content: `<p>out</p>${use(inner.id)}` },
      undefined,
      boss.id,
    );
    expect(await plainPattern(outer)).toBe('<p>out</p><p>in</p>');
    const page = await savePost({ type: 'page', status: 'publish', title: 'P', content: use(outer.id) }, undefined, boss.id);
    expect((await withPatterns([page.id])).sort()).toEqual([inner.id, outer.id, page.id].sort());
    const german = await savePost(
      { type: PATTERN, status: 'draft', title: 'Innen', content: '<p>drin</p>', language: 'de', translates: inner.id },
      undefined,
      boss.id,
    );
    expect((await visiblePattern(inner.id, 'de'))!.id).toBe(inner.id);
    await savePost({ status: 'publish' }, german.id, boss.id);
    expect((await visiblePattern(inner.id, 'de'))!.id).toBe(german.id);
    expect(await withPatterns([page.id])).toContain(german.id);
  });
  it('have no page, no search result and no place in the interfaces', async () => {
    const pattern = await savePost(
      { type: PATTERN, status: 'publish', title: 'Unique words', content: '<p>Unique words</p>' },
      undefined,
      boss.id,
    );
    expect((await resolve(new URL(`http://x${await permalink(pattern)}`))).kind).toBe('404');
    expect((await resolve(new URL('http://x/szukaj/?q=Unique'))).result.total).toBe(0);
    expect(contentTypes().map((type) => type.name)).not.toContain(PATTERN);
    await expect(findEntry({ user: null, writes: false, via: 'API', address: '' }, PATTERN, pattern.id)).rejects.toMatchObject({
      status: 404,
    });
  });
});
describe('preview links', () => {
  it('open one entry until they end or are switched off', async () => {
    const secret = await savePost({ type: 'post', title: 'Plan', content: '<p>x</p>', password: 'pass' }, undefined, boss.id);
    const token = (await shareEntry(boss, secret, 7)).url.split('/').pop()!;
    expect(await sharedEntry(token, true)).toMatchObject({ id: secret.id, password: null, comments_open: 0 });
    expect(await sharedEntry(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`)).toBeUndefined();
    expect(await sharedEntry(null)).toBeUndefined();
    const [link] = await shareLinks(secret.id);
    expect(link).toMatchObject({ author: 'boss', opened: 1 });
    expect(JSON.stringify(await all('SELECT * FROM {share_links}'))).not.toContain(token);
    await stopSharing(post.id, link.id);
    expect(await sharedEntry(token)).toBeDefined();
    await stopSharing(secret.id, link.id);
    expect(await sharedEntry(token)).toBeUndefined();
    const old = (await shareEntry(boss, secret, 1)).url.split('/').pop();
    await run('UPDATE {share_links} SET expires_at = ?', '2020-01-01T00:00:00.000Z');
    expect(await sharedEntry(old)).toBeUndefined();
    const closed = (await shareEntry(boss, secret, 1)).url.split('/').pop();
    await savePost({ title: 'Still open' }, secret.id, boss.id);
    expect(await sharedEntry(closed)).toBeDefined();
    await savePost({ status: 'private' }, secret.id, boss.id);
    expect(await sharedEntry(closed)).toBeUndefined();
    await expect(shareEntry(boss, secret, 3650)).rejects.toThrow('jak długo');
  });
});
describe('remarks', () => {
  it('stand by their words, which visitors see without a trace of them', async () => {
    const [note] = await addNote(post, boss, 'Check this', null, { quote: '  two\n words ' });
    expect(note.quote).toBe('two words');
    const html = `<p>one <span data-note="${note.id}">two <strong>words</strong></span> <span class="ink-accent">red <span data-note="x1" onclick="a()">deep</span></span></p>`;
    const saved = await savePost({ content: html, status: 'publish' }, post.id, boss.id);
    expect(workingText(saved)).toContain(`<span data-note="${note.id}">two <strong>words</strong></span>`);
    expect(workingText(saved)).not.toContain('onclick');
    expect(saved.content).not.toContain('data-note');
    expect(await contentHtml(saved)).toBe('<p>one two <strong>words</strong> <span class="ink-accent">red deep</span></p>');
    expect(withoutNotes('<span class="ink-accent" title="About data-note=42">a</span>')).toBe(
      '<span class="ink-accent" title="About data-note=42">a</span>',
    );
    expect(withoutNotes('<span class="ink-accent" data-note="4">a <span data-note="5">b</span></span>')).toBe(
      '<span class="ink-accent">a b</span>',
    );
    expect(keepNotes('<p>new</p><p>one two</p>', '<p>one <span data-note="4">two</span></p>')).toBe(
      '<p>new</p><p>one <span data-note="4">two</span></p>',
    );
    const before = await notesMark(post.id);
    await resolveNote(post, note.id, true);
    expect(await notesMark(post.id)).not.toBe(before);
  });
  it('reach the people they concern and wait until they answer', async () => {
    await addNote(post, boss, 'Hi @writer, @nobody and boss@example.com');
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent.mock.calls[0][0].to).toBe('writer@example.com');
    const [note] = (await waitingFor(writer)).notes;
    expect(note).toMatchObject({ author: 'boss', post: { id: post.id } });
    await addNote(post, writer, 'Done', note.id);
    expect((await waitingFor(writer)).notes).toEqual([]);
    expect((await waitingFor(boss)).notes).toHaveLength(1);
    await resolveNote(post, note.id, true);
    expect((await waitingFor(boss)).notes).toEqual([]);
  });
  it('give an entry back and take it again', async () => {
    expect((await waitingFor(boss)).review).toHaveLength(1);
    await expect(returnPost(post, writer, 'x')).rejects.toThrow();
    await expect(returnPost(post, boss, ' ')).rejects.toThrow();
    await returnPost(post, boss, 'Add a source');
    expect((await findPost(post.id))!.status).toBe('revise');
    expect(await waitingFor(writer)).toMatchObject({ revise: [{ id: post.id }], notes: [{ content: 'Add a source' }] });
    expect((await waitingFor(boss)).review).toEqual([]);
  });
  it('belong to their authors and to the entry', async () => {
    const [note] = await addNote(post, boss, 'Mine');
    await expect(deleteNote(post, note.id, writer)).rejects.toThrow();
    const other = await savePost({ type: 'post', title: 'Other' }, undefined, boss.id);
    await expect(deleteNote(other, note.id, boss)).rejects.toThrow();
    await expect(addNote(other, boss, 'x', note.id)).rejects.toThrow();
    await run('DELETE FROM {posts} WHERE id = ?', post.id);
    expect(await listNotes(post.id)).toEqual([]);
  });
});

describe('needs of plugins', () => {
  afterEach(() => stopPlugin('demo'));
  it('decide what a plugin may use', async () => {
    expect(allowsHost(['api.example.com', '*.cdn.example.com'], 'a.cdn.example.com')).toBe(true);
    expect(allowsHost(['*.example.com'], 'badexample.com')).toBe(false);
    expect(describeNeeds()).toEqual([]);
    const api = apiFor('demo');
    declareNeeds('demo', { network: ['127.0.0.1'] });
    expect(() => api.schedule('a', 'A', () => 1)).toThrow();
    expect(() => api.dataDir()).toThrow();
    await expect(api.users()).rejects.toThrow();
    declareNeeds('demo', { schedule: true, accounts: true });
    api.schedule('a', 'A', () => 1);
    expect(await api.users()).toHaveLength(2);
    expect(() => demand('mail')).not.toThrow();
  });
  it('follow the code of a plugin wherever it runs', async () => {
    guardNetwork();
    declareNeeds('demo', {});
    const message = { to: 'a@example.com', subject: 's', html: 'x' };
    await expect(
      asOwner('demo', async () => {
        await Promise.resolve();
        return sendMail(message);
      }),
    ).rejects.toThrow(/demo/);
    await expect(asOwner('demo', () => fetch('https://api.example.com/'))).rejects.toThrow(/api\.example\.com/);
    const silent = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    apiFor('demo').addFilter('robots', async (text) => {
      await fetch('https://api.example.com/');
      return `${text}!`;
    });
    expect(await applyFilters('robots', 'x')).toBe('x');
    silent.mockRestore();
    declareNeeds('demo', { mail: true });
    expect(await asOwner('demo', () => sendMail(message))).toBe('sent');
    expect(await asOwner('demo', () => asOwner('core', () => sendMail(message)))).toBe('sent');
  });
});

describe('kept pages', () => {
  const ask = (path: string, headers = {}, method = 'GET') => {
    const url = new URL(path, 'https://a.example');
    return pageKey(new Request(url, { headers: { host: 'a.example', ...headers }, method }), url);
  };
  const page = (headers = {}, status = 200) => new Response('<p>x</p>', { status, headers: { 'Content-Type': 'text/html', ...headers } });
  // The cache rests in development, which is how tests run.
  beforeEach(() => {
    vi.stubEnv('DEV', false);
    watchContent();
  });
  afterEach(() => vi.unstubAllEnvs());
  it('are only those that look the same to everybody', async () => {
    expect(await ask('/a/')).toBe('a.example/a/');
    for (const other of [ask('/a/?q=1'), ask('/a/', { cookie: 'x=1; pressa_session=2' }), ask('/a/', {}, 'POST')])
      expect(await other).toBe('');
    addFilter('cache.page', (keep, url) => keep && url.pathname !== '/luck/', 10, 'test');
    expect(await ask('/luck/')).toBe('');
    await setOption('cache_pages', false);
    expect(await ask('/a/')).toBe('');
  });
  it('leave after any change of the content', async () => {
    const key = await ask('/a/');
    await keepPage(key, page(), false);
    expect(await cachedPage(key)?.text()).toBe('<p>x</p>');
    const map = `${key}sitemap.xml`;
    await keepPage(map, new Response('<urlset/>', { headers: { 'content-type': 'application/xml; charset=utf-8' } }), false);
    expect(cachedPage(map)?.headers.get('content-type')).toContain('xml');
    await keepPage(`${key}data`, new Response('{}', { headers: { 'content-type': 'application/json' } }), false);
    expect(cachedPage(`${key}data`)).toBeNull();
    await setOption('schedule_off', []);
    expect(cachedPage(key)).not.toBeNull();
    // What visitors cannot see changes nothing for them.
    await savePost({ title: 'New' }, post.id, boss.id);
    expect(cachedPage(key)).not.toBeNull();
    await savePost({ status: 'publish' }, post.id, boss.id);
    expect(cachedPage(key)).toBeNull();
    for (const [response, personal] of [
      [page(), true],
      [page({ 'Set-Cookie': 'a=1' }), false],
      [page({}, 404), false],
      [page({ 'Cache-Control': 'no-store' }), false],
    ] as const) {
      await keepPage(key, response, personal);
      expect(cachedPage(key)).toBeNull();
    }
    await keepPage(key, page(), false);
    // Another process changed something and this one reads the options with its next request.
    await run("UPDATE {options} SET value = '\"other\"' WHERE name = 'content_version'");
    await loadOptions();
    expect(option('content_version', '')).toBe('other');
    expect(cachedPage(key)).toBeNull();
  });
});

describe('speed', () => {
  it('takes signed reports only and grades pages', async () => {
    const data = JSON.parse(vitalsScript('/a/').match(/const d=(\{.*?\});/)![1]);
    expect(report({ ...data, path: '/b/', lcp: 1 })).toBe(false);
    expect(report({ lcp: 1 })).toBe(false);
    for (const lcp of [1000, 1000, 1000, 9000]) report({ ...data, lcp, cls: 300, inp: 0 });
    measure('/a/', 'lcp', -5);
    measure('/a/', 'lcp', NaN);
    await flushVitals();
    expect(await speedReport()).toEqual([{ path: '/a/', views: 4, values: { lcp: 1000, cls: 300 }, grade: 'bad' }]);
    await setOption('vitals', false);
    expect(vitalsScript('/a/')).toBe('');
    measure('/a/', 'lcp', 5);
    await flushVitals();
    expect(await count('SELECT COUNT(*) FROM {vitals}')).toBe(8);
    expect(Object.keys((await all('SELECT * FROM {vitals}'))[0]).sort()).toEqual(['created_at', 'id', 'metric', 'path', 'value']);
  });
});
