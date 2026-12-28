import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { digest, solve } from '../src/components/proof.ts';
import { trapHtml } from '../src/core/antispam.ts';
import { addComment, setCommentStatus } from '../src/core/comments.ts';
import { all, count, run } from '../src/core/db.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { savePost } from '../src/core/posts.ts';
import { examine, guess, isStrict, learn, noteHeld, pruneSpam, reasonsFor, type Sender } from '../src/core/spam.ts';
import { account, freshSite } from './setup.ts';

const hidden = (): Record<string, string> => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 5000);
  const html = trapHtml('comment');
  clock.mockRestore();
  return Object.fromEntries([...html.matchAll(/name="(stamp|check)" value="([^"]*)"/g)].map((match) => [match[1], match[2]]));
};
let salts = 0;
const sender = (text: string, more: Record<string, string> = {}, puzzle = true): Sender => {
  const values: Record<string, string> = { ...hidden(), ...more };
  if (puzzle && !values.work) values.work = solve(values.check, 12, String(++salts).padStart(16, '0'));
  return {
    purpose: 'comment',
    read: (name) => values[name] ?? '',
    address: '10.0.0.1',
    agent: 'test',
    author: 'Ola',
    email: 'ola@example.com',
    text,
  };
};
beforeEach(async () => {
  await freshSite();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const good = (text: string) => ({ author: 'Ola', email: 'ola@example.com', text });
const bad = (text: string) => ({ author: 'Win', email: 'x@spam.example', text });
const teach = async (): Promise<void> => {
  for (let at = 0; at < 10; at++) {
    await learn(`a:${at}`, bad(`Cheap pills and casino bonus ${at} https://pills.example/${at}`), true);
    await learn(`b:${at}`, good(`Thank you for the article about gardens, my tomatoes grow ${at}`), false);
  }
};

it('counts the same sum in the browser and on the server', () => {
  for (const text of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'y'.repeat(64), 'z'.repeat(200)])
    expect(digest(text)).toBe(createHash('sha256').update(text).digest().readUInt32BE(0));
});
it('lets people through and holds what fell into the trap or made the puzzle up', async () => {
  expect(await examine(sender('Hello there'))).toEqual({ state: 'ok', reasons: [] });
  // Without scripts there is no answer, and on a quiet day that is fine.
  expect((await examine(sender('Hello there', {}, false))).state).toBe('ok');
  expect(await examine(sender('Hello', { website_confirm: 'x' }))).toEqual({ state: 'hold', reasons: ['trap'] });
  expect(await examine(sender('Hello', { work: '0000000000000000.1' }))).toEqual({ state: 'hold', reasons: ['forged'] });
  const twice = sender('Hello');
  expect((await examine(twice)).state).toBe('ok');
  expect((await examine(twice)).reasons).toEqual(['forged']);
  expect((await examine({ ...sender('Hello'), read: () => '' })).state).toBe('retry');
});
it('learns from decisions, takes a lesson back and stores no words', async () => {
  expect(await guess(bad('casino pills'))).toBeNull();
  await teach();
  expect(await guess(bad('Best casino bonus and cheap pills https://pills.example/new'))).toBeGreaterThan(0.95);
  expect(await guess(good('My tomatoes in the gardens grow, thank you'))).toBeLessThan(0.2);
  expect(
    (await examine({ ...sender('Cheap pills, casino bonus https://pills.example/z'), author: 'Win', email: 'x@spam.example' })).reasons,
  ).toEqual(['learned']);
  expect(JSON.stringify(await all('SELECT * FROM {spam_words}'))).not.toMatch(/casino|tomatoes|example/);
  const total = async () => (await all<{ spam: number; good: number }>("SELECT spam, good FROM {spam_words} WHERE word = 'total'"))[0];
  await learn('a:0', bad('Cheap pills and casino bonus 0 https://pills.example/0'), true);
  expect(await total()).toMatchObject({ spam: 10, good: 10 });
  await learn('a:0', bad('Cheap pills and casino bonus 0 https://pills.example/0'), false);
  expect(await total()).toMatchObject({ spam: 9, good: 11 });
});
it('raises the guard during an attack and lowers it by itself', async () => {
  for (let at = 0; at < 19; at++) await noteHeld(`form:${at}`, ['trap']);
  expect(isStrict()).toBe(false);
  await noteHeld('form:19', ['trap']);
  expect(isStrict()).toBe(true);
  expect(await examine(sender('Hello', {}, false))).toEqual({ state: 'hold', reasons: ['work'] });
  expect((await examine(sender('Hello'))).state).toBe('ok');
  expect(trapHtml('comment')).toContain('data-bits="17"');
  await setOption('spam_until', new Date(Date.now() - 1000).toISOString());
  expect(isStrict()).toBe(false);
  await setOption('spam_guard', 'normal');
  await setOption('spam_until', new Date(Date.now() + 1e6).toISOString());
  expect(isStrict()).toBe(false);
});
it('asks outside services only when their keys are set, and goes on without them', async () => {
  const calls: string[] = [];
  let reply = (): Response => new Response('true');
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(new URL(url).host);
    return reply();
  });
  expect((await examine(sender('Hello'))).state).toBe('ok');
  expect(calls).toEqual([]);
  await setOption('spam_akismet', encrypt('key'));
  expect((await examine(sender('Hello'))).reasons).toEqual(['akismet']);
  reply = () => {
    throw new Error('away');
  };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect((await examine(sender('Hello'))).state).toBe('ok');
  await setOption('spam_akismet', '');
  await setOption('spam_turnstile_key', 'site');
  await setOption('spam_turnstile_secret', encrypt('secret'));
  expect((await examine(sender('Hello'))).reasons).toEqual(['turnstile']);
  reply = () => Response.json({ success: true });
  expect((await examine(sender('Hello', { 'cf-turnstile-response': 'x' }))).state).toBe('ok');
  expect(calls.at(-1)).toBe('challenges.cloudflare.com');
  vi.restoreAllMocks();
});
it('keeps a held comment with its reason until somebody decides', async () => {
  const boss = await account('boss', 'administrator');
  const post = await savePost({ type: 'post', status: 'publish', title: 'A' }, undefined, boss.id);
  const input = { author: 'Ola', email: 'ola@example.com', url: '', content: 'Hello', parent_id: null };
  const comment = await addComment(post, input, null, '10.0.0.1', ['trap']);
  expect(comment.status).toBe('spam');
  expect((await reasonsFor([`comment:${comment.id}`])).get(`comment:${comment.id}`)).toEqual(['trap']);
  await setCommentStatus(comment.id, 'approved');
  expect(await count("SELECT COUNT(*) FROM {spam_marks} WHERE name = ? AND value = 'good'", `lesson:comment:${comment.id}`)).toBe(1);
  await addComment(post, input, null, '10.0.0.1', ['trap']);
  await run("UPDATE {comments} SET created_at = '2020-01-01T00:00:00.000Z'");
  await pruneSpam();
  expect((await all('SELECT status FROM {comments}')).map((row) => row.status)).toEqual(['approved']);
});
