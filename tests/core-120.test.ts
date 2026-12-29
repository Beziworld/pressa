import { mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { beforeEach, expect, it, vi } from 'vitest';
import { addComment, setCommentStatus } from '../src/core/comments.ts';
import { count, insert } from '../src/core/db.ts';
import { finishText } from '../src/core/finish-text.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { withLanguage } from '../src/core/i18n.ts';
import { sendMail, textOf, type Message } from '../src/core/mail.ts';
import { cropImage, findMedia, listMedia, storeFile } from '../src/core/media.ts';
import { unusedMedia } from '../src/core/media-uses.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, savePost, type Post } from '../src/core/posts.ts';
import { exportPerson } from '../src/core/privacy.ts';
import { BUILTIN, blockTypes } from '../src/core/blocks.ts';
import { widgetTypes } from '../src/core/widgets.ts';
import { saveUser } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

const sent: Message[] = [];
const entry = async (title: string, values: Record<string, unknown> = {}): Promise<Post> =>
  (await findPost((await savePost({ type: 'post', title, content: '<p>x</p>', status: 'publish', ...values } as never)).id))!;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  removeOwner('test');
  addFilter('mail.transport', () => ({ name: 'test', send: async (message: Message) => void sent.push(message) }), 10, 'test');
});
const settled = async (): Promise<void> => {
  const { flushOutbox } = (await import('../src/core/mail.ts')) as { flushOutbox?: () => Promise<void> };
  await flushOutbox?.();
  await new Promise((done) => setTimeout(done, 50));
};

it('keeps addresses and readable characters in the text version of a letter', () => {
  expect(
    textOf(
      '<style>a{color:red}</style><h1>Zam&oacute;wienie</h1><p>Tom &amp; Jerry&nbsp;&lt;3</p><p>Zobacz <a href="https://example.com/a?b=1&amp;c=2">swoje zam&#243;wienie</a><br>Drugi wiersz</p><ul><li>raz</li><li>dwa</li></ul><p><a href="https://example.com/">https://example.com/</a></p>',
    ),
  ).toBe(
    'Zamówienie\n\nTom & Jerry <3\n\nZobacz swoje zamówienie: https://example.com/a?b=1&c=2\nDrugi wiersz\n\n- raz\n- dwa\n\nhttps://example.com/',
  );
});
it('sends that text with every letter', async () => {
  await sendMail({ to: 'a@example.com', subject: 'x', html: '<p><a href="https://example.com/k">Potwierdź</a></p>' });
  await settled();
  expect(sent[0].text).toBe('Potwierdź: https://example.com/k');
});

it('finds files by the exact characters, also in the description, and keeps every document under Documents', async () => {
  const add = async (name: string, mime: string, values: Record<string, string> = {}): Promise<number> =>
    insert('media', { file: name, name, mime, bytes: 1, created_at: new Date().toISOString(), alt: '', title: '', caption: '', ...values });
  await add('raport_100%.csv', 'text/csv');
  await add('raport-1000.pdf', 'application/pdf', { caption: 'Zebranie wspólnoty' });
  await add('kot.jpg', 'image/jpeg', { alt: 'Rudy kot na płocie' });
  const names = async (search: string, kind = ''): Promise<string[]> => (await listMedia({ search, kind })).items.map((item) => item.name);
  expect(await names('100%')).toEqual(['raport_100%.csv']);
  expect(await names('t_1')).toEqual(['raport_100%.csv']);
  expect(await names('rudy kot')).toEqual(['kot.jpg']);
  expect(await names('wspólnoty')).toEqual(['raport-1000.pdf']);
  expect((await names('', 'application/')).sort()).toEqual(['raport-1000.pdf', 'raport_100%.csv']);
  expect((await unusedMedia({ search: '100%' })).items.map((item) => item.name)).toEqual(['raport_100%.csv']);
});

it('saves a cropped picture once, so it does not lose quality twice', async () => {
  const noise = Buffer.from(Array.from({ length: 200 * 200 * 3 }, (_, index) => (index * 7919) % 256));
  const bytes = await sharp(noise, { raw: { width: 200, height: 200, channels: 3 } })
    .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
    .toBuffer();
  const media = await storeFile('a.jpg', bytes, null);
  const area = { left: 0, top: 0, width: 50, height: 50 };
  const made = await cropImage(media, area, null, true);
  const { localFile } = await import('../src/core/file-store.ts');
  const once = await sharp(await localFile(media))
    .rotate()
    .extract({ left: 0, top: 0, width: 100, height: 100 })
    .jpeg({ quality: 90 })
    .toBuffer();
  const pixels = async (source: Buffer | string): Promise<Buffer> => sharp(source).raw().toBuffer();
  expect((await pixels(await localFile((await findMedia(made.id))!))).equals(await pixels(once))).toBe(true);
});

it('cuts the part a person has marked, however the camera was held', async () => {
  const { localFile } = await import('../src/core/file-store.ts');
  const grid = Buffer.from(Array.from({ length: 60 * 40 }, (_, index) => [(index % 60) * 4, Math.floor(index / 60) * 6, 90]).flat());
  for (let orientation = 1; orientation <= 8; orientation++) {
    const bytes = await sharp(grid, { raw: { width: 60, height: 40, channels: 3 } })
      .withMetadata({ orientation })
      .png()
      .toBuffer();
    const media = await storeFile('a.png', bytes, null);
    const turned = await sharp(bytes).rotate().png().toBuffer();
    const [w, h] = [media.width!, media.height!];
    const part = { left: Math.round(w * 0.1), top: Math.round(h * 0.2), width: Math.round(w * 0.5), height: Math.round(h * 0.4) };
    const made = await cropImage(media, { left: 10, top: 20, width: 50, height: 40 }, null, true);
    const expected = await sharp(turned).extract(part).raw().toBuffer();
    expect([
      orientation,
      (
        await sharp(await localFile((await findMedia(made.id))!))
          .raw()
          .toBuffer()
      ).equals(expected),
    ]).toEqual([orientation, true]);
  }
});

