import sharp from 'sharp';
import { deflateSync, crc32 } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { all, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { mailTrouble, retryMail, sendMail, type Message } from '../src/core/mail.ts';
import { deleteMedia, findMedia, mediaUrl, rendition, storeFile } from '../src/core/media.ts';
import { findPost, savePost } from '../src/core/posts.ts';
import { account, freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  await account('boss', 'administrator');
});

/** A file of a few kilobytes that claims to be a picture of any size. */
function bomb(width: number, height: number): Buffer {
  const chunk = (name: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 0;
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.alloc(1000))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const picture = (): Promise<Buffer> =>
  sharp({ create: { width: 60, height: 40, channels: 3, background: '#336699' } })
    .jpeg()
    .toBuffer();

describe('files people add', () => {
  it('of absurd dimensions are refused with a word about it', async () => {
    for (const [width, height] of [
      [60_000, 60_000],
      [20_000, 20_000],
    ])
      await expect(storeFile('huge.png', bomb(width, height), 1)).rejects.toThrow(/wymiar|pikseli/i);
    expect(await all('SELECT id FROM {media}')).toEqual([]);
  });
  it('that are damaged end with a message and not with a fault of the server', async () => {
    const whole = await picture();
    const cut = await storeFile('cut.jpg', whole.subarray(0, Math.floor(whole.length / 2)), 1).then(
      (media) =>
        rendition(media, 'thumbnail').then(
          () => 'shown',
          () => 'told',
        ),
      (error: Error) => error.message,
    );
    expect(typeof cut).toBe('string');
    await expect(storeFile('broken.jpg', Buffer.from([0xff, 0xd8, 1, 2, 3, 4, 5, 6]), 1)).rejects.toThrow(/[a-ząćęłńóśźż]/i);
    await expect(storeFile('empty.png', Buffer.alloc(0), 1)).rejects.toThrow('pusty');
  });
  it('with a false name are refused', async () => {
    for (const [name, content] of [
      ['photo.jpg', 'MZ\x90\x00 program'],
      ['doc.pdf', '<html><script>x</script></html>'],
      ['run.png', '#!/bin/sh\nrm'],
      ['page.php', '<?php'],
      ['page.html', '<b>x</b>'],
    ])
      await expect(storeFile(name, Buffer.from(content, 'latin1'), 1), name).rejects.toThrow();
  });
  it('with the same name from two people become two files', async () => {
    const [one, two] = await Promise.all([storeFile('logo.jpg', await picture(), 1), storeFile('logo.jpg', await picture(), 1)]);
    expect(one.file).not.toBe(two.file);
    await deleteMedia(one.id);
    expect((await findMedia(two.id))!.file).toBe(two.file);
    expect(mediaUrl(two)).toContain(two.file);
  });
  it('that are gone leave entries with them readable', async () => {
    const media = await storeFile('a.jpg', await picture(), 1);
    const post = await savePost(
      { type: 'post', title: 'A', content: `<p>Tekst</p><img src="${mediaUrl(media)}">`, featured_id: media.id },
      undefined,
      1,
    );
    await deleteMedia(media.id);
    expect((await findPost(post.id))!.content).toContain('Tekst');
  });
});

describe('mail that was out of order', () => {
  const sent: string[] = [];
  let works = false;
  beforeEach(() => {
    sent.length = 0;
    works = false;
    removeOwner('test');
    addFilter(
      'mail.transport',
      () => ({
        name: 'test',
        send: async (message: Message) => {
          if (!works) throw Object.assign(new Error('no line'), { code: 'ECONNREFUSED' });
          await new Promise((next) => {
            setTimeout(next, 5);
          });
          sent.push(message.subject);
        },
      }),
      10,
      'test',
    );
  });
  it('goes out once after it comes back, however many tasks look for it', async () => {
    for (const subject of ['Jeden', 'Dwa', 'Zażółć gęślą jaźń 👩‍👧'])
      await sendMail({ to: 'a@example.com', subject, html: '<p>x</p>' }).catch(() => undefined);
    expect((await all<{ status: string }>('SELECT status FROM {mail_log}')).map((row) => row.status)).toEqual(['retry', 'retry', 'retry']);
    await run('UPDATE {mail_log} SET next_at = ?', new Date(Date.now() - 1000).toISOString());
    works = true;
    await Promise.all([retryMail(), retryMail(), retryMail()]);
    expect(sent.sort()).toEqual(['Dwa', 'Jeden', 'Zażółć gęślą jaźń 👩‍👧']);
    await retryMail();
    expect([sent.length, await mailTrouble()]).toEqual([3, '']);
  });
});
