import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { beforeEach, expect, it } from 'vitest';
import { createBackup, readBackup, removeBackup } from '../src/core/archive.ts';
import { count, insert, now, run } from '../src/core/db.ts';
import { addFilter, removeFilter } from '../src/core/hooks.ts';
import { setOption } from '../src/core/options.ts';
import { deleteMedia, findMedia } from '../src/core/media.ts';
import { piecesOf, restorePiece } from '../src/core/pieces.ts';
import { deletePost, field, findPost, postTerms, revisions, savePost, saveTerm, trashPost, type Post } from '../src/core/posts.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
});
const copy = async (): Promise<Buffer> => {
  const name = await createBackup();
  const data = await readBackup(name);
  removeBackup(name);
  return data;
};
const uploads = `${process.env.DATA_DIR}/uploads`;
async function picture(file = '2026/01/a.txt'): Promise<number> {
  mkdirSync(`${uploads}/2026/01`, { recursive: true });
  writeFileSync(`${uploads}/${file}`, 'picture');
  return insert('media', {
    file,
    name: 'a.txt',
    mime: 'text/plain',
    bytes: 7,
    alt: '',
    title: 'Picture',
    caption: '',
    user_id: boss.id,
    created_at: now(),
    uuid: crypto.randomUUID(),
  });
}
const state = async (data: Buffer, title: string) => (await piecesOf(data)).pieces.find((piece) => piece.title === title)?.state;

