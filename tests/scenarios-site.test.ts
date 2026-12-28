import { beforeEach, describe, expect, it } from 'vitest';
import { all, count, run } from '../src/core/db.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, permalink, savePost, uniqueSlug } from '../src/core/posts.ts';
import { cleanPath, findRedirect, listRedirects, saveRedirect } from '../src/core/redirects.ts';
import { roles } from '../src/core/roles.ts';
import { searchPosts, updateIndex } from '../src/core/search.ts';
import { createToken, listTokens, removeToken } from '../src/core/tokens.ts';
import { saveUser, type User } from '../src/core/users.ts';
import { ALL } from '../src/pages/api/v1/[...path].ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  await setOption('api_rest', true);
});
const call = async (
  method: string,
  path: string,
  key = '',
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; data: any; again: boolean }> => {
  const url = new URL(`http://localhost:4321/api/v1${path}`);
  const request = new Request(url, {
    method,
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = (await ALL({
    url,
    request,
    locals: { address: '127.0.0.1', user: null },
    params: { path: url.pathname.replace(/^\/api\/v1\/?/, '') },
  } as any)) as Response;
  return { status: response.status, data: await response.json().catch(() => null), again: response.headers.has('idempotency-replayed') };
};
const keyFor = async (user: User, writes = true): Promise<string> => createToken(user, 'test', writes, 30);
const posts = (): Promise<number> => count('SELECT COUNT(*) FROM {posts}');

describe('a request sent again', () => {
  it('under the same name makes one thing and gets the same answer', async () => {
    const key = await keyFor(boss);
    const name = { 'Idempotency-Key': 'order-2026-0001' };
    const first = await call('POST', '/content/post', key, { title: 'Jeden' }, name);
    const second = await call('POST', '/content/post', key, { title: 'Jeden' }, name);
    expect([first.status, second.status, second.data.id === first.data.id, first.again, second.again, await posts()]).toEqual([
      201,
      201,
      true,
      false,
      true,
      1,
    ]);
    expect((await call('POST', '/content/post', key, { title: 'Inny' }, name)).status).toBe(422);
    await call('POST', '/content/post', key, { title: 'Jeden' });
    expect(await posts()).toBe(2);
  });
  it('at the same moment still makes one thing', async () => {
    const key = await keyFor(boss);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => call('POST', '/content/post', key, { title: 'Raz' }, { 'Idempotency-Key': 'at-the-same-moment' })),
    );
    expect(await posts()).toBe(1);
    expect(results.every((item) => [201, 409].includes(item.status))).toBe(true);
  });
  it('after a refusal may be put right, and never shows the answer of somebody else', async () => {
    const [mine, theirs] = [await keyFor(boss), await keyFor(await account('other', 'administrator'))];
    const name = { 'Idempotency-Key': 'shared-name-1' };
    expect((await call('POST', '/content/nothing', mine, { title: 'x' }, name)).status).toBeGreaterThanOrEqual(400);
    const one = await call('POST', '/content/post', mine, { title: 'Moje' }, name);
    const two = await call('POST', '/content/post', theirs, { title: 'Moje' }, name);
    expect([one.status, two.status, one.data.id !== two.data.id]).toEqual([201, 201, true]);
    expect((await call('POST', '/content/post', '', { title: 'x' }, name)).status).toBe(401);
    expect((await call('POST', '/content/post', mine, { title: 'x' }, { 'Idempotency-Key': 'a b' })).status).toBe(400);
  });
});

describe('a key of the API', () => {
  it('never shows more than its owner may see, and stops at once when it is taken back', async () => {
    const { author: role } = roles();
    await setOption('roles', { author: { ...role, caps: [...role.caps, 'use_api'] } } as never);
    const author = await account('author', 'author');
    const hidden = await savePost({ type: 'post', status: 'draft', title: 'Cudzy szkic' }, undefined, boss.id);
    const key = await keyFor(author);
    expect((await call('GET', `/content/post/${hidden.id}`, key)).status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify((await call('GET', '/content/post?status=draft', key)).data)).not.toContain('Cudzy szkic');
    expect((await call('POST', '/content/post', key, { title: 'Mój' })).status).toBe(201);
    await saveUser({ login: 'author', email: 'author@example.com', name: 'author', role: 'subscriber' }, author.id);
    expect((await call('POST', '/content/post', key, { title: 'Już nie' })).status).toBeGreaterThanOrEqual(400);
    const own = await keyFor(boss);
    expect((await call('GET', `/content/post/${hidden.id}`, own)).status).toBe(200);
    for (const token of await listTokens(boss.id)) await removeToken(boss.id, token.id);
    expect((await call('GET', `/content/post/${hidden.id}`, own)).status).toBe(401);
  });
});