it('gives a person everything from the profile', async () => {
  await saveUser({
    login: 'ola',
    email: 'ola@example.com',
    name: 'Ola',
    role: 'editor',
    password: 'long-enough-password',
    job: 'Redaktorka',
    links: 'https://example.com/ola',
  });
  expect((await exportPerson('ola@example.com')).account).toMatchObject({ job: 'Redaktorka', links: 'https://example.com/ola' });
});

it('writes about an answer also when the first comment is approved after it', async () => {
  const post = await entry('Rozmowa');
  await setOption('comments_moderation', true);
  const editor = await account('edyta', 'editor');
  const base = { url: '', content: 'Pytanie', post_id: post.id };
  const first = await addComment(post, { ...base, author: 'Jan', email: 'jan@example.com', notify: true } as never, null, 'v1');
  const answer = await addComment(
    post,
    { ...base, content: 'Odpowiedź', parent_id: first.id, author: '', email: '' } as never,
    editor,
    'v2',
  );
  await settled();
  const toJan = (): number => sent.filter((message) => message.to === 'jan@example.com').length;
  expect(answer.status).toBe('approved');
  expect(toJan()).toBe(0);
  await setCommentStatus(first.id, 'approved');
  await settled();
  expect(toJan()).toBe(1);
  await setCommentStatus(first.id, 'pending');
  await setCommentStatus(first.id, 'approved');
  await settled();
  expect(toJan()).toBe(1);
});

it('shows as many of the latest comments as it was asked for, in the language of the page', async () => {
  await setOption('languages', ['pl', 'en']);
  for (let number = 0; number < 14; number++) {
    const post = await entry(`Wpis ${number}`, { language: number % 7 === 6 ? 'en' : 'pl' });
    await insert('comments', {
      post_id: post.id,
      author: `A${number}`,
      email: '',
      url: '',
      content: 'x',
      status: 'approved',
      created_at: new Date().toISOString(),
    });
  }
  const widget = widgetTypes().find((type) => type.type === 'comments')!;
  const html = await withLanguage('pl', true, async () => widget.render({ title: '', count: 12 }, '/'));
  expect(html.match(/#komentarz-/g)).toHaveLength(12);
  expect(html).not.toContain('Wpis 6<');
});

it('writes marks and amounts as the language of the page does', async () => {
  const show = (name: string, data: Record<string, unknown>, code: string): Promise<string> =>
    withLanguage(code, true, async () =>
      BUILTIN.concat(blockTypes())
        .find((block) => block.name === name)!
        .render(data, undefined as never),
    );
  const review = { item: 'Czajnik', kind: 'Product', rating: 4.5, summary: '', pros: '', cons: '', author: 'Ola' };
  expect(await show('review', review, 'pl')).toContain('<b>4,5</b>');
  expect(await show('review', review, 'en')).toContain('<b>4.5</b>');
  const job = { title: 'Kucharz', low: 12000, high: 15000, currency: 'EUR', per: 'YEAR', kind: 'FULL_TIME' };
  expect(await show('job', job, 'en')).toContain('12,000-15,000 EUR');
});
it('names parts of recordings in the language of the page, not of the person who wrote it', async () => {
  const html =
    '<figure class="block-video"><video src="/uploads/a.mp4"><track kind="captions" src="/uploads/a.vtt" label="Napisy" default=""></video><details class="transcript"><summary>Transkrypcja</summary><p>Napisy</p></details></figure><div class="block-file"><a href="/uploads/a.pdf" download="">Pobierz plik</a></div><div class="block-file"><a href="/uploads/a.pdf" download="">Cennik</a></div>';
  const english = withLanguage('en', true, () => finishText(html));
  expect(english).toContain('<summary>Transcript</summary><p>Napisy</p>');
  expect(english).toMatch(/label="(Captions|Subtitles)"/);
  expect(english).toContain('>Download file<');
  expect(english).toContain('>Cennik<');
});

it('encrypts copies from the first one when a password was given during the installation', async () => {
  const { install } = await import('../src/core/install.ts');
  const { backupPassword, sealsHere } = await import('../src/core/archive.ts');
  const input = { site_title: 'A', login: 'boss', email: 'boss@example.com', password: 'long-enough-password', samples: false };
  await expect(install({ ...input, copies_password: 'short' })).rejects.toThrow('12');
  expect(await count('SELECT COUNT(*) FROM {users}')).toBe(0);
  await install({ ...input, copies_password: 'a password for copies' });
  expect([sealsHere(), backupPassword()]).toEqual([true, 'a password for copies']);
});

it('works on packages in a folder of its own and leaves nothing behind', async () => {
  const { checkPlugin } = await import('../src/box/kit.ts');
  // Another run on the same computer has folders of its own, so this one looks at a place nobody else uses.
  const own = path.resolve(process.env.TEST_DATA ?? './data/.test', 'kit-temp');
  mkdirSync(own, { recursive: true });
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(name, own);
  try {
    const { report } = await checkPlugin(path.resolve('examples/plugins', readdirSync('examples/plugins')[0]));
    expect(report.security).toBeGreaterThan(0);
    expect(readdirSync(own).filter((name) => name !== 'pressa-kit')).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
  }
});
