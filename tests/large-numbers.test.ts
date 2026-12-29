import { expect, it } from 'vitest';
import { all, get, run } from '@/core/db';
import { freshSite } from './setup';

it('a number too large for a column finds nothing on every database', async () => {
  await freshSite();
  expect(await all('SELECT id FROM {posts} WHERE id = ?', 99_999_999_999)).toEqual([]);
  expect(await all('SELECT id FROM {posts} WHERE id = ? LIMIT ?', 9e15, 5)).toEqual([]);
  expect(await all('SELECT id FROM {posts} WHERE id IN (?, ?)', 1.5, 9e12)).toEqual([]);
  expect(Number((await get<{ n: number }>('SELECT COUNT(*) AS n FROM {posts} WHERE id = ?', 9e12))!.n)).toBe(0);
  expect((await run('UPDATE {posts} SET author_id = author_id WHERE id = ?', 9e12)).changes).toBe(0);
  expect(await all('SELECT id FROM {posts} LIMIT ? OFFSET ?', 10, 1e18)).toEqual([]);
});