it('brings a deleted entry back as a draft with its fields, category and file', async () => {
  const cover = await picture();
  const term = await saveTerm({ taxonomy: 'category', name: 'News' });
  const post = await savePost(
    {
      type: 'post',
      status: 'publish',
      title: 'Lost',
      content: '<p>Text</p><p><a href="/uploads/2026/01/a.txt">file</a></p>',
      featured_id: cover,
      meta: { price: 5 },
      terms: { category: [term] },
    },
    undefined,
    boss.id,
  );
  const other = await savePost({ type: 'post', title: 'Other' }, undefined, boss.id);
  const data = await copy();
  await deletePost(post.id);
  await deleteMedia(cover);
  await savePost({ title: 'Other, later' }, other.id, boss.id);
  expect([await state(data, 'Lost'), await state(data, 'Other'), await state(data, 'Picture')]).toEqual(['gone', 'differs', 'gone']);
  const back = await restorePiece(data, 'post', post.id, boss.id);
  expect(back).toMatchObject({
    files: 1,
    lost: 0,
    post: {
      id: post.id,
      uuid: post.uuid,
      status: 'draft',
      slug: 'lost',
      featured_id: cover,
      content: post.content,
      created_at: post.created_at,
    },
  });
  expect([
    await field('price', post.id),
    (await postTerms(post.id, 'category')).map((item) => item.name),
    await revisions(post.id),
  ]).toEqual([5, ['News'], []]);
  expect(existsSync(`${uploads}/2026/01/a.txt`)).toBe(true);
  expect((await findPost(other.id))!.title).toBe('Other, later');
  expect(await state(data, 'Lost')).toBe('same');
  expect(readdirSync(process.env.DATA_DIR!).filter((name) => name.startsWith('restore-'))).toEqual([]);
});
it('gives an entry its earlier text as a new version and keeps its state and address', async () => {
  const post = await savePost(
    { type: 'post', status: 'draft', title: 'Before', content: '<p>Before</p>', meta: { price: 1 } },
    undefined,
    boss.id,
  );
  const data = await copy();
  await savePost(
    { status: 'publish', title: 'After', content: '<p>After</p>', slug: 'after', meta: { price: 2, added: 'x' } },
    post.id,
    boss.id,
  );
  const back = (await restorePiece(data, 'post', post.id, boss.id)).post as Post;
  expect(back).toMatchObject({ title: 'Before', content: '<p>Before</p>', status: 'publish', slug: 'after' });
  expect([await field('price', post.id), await field('added', post.id)]).toEqual([1, null]);
  expect((await revisions(post.id)).length).toBe(2);
});
it('does not mistake a new entry with an old number for the lost one', async () => {
  const post = await savePost({ type: 'post', title: 'Old' }, undefined, boss.id);
  const data = await copy();
  await deletePost(post.id);
  await insert('posts', {
    id: post.id,
    uuid: crypto.randomUUID(),
    type: 'post',
    status: 'draft',
    title: 'New',
    slug: 'new',
    content: '',
    excerpt: '',
    language: 'pl',
    position: 0,
    comments_open: 1,
    sticky: 0,
    created_at: now(),
    updated_at: now(),
  });
  const back = (await restorePiece(data, 'post', post.id, boss.id)).post!;
  expect(back.id).not.toBe(post.id);
  expect((await findPost(post.id))!.title).toBe('New');
});
it('takes entries and files out of the trash and changes nothing from a damaged copy', async () => {
  const [post, file] = [await savePost({ type: 'post', title: 'Thrown' }, undefined, boss.id), await picture()];
  const data = await copy();
  await trashPost(post.id);
  await run('UPDATE {media} SET trashed_at = ? WHERE id = ?', now(), file);
  expect([await state(data, 'Thrown'), await state(data, 'Picture')]).toEqual(['trashed', 'trashed']);
  await expect(restorePiece(data.subarray(0, -9), 'post', post.id, boss.id)).rejects.toThrow('uszkodzone');
  expect((await findPost(post.id))!.status).toBe('trash');
  await restorePiece(data, 'post', post.id, boss.id);
  await restorePiece(data, 'media', file, boss.id);
  expect([(await findPost(post.id))!.status, (await findMedia(file))!.trashed_at]).toEqual(['draft', null]);
  rmSync(`${uploads}/2026/01/a.txt`);
  expect((await restorePiece(data, 'media', file, boss.id)).media!.id).toBe(file);
  expect(existsSync(`${uploads}/2026/01/a.txt`)).toBe(true);
  await expect(restorePiece(data, 'post', 999, boss.id)).rejects.toThrow('nie ma tej treści');
  expect(await count('SELECT COUNT(*) FROM {posts}')).toBe(1);
});
const mark = async (data: Buffer, title: string) => (await piecesOf(data)).pieces.find((piece) => piece.title === title)!.mark;
async function fields(): Promise<void> {
  await setOption('active_plugins', ['fields']);
  await insert('field_groups', {
    name: 'g',
    title: 'G',
    location: JSON.stringify([[{ param: 'type', operator: '==', value: 'post' }]]),
    fields: JSON.stringify([
      { name: 'photo', label: 'P', type: 'image' },
      { name: 'photos', label: 'Ps', type: 'gallery' },
    ]),
    position: 0,
    active: 1,
  });
}
it('offers an entry deleted from the trash after the copy', async () => {
  const post = await savePost({ type: 'post', title: 'Twice', content: '<p>x</p>' }, undefined, boss.id);
  await trashPost(post.id);
  const data = await copy();
  expect(await state(data, 'Twice')).toBe(undefined);
  await deletePost(post.id);
  expect(await state(data, 'Twice')).toBe('gone');
  expect((await restorePiece(data, 'post', post.id, boss.id)).post).toMatchObject({ status: 'draft', content: '<p>x</p>' });
});
it('never leads a field to another file that took the number or the address of the lost one', async () => {
  await fields();
  const [one, two] = [await picture('2026/01/a.txt'), await picture('2026/01/b.txt')];
  const post = await savePost(
    { type: 'post', title: 'Fields', content: '<p><a href="/uploads/2026/01/a.txt">a</a></p>', meta: { photo: one, photos: [one, two] } },
    undefined,
    boss.id,
  );
  const data = await copy();
  await deleteMedia(one);
  expect(await state(data, 'Fields')).toBe('differs');
  writeFileSync(`${uploads}/2026/01/a.txt`, 'somebody else');
  await insert('media', {
    id: one,
    file: '2026/01/a.txt',
    name: 'x.txt',
    mime: 'text/plain',
    bytes: 13,
    alt: '',
    title: 'Newer',
    caption: '',
    user_id: boss.id,
    created_at: now(),
    uuid: crypto.randomUUID(),
  });
  const back = (await restorePiece(data, 'post', post.id, boss.id)).post!;
  const photo = (await findMedia(await field('photo', post.id)))!;
  expect(photo.id).not.toBe(one);
  expect(await field('photos', post.id)).toEqual([photo.id, two]);
  expect(back.content).toContain(`/uploads/${photo.file}`);
  expect([readFileSync(`${uploads}/${photo.file}`, 'utf8'), readFileSync(`${uploads}/2026/01/a.txt`, 'utf8')]).toEqual([
    'picture',
    'somebody else',
  ]);
});
it('changes everything or nothing', async () => {
  const cover = await picture();
  const post = await savePost({ type: 'post', title: 'Whole', featured_id: cover }, undefined, boss.id);
  const data = await copy();
  await trashPost(post.id);
  await deleteMedia(cover);
  const seen = await mark(data, 'Whole');
  await savePost({ title: 'Whole, later' }, post.id, boss.id);
  await expect(restorePiece(data, 'post', post.id, boss.id, seen)).rejects.toThrow('coś się tu zmieniło');
  const refuse = <T extends object>(value: T): T => ({ ...value, language: 'xx' });
  addFilter('post.data', refuse);
  await expect(restorePiece(data, 'post', post.id, boss.id)).rejects.toThrow('języka');
  removeFilter('post.data', refuse);
  expect([(await findPost(post.id))!.status, await count('SELECT COUNT(*) FROM {media}'), existsSync(`${uploads}/2026/01/a.txt`)]).toEqual([
    'trash',
    0,
    false,
  ]);
});
it('notices a changed category and a damaged file', async () => {
  const term = await saveTerm({ taxonomy: 'category', name: 'News' });
  const [post, file] = [
    await savePost({ type: 'post', title: 'Sorted', terms: { category: [term] } }, undefined, boss.id),
    await picture(),
  ];
  const data = await copy();
  expect([await state(data, 'Sorted'), await state(data, 'Picture')]).toEqual(['same', 'same']);
  await savePost({ terms: { category: [] } }, post.id, boss.id);
  writeFileSync(`${uploads}/2026/01/a.txt`, 'pic');
  expect([await state(data, 'Sorted'), await state(data, 'Picture')]).toEqual(['differs', 'damaged']);
  await restorePiece(data, 'post', post.id, boss.id);
  await restorePiece(data, 'media', file, boss.id, await mark(data, 'Picture'));
  expect([(await postTerms(post.id, 'category')).length, readFileSync(`${uploads}/2026/01/a.txt`, 'utf8')]).toEqual([1, 'picture']);
  expect([await state(data, 'Sorted'), await state(data, 'Picture')]).toEqual(['same', 'same']);
});