describe('redirects', () => {
  it('never go round, whatever a thousand random rules say', async () => {
    let seed = 7;
    const random = (most: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % most;
    };
    const place = (): string => `/${'abcdefghij'[random(10)]}${random(3) ? `/${'xyz'[random(3)]}${random(4)}` : ''}`;
    let refused = 0;
    for (let turn = 0; turn < 1000; turn++)
      await saveRedirect({ source: `${place()}${random(8) ? '' : '/*'}`, target: `${place()}/`, code: 301 }).catch(() => {
        refused++;
      });
    expect((await listRedirects('', 1, 1)).total).toBeGreaterThan(20);
    expect(refused).toBeGreaterThan(0);
    for (const letter of 'abcdefghij')
      for (const tail of ['', '/x0', '/y1', '/z3', '/q']) {
        let path = `/${letter}${tail}`;
        const seen = new Set<string>();
        for (let step = 0; ; step++) {
          const answer = await findRedirect(path);
          if (!answer) break;
          expect(seen.has(path), `${letter}${tail} goes round`).toBe(false);
          expect(step).toBeLessThan(20);
          seen.add(path);
          path = cleanPath(answer.location);
        }
      }
  }, 60_000);
});

describe('search', () => {
  it('works while its index is made anew', async () => {
    for (let index = 0; index < 5; index++)
      await savePost(
        { type: 'post', status: 'publish', title: `Zamek numer ${index}`, content: '<p>Historia zamku.</p>' },
        undefined,
        boss.id,
      );
    await updateIndex();
    await run('DELETE FROM {search_words}');
    await run('DELETE FROM {search_state}');
    const [during] = await Promise.all([searchPosts('zamek'), updateIndex()]);
    expect(during.total).toBe(5);
    expect((await searchPosts('zamek')).total).toBe(5);
  });
  it('survives signs nobody expects', async () => {
    for (const odd of ['%', '_', "'", '"', '\\', '(((', 'a'.repeat(4000), '👩‍👩‍👧', '日本語', '\u0000', '-- drop'])
      expect((await searchPosts(odd)).total, JSON.stringify(odd.slice(0, 9))).toBeGreaterThanOrEqual(0);
  });
});

describe('addresses and languages', () => {
  it('keep letters of every script and stay the same after another save', async () => {
    for (const title of ['Zażółć gęślą jaźń', 'Привет мир', '日本語の記事', '👍', 'الأخبار']) {
      const post = await savePost({ type: 'post', status: 'publish', title }, undefined, boss.id);
      const before = await permalink(post);
      expect(post.slug, title).not.toBe('');
      expect(encodeURI(decodeURI(before)), title).toBe(before.includes('%') ? before : encodeURI(before));
      await savePost({ title: `${title} 2`, content: '<p>x</p>' }, post.id, boss.id);
      expect(await permalink((await findPost(post.id))!), title).toBe(before);
    }
    expect(new Set((await all<{ slug: string }>('SELECT slug FROM {posts}')).map((row) => row.slug)).size).toBe(5);
  });
  it('give two entries saved at the same moment two addresses', async () => {
    const saved = await Promise.all(
      Array.from({ length: 5 }, () => savePost({ type: 'post', status: 'publish', title: 'Ten sam' }, undefined, boss.id)),
    );
    expect(new Set(saved.map((post) => post.slug)).size).toBe(5);
    expect(await uniqueSlug('ten-sam', 'post')).not.toBe('ten-sam');
  });
  it('keep the content of a language that was switched off', async () => {
    await setOption('languages', ['pl', 'en']);
    const post = await savePost({ type: 'post', status: 'publish', title: 'English', language: 'en' }, undefined, boss.id);
    await setOption('languages', ['pl']);
    expect(await findPost(post.id)).toMatchObject({ title: 'English', language: 'en', status: 'publish' });
    await setOption('languages', ['pl', 'en']);
    expect(await permalink((await findPost(post.id))!)).toContain('/en/');
  });
});
