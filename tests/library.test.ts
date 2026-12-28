import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { judge, trapHtml } from '../src/core/antispam.ts';
import { addComment, setCommentStatus } from '../src/core/comments.ts';
import { count, dataDir, run } from '../src/core/db.ts';
import { changeFolder, createFolder, deleteFolder, folderTree, moveToFolder } from '../src/core/folders.ts';
import { findMedia, listMedia, storeFile, trashMedia, type Media } from '../src/core/media.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, savePost, trashPost, type Post } from '../src/core/posts.ts';
import { mediaFolders, searchMedia } from '../src/core/service.ts';
import { pruneTrash } from '../src/core/trash.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
let file: Media;
beforeEach(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  file = await storeFile(
    'a.png',
    await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000' } })
      .png()
      .toBuffer(),
    admin.id,
  );
});
const old = '2020-01-01T00:00:00.000Z';

describe('folders', () => {
  it('group files without moving them', async () => {
    const outer = await createFolder('Outer');
    const inner = await createFolder('Inner', outer);
    await moveToFolder([file.id], inner);
    expect((await folderTree()).map(({ name, depth, files }) => [name, depth, files])).toEqual([
      ['Outer', 0, 0],
      ['Inner', 1, 1],
    ]);
    expect((await findMedia(file.id))!.file).toBe(file.file);
    expect((await listMedia({ folder: inner })).total).toBe(1);
    expect((await listMedia({ folder: null })).total).toBe(0);
    await expect(changeFolder(outer, { parent_id: inner })).rejects.toThrow();
    await expect(moveToFolder([file.id], 999)).rejects.toThrow();
    await deleteFolder(inner);
    expect((await findMedia(file.id))!.folder_id).toBe(outer);
  });
  it('are visible to accounts that may use files', async () => {
    const id = await createFolder('Press');
    await moveToFolder([file.id], id);
    const access = { user: admin, writes: true, via: 'Test', address: '' };
    expect(await mediaFolders(access)).toMatchObject([{ id, name: 'Press', files: 1 }]);
    expect((await searchMedia(access, { folder: id })).items).toMatchObject([{ id: file.id, folder: id }]);
    expect((await searchMedia(access, { folder: 0 })).total).toBe(0);
    await expect(mediaFolders({ ...access, user: null })).rejects.toThrow();
  });
});

describe('trash', () => {
  it('empties itself after the chosen number of days', async () => {
    const post = await savePost({ type: 'post', title: 'Gone' }, undefined, admin.id);
    const fresh = await savePost({ type: 'post', title: 'Stays' }, undefined, admin.id);
    await trashPost(post.id);
    await trashPost(fresh.id);
    await run('UPDATE {posts} SET updated_at = ? WHERE id = ?', old, post.id);
    await trashMedia(file.id);
    expect((await listMedia()).total).toBe(0);
    await run('UPDATE {media} SET trashed_at = ?', old);
    const disk = path.join(dataDir('uploads'), file.file);
    await setOption('trash_days', 0);
    expect(await pruneTrash()).toBe(0);
    await setOption('trash_days', 30);
    expect(await pruneTrash()).toBe(2);
    expect(await findPost(post.id)).toBeUndefined();
    expect(await findPost(fresh.id)).toBeDefined();
    expect(existsSync(disk)).toBe(false);
  });
});

describe('spam', () => {
  const input = { author: 'Ola', email: 'ola@example.com', url: '', content: 'Nice text', parent_id: null };
  let post: Post;
  beforeEach(async () => {
    post = await savePost({ type: 'post', status: 'publish', title: 'Talk' }, undefined, admin.id);
    await setOption('comments_moderation', false);
  });
  it('tells people from programs', () => {
    vi.useFakeTimers();
    const values = Object.fromEntries(
      [...trapHtml('comment').matchAll(/name="(\w+)"(?:[^>]*value="([^"]*)")?/g)].map((match) => [match[1], match[2] ?? '']),
    );
    const read =
      (change = {}) =>
      (name: string) =>
        (({ ...values, ...change }) as Record<string, string>)[name] ?? '';
    expect(judge('comment', read())).toBe('time');
    vi.advanceTimersByTime(2000);
    expect(judge('comment', read())).toBe('human');
    expect(judge('form', read())).toBe('time');
    expect(judge('comment', read({ stamp: '1' }))).toBe('time');
    expect(judge('comment', read({ website_confirm: 'x' }))).toBe('bot');
    vi.advanceTimersByTime(864e5);
    expect(judge('comment', read())).toBe('time');
    vi.useRealTimers();
  });
  it('limits comments from one address', async () => {
    await setOption('comments_per_hour', 2);
    for (let index = 0; index < 2; index++) await addComment(post, input, null, '1.2.3.4');
    await expect(addComment(post, input, null, '1.2.3.4')).rejects.toThrow();
    await addComment(post, input, null, '1.2.3.5');
    await addComment(post, input, admin, '1.2.3.4');
    expect(await count("SELECT COUNT(*) FROM {comments} WHERE visitor LIKE '%1.2.3%'")).toBe(0);
  });
  it('sends blocked words and addresses to spam', async () => {
    await setOption('comments_blocked', 'Casino\n\nbad.example\n9.9.9.9');
    expect((await addComment(post, input, null, '1.1.1.1')).status).toBe('approved');
    expect((await addComment(post, { ...input, content: 'Best CASINO here' }, null, '1.1.1.1')).status).toBe('spam');
    expect((await addComment(post, { ...input, email: 'x@bad.example' }, null, '1.1.1.1')).status).toBe('spam');
    expect((await addComment(post, input, null, '9.9.9.9')).status).toBe('spam');
  });
  it('counts the days of a comment from its way to the trash', async () => {
    const comment = await addComment(post, input, null, '');
    await run('UPDATE {comments} SET created_at = ?', old);
    await setCommentStatus(comment.id, 'trash');
    expect(await pruneTrash()).toBe(0);
  });
});
