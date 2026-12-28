import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { beforeEach, expect, it } from 'vitest';
import { dataDir, update } from '../src/core/db.ts';
import {
  deleteMedia,
  findMedia,
  findTwin,
  freshAddresses,
  mediaUrl,
  rendition,
  replaceFile,
  storeFile,
  trashMedia,
  type Media,
} from '../src/core/media.ts';
import { mediaUses, unusedMedia, usesOf } from '../src/core/media-uses.ts';
import { setOption } from '../src/core/options.ts';
import { savePost } from '../src/core/posts.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
const picture = (color: string, width = 900, format: 'png' | 'jpeg' = 'png') =>
  sharp({ create: { width, height: 300, channels: 3, background: color } })
    .toFormat(format)
    .toBuffer();
let files: Media[];
beforeEach(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  files = [];
  for (const color of ['#111', '#222', '#333', '#444', '#555', '#666'])
    files.push(await storeFile(`${color.slice(1)}.png`, await picture(color), admin.id));
});

it('finds files in texts, fields, settings and accounts, and those nothing uses', async () => {
  const [text, featured, seo, block, icon, loose] = files;
  const post = await savePost(
    {
      type: 'post',
      title: 'A',
      content: `<p><img src="${mediaUrl(text, 'medium')}"></p>`,
      featured_id: featured.id,
      meta: { seo_image: seo.id },
    },
    undefined,
    admin.id,
  );
  await savePost({ type: 'page', title: 'B', content: `<p><a href="${mediaUrl(block)}">x</a></p>` }, undefined, admin.id);
  await setOption('site_icon', icon.id);
  const uses = await mediaUses();
  expect(uses.get(text.id)).toEqual([{ label: 'A', url: `/admin/content/post/${post.id}`, detail: 'Treść' }]);
  expect([featured, seo, block, icon].map((file) => uses.get(file.id)?.length)).toEqual([1, 1, 1, 1]);
  expect((await unusedMedia()).items.map((file) => file.id)).toEqual([loose.id]);
  expect(await usesOf(loose)).toEqual([]);
  await update('users', admin.id, { avatar_id: loose.id });
  expect(await usesOf(loose)).toMatchObject([{ detail: 'Zdjęcie konta' }]);
  expect((await unusedMedia()).total).toBe(0);
});
it('looks through more entries than one batch', async () => {
  for (let index = 0; index < 505; index++)
    await savePost(
      { type: 'post', title: `n${index}`, content: index === 504 ? `<p><img src="${mediaUrl(files[0])}"></p>` : '' },
      undefined,
      admin.id,
    );
  expect(await usesOf(files[0])).toMatchObject([{ label: 'n504' }]);
});
it('replaces a file under the same address and shows the new one at once', async () => {
  const file = files[0];
  const small = (await rendition(file, 'thumbnail'))!;
  const before = readFileSync(small);
  const html = `<img src="${mediaUrl(file, 'thumbnail')}"><a href="${mediaUrl(file)}">x</a><img src="${mediaUrl(files[1])}">`;
  expect(freshAddresses(html)).toBe(html);
  // A picture in another format takes the format of the address.
  const next = await replaceFile(file, 'new.jpg', await picture('#f00', 1000, 'jpeg'));
  expect(next).toMatchObject({ id: file.id, file: file.file, mime: 'image/png', width: 1000, height: 300 });
  expect((await sharp(path.join(dataDir('uploads'), file.file)).metadata()).format).toBe('png');
  expect(readFileSync((await rendition(next, 'thumbnail'))!).equals(before)).toBe(false);
  expect(freshAddresses(html)).toMatch(
    new RegExp(
      `${file.file}\\?size=thumbnail&amp;v=\\w+"><a href="/uploads/${file.file}\\?v=\\w+">x</a><img src="${mediaUrl(files[1])}">$`,
    ),
  );
  await deleteMedia(file.id);
  expect(freshAddresses(html)).toBe(html);
});
it('refuses a replacement of another kind and leaves the old file', async () => {
  const target = path.join(dataDir('uploads'), files[0].file);
  const before = readFileSync(target);
  await expect(replaceFile(files[0], 'a.pdf', Buffer.from('%PDF'))).rejects.toThrow('tego samego typu');
  await expect(replaceFile(files[0], 'a.png', Buffer.from('not a picture'))).rejects.toThrow('poprawny obraz');
  await expect(replaceFile(files[0], 'a.jpg', Buffer.from('not a picture'))).rejects.toThrow('poprawny obraz');
  expect(readFileSync(target).equals(before)).toBe(true);
  expect((await findMedia(files[0].id))!.bytes).toBe(files[0].bytes);
});
it('knows a file that is already in the library', async () => {
  expect((await findTwin('other-name.png', await picture('#222')))?.id).toBe(files[1].id);
  expect(await findTwin('a.png', await picture('#abc'))).toBeUndefined();
  // The size alone does not make two files the same.
  const target = path.join(dataDir('uploads'), files[2].file);
  const changed = Buffer.from(readFileSync(target));
  changed[changed.length - 1] ^= 1;
  writeFileSync(target, changed);
  expect(await findTwin('a.png', await picture('#333'))).toBeUndefined();
  await trashMedia(files[1].id);
  expect(await findTwin('a.png', await picture('#222'))).toBeUndefined();
});
