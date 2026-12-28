import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkContent, cleanSvg, scanFile } from '../src/core/file-check.ts';
import { cropImage, findMedia, imageTag, mayOpen, storeFile, timedUrl, updateMedia, withCredits } from '../src/core/media.ts';
import { linkedTexts } from '../src/core/pdf.ts';
import { addPart, received, takeWhole } from '../src/core/upload-parts.ts';
import { freshSite } from './setup.ts';

let server: Server | undefined;
beforeEach(async () => {
  await freshSite();
});
afterEach(() => {
  delete process.env.CLAMAV;
  server?.close();
  server = undefined;
});
const picture = (width = 200, height = 100): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .jpeg()
    .toBuffer();

it('looks at the content and not at the name', async () => {
  checkContent(await picture(), 'image/jpeg');
  checkContent(Buffer.from('a,b\n1,2'), 'text/csv');
  expect(() => checkContent(Buffer.from('MZ\x90\x00 program'), 'text/plain')).toThrow();
  expect(() => checkContent(Buffer.from('<html>hello'), 'application/pdf')).toThrow();
  await expect(storeFile('photo.jpg', Buffer.from('GIF89a and more'), null)).rejects.toThrow();
});
it('keeps a drawing and drops everything that acts or reaches out', async () => {
  const svg = cleanSvg(
    Buffer.from(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 10 10" onload="alert(1)"><style>.a{fill:red}.b{fill:url(https://evil.example/x)}</style><script>alert(1)</script>
    <defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path class="a" d="M0 0h10v10z" fill="url(#g)"/><rect class="b" width="1" height="1" style="background:url('//evil.example')"/><use href="#g"/><use xlink:href="https://evil.example/a.svg#x"/>
    <a href="javascript:alert(1)"><text>Hi</text></a><foreignObject><div>html</div></foreignObject><image href="https://evil.example/p.png"/><animate attributeName="href" to="javascript:alert(1)"/></svg>`),
  ).toString();
  expect(svg).toMatch(/^<svg xmlns=/);
  for (const part of ['viewBox', 'linearGradient', 'M0 0h10v10z', 'url(#g)', 'fill:red', 'href="#g"']) expect(svg).toContain(part);
  for (const part of ['script', 'onload', 'evil', 'javascript', 'foreignObject', 'animate', 'ENTITY', '<style'])
    expect(svg).not.toContain(part);
  expect(() => cleanSvg(Buffer.from('<html></html>'))).toThrow();
  const media = await storeFile(
    'logo.svg',
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>'),
    null,
  );
  expect(media).toMatchObject({ mime: 'image/svg+xml', width: 40, height: 20 });
});
it('asks a virus scanner when there is one, and takes nothing it could not check', async () => {
  let reply = 'stream: OK\0';
  server = createServer((socket) => {
    let all: Buffer = Buffer.alloc(0);
    socket
      .on('error', () => undefined)
      .on('data', (data: Buffer) => {
        all = Buffer.concat([all, data]);
        if (all.subarray(-4).equals(Buffer.alloc(4))) socket.end(reply);
      });
  });
  await new Promise<void>((resolve) => {
    server!.listen(0, '127.0.0.1', resolve);
  });
  process.env.CLAMAV = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  await scanFile(Buffer.alloc(200_000, 'a'));
  reply = 'stream: Eicar-Test-Signature FOUND\0';
  await expect(scanFile(Buffer.from('x'))).rejects.toThrow('Eicar');
  process.env.CLAMAV = '127.0.0.1:1';
  await expect(scanFile(Buffer.from('x'))).rejects.toThrow();
});
it('puts a file together from parts and goes on after a break', async () => {
  const id = 'abcdef0123456789';
  await takeWhole(7, id).catch(() => undefined);
  expect(received(7, id)).toBe(0);
  expect(addPart(7, id, 0, Buffer.from('hello '), 11)).toBe(6);
  expect(received(8, id)).toBe(0);
  expect(addPart(7, id, 0, Buffer.from('hello '), 11)).toBe(6);
  expect(() => addPart(7, id, 9, Buffer.from('x'), 11)).toThrow();
  expect(() => addPart(7, id, 6, Buffer.from('longer than it said'), 11)).toThrow();
  expect(() => addPart(7, '../../x', 0, Buffer.from('x'), 1)).toThrow();
  expect(addPart(7, id, 6, Buffer.from('world'), 11)).toBe(11);
  expect((await takeWhole(7, id)).toString()).toBe('hello world');
  expect(received(7, id)).toBe(0);
});
it('cuts a picture and remembers what must stay in sight', async () => {
  const media = await storeFile('wide.jpg', await picture(), null, { alt: 'Lake' });
  const part = await cropImage(media, { left: 50, top: 0, width: 50, height: 100 }, null, true).catch((error) => error);
  expect(part).toMatchObject({ width: 100, height: 100, alt: 'Lake' });
  expect((await findMedia(media.id))!.width).toBe(200);
  await expect(cropImage(media, { left: 99, top: 0, width: 1, height: 100 }, null, true)).rejects.toThrow();
  await updateMedia(media.id, { alt: 'Lake', title: '', caption: '', focus_x: 80, focus_y: 20 });
  expect(await imageTag(media.id)).toContain('style="object-position:80% 20%"');
  expect(await imageTag(part.id)).not.toContain('object-position');
});
it('opens a protected file only to those it is for', async () => {
  const media = await storeFile('a.txt', Buffer.from('text'), null);
  const nothing = new URLSearchParams();
  expect(mayOpen(media, false, nothing)).toBe(true);
  const closed = { ...media, access: 'members' };
  expect([mayOpen(closed, true, nothing), mayOpen(closed, false, nothing)]).toEqual([true, false]);
  const linked = { ...media, access: 'link' };
  const query = (url: string): URLSearchParams => new URL(url, 'http://x').searchParams;
  expect(mayOpen(linked, true, nothing)).toBe(false);
  expect(mayOpen(linked, false, query(timedUrl(linked, new Date(Date.now() + 1000))))).toBe(true);
  expect(mayOpen(linked, false, query(timedUrl(linked, new Date(Date.now() - 1000))))).toBe(false);
  const longer = query(timedUrl(linked, new Date(Date.now() + 1000)));
  longer.set('until', String(Date.now() + 1e9));
  expect(mayOpen(linked, false, longer)).toBe(false);
  // The search would otherwise tell strangers what the file says.
  await updateMedia(media.id, { alt: '', title: '', caption: '', access: 'link' });
  expect(await linkedTexts(`<a href="/uploads/${media.file.replace('.txt', '.pdf')}">x</a>`, true)).toEqual({ text: '', complete: true });
});
it('names the author under a picture, once and safely', async () => {
  const media = await storeFile('b.jpg', await picture(), null);
  await updateMedia(media.id, {
    alt: '',
    title: '',
    caption: '',
    credit: 'Jan <b>',
    license: 'CC BY',
    source_url: 'https://photos.example/1',
  });
  const html = `<figure><img src="/uploads/${media.file}?size=large"></figure><figure><img src="/uploads/${media.file}"><figcaption>Lake</figcaption></figure>`;
  const shown = await withCredits(html);
  expect(shown.match(/image-credit/g)).toHaveLength(2);
  expect(shown).toContain('Jan &lt;b&gt;, CC BY</a>');
  expect(shown).toContain('<figcaption>Lake <small');
  expect(await withCredits('<p>x</p>')).toBe('<p>x</p>');
});
