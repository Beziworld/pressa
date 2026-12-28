import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it } from 'vitest';
import { all, dataDir, insert, now } from '../src/core/db.ts';
import { findMedia } from '../src/core/media.ts';
import { forgetText, linkedPdfs, pdfText } from '../src/core/pdf.ts';
import { savePost } from '../src/core/posts.ts';
import { indexPost, searchPosts, updateIndex } from '../src/core/search.ts';
import { account, freshSite } from './setup.ts';

/** The smallest file a reader accepts, with one line of text on its page. */
function pdf(line: string): Buffer {
  const stream = `BT /F1 12 Tf 20 100 Td (${line}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let text = '%PDF-1.4\n';
  const places = objects.map((object, index) => {
    const at = text.length;
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const start = text.length;
  text += `xref\n0 6\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(text, 'latin1');
}
let author = 0;
beforeEach(async () => {
  await freshSite();
  author = (await account('boss', 'administrator')).id;
});
const store = async (file: string, bytes: Buffer): Promise<number> => {
  writeFileSync(path.join(dataDir('uploads'), file), bytes);
  return insert('media', {
    file,
    name: file,
    mime: 'application/pdf',
    bytes: bytes.length,
    width: null,
    height: null,
    alt: '',
    title: '',
    caption: '',
    user_id: author,
    created_at: now(),
  });
};
const found = async (words: string): Promise<string[]> => (await searchPosts(words)).posts.map((post) => post.title);

it('reads the text of a file', async () => {
  expect(await pdfText(pdf('Warranty of the greenhouse'))).toBe('Warranty of the greenhouse');
  await expect(pdfText(Buffer.from('not a file'))).rejects.toThrow();
  expect(linkedPdfs('<a href="/uploads/a.pdf">x</a> <a href="/uploads/a.pdf?v=1">y</a> <img src="/uploads/b.png">')).toEqual(['a.pdf']);
});
it('finds an entry by the words of a file it links to, without making the author wait', async () => {
  const id = await store('t-manual.pdf', pdf('Lubrication schedule'));
  const broken = await store('t-broken.pdf', Buffer.from('nothing'));
  const post = await savePost(
    {
      type: 'post',
      status: 'publish',
      title: 'Machine',
      content: '<p><a href="/uploads/t-manual.pdf">Manual</a> <a href="/uploads/t-broken.pdf">B</a></p>',
    },
    undefined,
    author,
  );
  await savePost(
    { type: 'post', status: 'publish', title: 'Secret', password: 'x', content: '<p><a href="/uploads/t-manual.pdf">Manual</a></p>' },
    undefined,
    author,
  );
  await indexPost(post);
  expect(await found('lubrication')).toEqual([]);
  await updateIndex();
  expect(await found('lubrication')).toEqual(['Machine']);
  expect((await all('SELECT media_id, text FROM {media_texts} ORDER BY media_id')).map((row) => [Number(row.media_id), row.text])).toEqual([
    [id, 'Lubrication schedule'],
    [broken, ''],
  ]);
  expect(await updateIndex()).toBe(0);

  writeFileSync(path.join(dataDir('uploads'), 't-manual.pdf'), pdf('Cleaning rules'));
  await forgetText((await findMedia(id))!);
  await updateIndex();
  expect(await found('lubrication')).toEqual([]);
  expect(await found('cleaning')).toEqual(['Machine']);
});
