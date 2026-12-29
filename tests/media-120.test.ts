import sharp from 'sharp';
import { beforeAll, expect, test } from 'vitest';
import { all } from '../src/core/db.ts';
import { creditHtml, findMedia, listMedia, storeFile, turnImage, updateMedia, withCredits, type Media } from '../src/core/media.ts';
import { POST } from '../src/pages/admin/media/zip.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
beforeAll(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
});
/** Left half red, right half blue. */
const picture = async (width = 40, height = 20): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: '#0000ff' } })
    .composite([{ input: { create: { width: width / 2, height, channels: 3, background: '#ff0000' } }, left: 0, top: 0 }])
    .png()
    .toBuffer();
const describeAs = (media: Media, more: Partial<Media>): Promise<void> =>
  updateMedia(media.id, { alt: media.alt, title: media.title, caption: media.caption, ...more } as Parameters<typeof updateMedia>[1]);

test('files are sorted, and pictures without a description are found', async () => {
  const small = await storeFile('beta.png', await picture(10, 10), admin.id);
  const large = await storeFile('alfa.png', await picture(900, 600), admin.id, { alt: 'A flag' });
  const names = async (query: object): Promise<number[]> => (await listMedia(query)).items.map((item) => item.id);
  expect(await names({ sort: 'name' })).toEqual([large.id, small.id]);
  expect(await names({ sort: 'small' })).toEqual([small.id, large.id]);
  expect(await names({ sort: 'old' })).toEqual([small.id, large.id]);
  expect(await names({ only: 'nameless' })).toEqual([small.id]);
  expect(await names({ user: admin.id + 100 })).toEqual([]);
  expect(await names({ search: 'flag' })).toEqual([large.id]);
});

test('a picture turns in place together with the point that stays in view', async () => {
  const media = await storeFile('turn.png', await picture(), admin.id, { alt: 'Two colours' });
  await describeAs(media, { focus_x: 10, focus_y: 30 });
  await turnImage((await findMedia(media.id))!, 90);
  const turned = (await findMedia(media.id))!;
  expect([turned.width, turned.height, turned.focus_x, turned.focus_y, turned.alt]).toEqual([20, 40, 70, 10, 'Two colours']);
  await expect(turnImage(turned, 45)).rejects.toThrow('obrócić');
});

test('a mark of a program is read from the file and told on the site', async () => {
  const note =
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:e="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" e:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/></rdf:RDF></x:xmpmeta>';
  const made = await storeFile(
    'made.png',
    await sharp(await picture())
      .withXmp(note)
      .png()
      .toBuffer(),
    admin.id,
  );
  expect(made.ai).toBe('made');
  expect((await listMedia({ only: 'ai' })).items.map((item) => item.id)).toEqual([made.id]);
  expect(await creditHtml(made.id)).toContain('Obraz utworzony przez AI');
  const tag = `<img src="/uploads/${made.file}" alt="">`;
  const framed = await withCredits(`<figure>${tag}</figure>`);
  expect(framed).toContain('<figcaption><small class="image-credit">Obraz utworzony przez AI</small></figcaption>');
  expect(framed.match(/utworzony przez AI/g)).toHaveLength(1);
  expect(await withCredits(`<p>${tag}</p>`)).toContain('W tej treści: Obraz utworzony przez AI.');
  await describeAs(made, { ai: null, credit: 'A <b>' });
  expect(await creditHtml(made.id)).toBe('<small class="image-credit">Fot. A &lt;b&gt;</small>');
});

test('files of offices and books are accepted only with their own content', async () => {
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(60)]);
  for (const name of ['talk.pptx', 'text.odt', 'sheet.ods', 'show.odp', 'book.epub'])
    expect((await storeFile(name, zip, admin.id)).name).toContain(name.split('.')[1]);
  expect((await storeFile('note.rtf', Buffer.from('{\\rtf1 text}'), admin.id)).mime).toBe('application/rtf');
  await expect(storeFile('fake.odt', Buffer.from('<script>'), admin.id)).rejects.toThrow();
  await expect(storeFile('phone.heic', Buffer.alloc(40), admin.id)).rejects.toThrow('HEIC');
});

test('chosen files come in one archive, for people of the library only', async () => {
  const ids = (await all<{ id: number }>("SELECT id FROM {media} WHERE mime = 'image/png' ORDER BY id")).map((row) => row.id);
  const ask = (user: User | null): Promise<Response> => {
    const body = new FormData();
    for (const id of [...ids, 99999]) body.append('ids[]', String(id));
    return POST({
      request: new Request('http://site.test/admin/media/zip', { method: 'POST', body }),
      locals: { user },
    } as never) as Promise<Response>;
  };
  expect((await ask(null)).status).toBe(403);
  const answer = await ask(admin);
  const bytes = Buffer.from(await answer.arrayBuffer());
  expect(answer.headers.get('content-type')).toBe('application/zip');
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  // The end of the archive says how many files it holds.
  expect(bytes.readUInt16LE(bytes.length - 12)).toBe(ids.length);
});
