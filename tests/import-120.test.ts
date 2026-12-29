import { existsSync, readdirSync, rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importFile } from '../plugins/import-wordpress/import.ts';
import { readSource } from '../plugins/import-wordpress/sources.ts';
import { all, dataDir, run as runSql } from '../src/core/db.ts';
import { fieldGroups } from '../src/core/fields.ts';
import { setOption } from '../src/core/options.ts';
import * as outside from '../src/core/outside.ts';
import { screens, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { meta, savePost, type Post } from '../src/core/posts.ts';
import { resolve } from '../src/core/query.ts';
import { listJobs, runJobs } from '../src/core/queue.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

type Answer = { status?: number; body?: unknown; pages?: number } | Error;
/** Answers of the old site: a function decides by the whole address, and the count tells how often it was asked. */
let answer: (url: URL) => Answer | undefined;
const asked: string[] = [];
vi.mock('../src/core/outside.ts', async (original) => ({
  ...(await original<object>()),
  requestOutside: async (address: string) => {
    asked.push(address);
    const found = answer(new URL(address));
    if (found instanceof Error) throw found;
    const { status = found ? 200 : 404, body = { code: 'rest_no_route' }, pages = 1 } = found ?? {};
    return {
      status,
      statusText: '',
      headers: { 'content-type': typeof body === 'string' ? 'text/html' : 'application/json', 'x-wp-totalpages': String(pages) },
      body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
    };
  },
}));
let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  asked.length = 0;
});
const bySlug = async (slug: string): Promise<Post> => (await all<Post>('SELECT * FROM {posts} WHERE slug = ?', slug))[0];
const entry = (id: number, more: object = {}) => ({
  id,
  slug: `t${id}`,
  link: `https://wp.example/t${id}/`,
  title: { rendered: `T${id}` },
  content: { rendered: `<p>Tekst ${id}</p>` },
  date_gmt: '2026-03-01T08:00:00',
  modified_gmt: '2026-03-01T08:00:00',
  status: 'publish',
  ...more,
});
/** A WordPress with the given lists by the name of their address. */
const wordpress =
  (lists: Record<string, (page: number, url: URL) => Answer | undefined>) =>
  (url: URL): Answer | undefined => {
    const place = url.pathname.replace(/^\/wp-json\/?/, '');
    if (!place) return { body: { name: 'Stara', home: 'https://wp.example', namespaces: ['wp/v2'] } };
    const name = place.replace(/^wp\/v2\//, '');
    if (lists[name]) return lists[name](Number(url.searchParams.get('page') ?? 1), url);
    if (name === 'taxonomies') return { body: {} };
    if (name === 'types') return { body: { post: { slug: 'post', rest_base: 'posts' } } };
    return { body: [] };
  };
const read = () => readSource({ origin: 'wordpress', address: 'https://wp.example' });
const bring = async (channel: Awaited<ReturnType<typeof read>>, options = {}) =>
  importFile(channel, boss.id, { files: false, authors: false, types: true, ...options });
const texts = (channel: any): string[] =>
  channel.item.filter((item: any) => item['wp:post_type'] === 'post').map((item: any) => item.title);

describe('a fault of the old site', () => {
  it('for a moment is waited out', async () => {
    let failures = 1;
    answer = wordpress({
      posts: (page) => (page === 2 && failures-- > 0 ? { status: 503, body: 'busy' } : { body: [entry(page)], pages: 3 }),
    });
    expect(texts(await read())).toEqual(['T1', 'T2', 'T3']);
  });
  it('that lasts stops the reading instead of looking like the end of the list', async () => {
    answer = wordpress({ posts: (page) => (page === 2 ? { status: 500, body: 'broken' } : { body: [entry(page)], pages: 3 }) });
    await expect(read()).rejects.toThrow('500');
    answer = wordpress({ posts: (page) => (page === 2 ? new Error('socket hang up') : { body: [entry(page)], pages: 3 }) });
    await expect(read()).rejects.toThrow('nie odpowiada');
  });
  it('in Drupal stops the reading too', async () => {
    const node = (id: number) => ({
      id: String(id),
      attributes: { drupal_internal__nid: id, title: `T${id}`, status: true, created: '2026-01-02T10:00:00Z' },
    });
    answer = (url) =>
      url.pathname === '/jsonapi'
        ? { body: { links: { 'node--article': {} } } }
        : url.searchParams.has('page[offset]')
          ? { status: 502, body: 'bad gateway' }
          : { body: { data: [node(1)], links: { next: { href: 'https://d.example/jsonapi/node/article?page[offset]=50' } } } };
    await expect(readSource({ origin: 'drupal', address: 'https://d.example' })).rejects.toThrow('502');
  });
  it('is not seen where the list has really ended or is closed to us', async () => {
    answer = wordpress({
      posts: (page) => (page > 1 ? { status: 400, body: { code: 'rest_post_invalid_page_number' } } : { body: [entry(1)], pages: 2 }),
      users: () => ({ status: 401, body: { code: 'rest_user_cannot_view' } }),
      types: () => ({ body: { post: { slug: 'post', rest_base: 'posts' }, tajne: { slug: 'tajne', rest_base: 'tajne' } } }),
      tajne: () => ({ status: 403, body: { code: 'rest_forbidden' } }),
    });
    const channel = await read();
    expect(texts(channel)).toEqual(['T1']);
    // What was refused is named, so nobody finds out after the move.
    expect(channel['pressa:refused']).toEqual(['tajne']);
  });
});

describe('fields of ACF of a working site', () => {
  const links = (of: Record<string, (number | string)[]>) => ({
    'acf:attachment': (of.files ?? []).map((id) => ({ href: `https://wp.example/wp-json/wp/v2/media/${id}` })),
    'acf:post': (of.posts ?? []).map((id) => ({ href: `https://wp.example/wp-json/wp/v2/posts/${id}` })),
  });
  it('come with rows, pictures, relations, links and switches', async () => {
    answer = wordpress({
      posts: () => ({
        body: [
          entry(1, {
            acf: {
              cena: 5,
              podpis: 'Dom z ogrodem',
              opis: '<p>Duży <strong>dom</strong></p>',
              dostepny: true,
              od: '20260131',
              zdjecie: 71,
              galeria: [71, 72],
              podobne: [2],
              strona: { title: 'Zobacz', url: 'https://wp.example/t2/', target: '_blank' },
              miejsce: { address: 'Rynek 1', lat: 50.06, lng: 19.94, zoom: 14 },
              cechy: [
                { nazwa: 'Ogród', ile: 1 },
                { nazwa: 'Garaż', ile: 2 },
              ],
              adres: { ulica: 'Polna', miasto: 'Kraków' },
              kolory: ['r', 'g'],
              sekcje: [
                { acf_fc_layout: 'tekst', tresc: 'Raz' },
                { acf_fc_layout: 'obraz', plik: 72 },
              ],
            },
            _links: links({ files: [71, 72], posts: [2] }),
          }),
          entry(2, { acf: { cena: null, dostepny: false, zdjecie: false, galeria: false, cechy: null }, _links: {} }),
        ],
      }),
      media: (_, url) => ({
        body: (url.searchParams.get('include') ?? '')
          .split(',')
          .map((id) => ({ id: Number(id), source_url: `https://wp.example/wp-content/${id}.jpg`, alt_text: '' })),
      }),
    });
    const channel = await read();
    const report = await bring(channel);
    expect(report).toMatchObject({ posts: 2, groups: 1, problems: [] });
    const [group] = await fieldGroups();
    expect(Object.fromEntries(group.fields.map((item) => [item.name, item.type]))).toEqual({
      cena: 'number',
      podpis: 'text',
      opis: 'wysiwyg',
      dostepny: 'toggle',
      od: 'date',
      zdjecie: 'image',
      galeria: 'gallery',
      podobne: 'relationship',
      strona: 'link',
      miejsce: 'place',
      cechy: 'repeater',
      adres: 'group',
      kolory: 'checkbox',
      sekcje: 'flexible',
    });
    const other = await bySlug('t2');
    const values = await meta((await bySlug('t1')).id);
    expect(values).toMatchObject({
      cena: 5,
      podpis: 'Dom z ogrodem',
      dostepny: true,
      od: '2026-01-31',
      podobne: [other.id],
      strona: { url: 'https://wp.example/t2/', label: 'Zobacz', target: '_blank' },
      miejsce: { lat: 50.06, lng: 19.94, label: 'Rynek 1' },
      cechy: [
        { nazwa: 'Ogród', ile: 1 },
        { nazwa: 'Garaż', ile: 2 },
      ],
      adres: { ulica: 'Polna', miasto: 'Kraków' },
      kolory: ['r', 'g'],
      sekcje: [{ _layout: 'tekst', tresc: 'Raz' }, { _layout: 'obraz' }],
    });
    expect(values.opis).toContain('<strong>dom</strong>');
    // Pictures of fields are on the list of files like any other.
    expect(channel.item.filter((item: any) => item['wp:post_type'] === 'attachment')).toHaveLength(2);
  });
});

const panel = async () => {
  const screen = screens().find((one) => one.plugin === 'import-wordpress' && one.slug === 'import')!;
  const context = (query = '') => ({ user: boss, url: new URL(`http://localhost/${query}`), params: new URLSearchParams(query) });
  return {
    html: async (query = '') => screen.render(context(query)),
    act: async (name: string, values: Record<string, string | File> = {}) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(values)) form.set(key, value);
      const said = await screen.actions![name](form, context());
      for (let turn = 0; turn < 4; turn++) await runJobs();
      return said;
    },
  };
};
const wxr = (items: { id: number; title?: string; text: string; modified?: string; more?: string; type?: string }[]): File =>
  new File(
    [
      `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:dc="d" xmlns:content="c" xmlns:excerpt="e"><channel><title>Old</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url>${items
        .map(
          ({ id, title = `T${id}`, text, modified = '2026-01-02 10:00:00', more = '', type = 'post' }) =>
            `<item><title>${title}</title><link>https://old.example/t${id}/</link><guid>https://old.example/?p=${id}</guid><content:encoded><![CDATA[${text}]]></content:encoded><wp:post_id>${id}</wp:post_id><wp:post_date_gmt>2026-01-02 10:00:00</wp:post_date_gmt><wp:post_modified_gmt>${modified}</wp:post_modified_gmt><wp:post_name>t${id}</wp:post_name><wp:status>publish</wp:status><wp:post_type>${type}</wp:post_type>${more}</item>`,
        )
        .join('')}</channel></rss>`,
    ],
    'export.xml',
  );

describe('in the panel', () => {
  beforeEach(async () => {
    await setOption('active_plugins', []);
    await togglePlugin('import-wordpress', true);
  });
  afterEach(async () => {
    await setOption('active_plugins', []);
    syncPlugins();
    rmSync(dataDir('plugins', 'import-wordpress'), { recursive: true, force: true });
  });
  it('shows a finished page before the import, only to those who decide about it', async () => {
    const { act, html } = await panel();
    await act('check', {
      origin: 'file',
      file: wxr([
        {
          id: 7,
          title: 'Oferta',
          text: '<!-- wp:heading --><h2>Usługi</h2><!-- /wp:heading --><script>alert(1)</script>[contact-form-7 id="5"]',
        },
      ]),
    });
    expect(await html()).toContain('/?import-preview=7');
    const see = (user: User | null) =>
      duringVisit({ request: new Request('http://localhost/'), url: new URL('http://localhost/'), user, address: '1.1.1.1' }, () =>
        resolve(new URL('http://localhost/?import-preview=7')),
      );
    const query = await see(boss);
    expect(query).toMatchObject({ kind: 'single', title: 'Oferta', post: { id: 0, comments_open: 0 } });
    expect(query.post!.content).toContain('<h2>Usługi</h2>');
    expect(query.post!.content).toContain('Tu będzie formularz.');
    expect(query.post!.content).not.toContain('<script');
    expect((await see(null)).kind).toBe('home');
    expect((await see(await account('ewa', 'author'))).kind).toBe('home');
    expect(await all("SELECT id FROM {posts} WHERE title = 'Oferta'")).toEqual([]);
  });
  it('takes over what has changed on the old site and leaves alone what was changed here', async () => {
    const { act, html } = await panel();
    const bringFile = async (file: File, values = {}) => {
      await act('check', { origin: 'file', file });
      const plan = await html();
      await act('start', { types: '1', ...values });
      return plan;
    };
    const first = await bringFile(wxr([1, 2, 3].map((id) => ({ id, text: `<p>Pierwszy ${id}</p>` }))));
    expect(first).not.toContain('name="update"');
    await savePost({ content: '<p>Moje słowa</p>' }, (await bySlug('t2')).id, boss.id);
    const next = wxr([
      { id: 1, text: '<p>Drugi 1</p>', modified: '2026-02-02 10:00:00' },
      { id: 2, text: '<p>Drugi 2</p>', modified: '2026-02-02 10:00:00' },
      { id: 3, text: '<p>Pierwszy 3</p>' },
    ]);
    const plan = await bringFile(next, { update: 'safe' });
    expect(plan).toContain('od importu: 2');
    expect(plan).toContain('Poprawiane także tutaj: T2');
    expect((await bySlug('t1')).content).toContain('Drugi 1');
    expect((await bySlug('t2')).content).toContain('Moje słowa');
    expect(await html()).toContain('zostawiliśmy Twoją wersję: T2');
    // The same export again has nothing new for the first entry.
    expect(await bringFile(next)).toContain('od importu: 1');
    await bringFile(next, { update: 'all' });
    expect((await bySlug('t2')).content).toContain('Drugi 2');
    expect(await all("SELECT id FROM {posts} WHERE type = 'post'")).toHaveLength(3);
  });
  it('does not announce entries that move', async () => {
    const { act } = await panel();
    await act('check', { origin: 'file', file: wxr([{ id: 1, text: '<p>A</p>' }]) });
    await act('start', { types: '1' });
    expect((await meta((await bySlug('t1')).id)).social_to).toEqual([]);
  });
  it('takes up a reading that was cut short from the same place', async () => {
    let broken = true;
    answer = wordpress({
      posts: (page) => (page === 3 && broken ? { status: 500, body: 'x' } : { body: [entry(page)], pages: 3 }),
    });
    const { act, html } = await panel();
    await act('check', { origin: 'wordpress', address: 'https://wp.example' });
    const [job] = await listJobs('import-wordpress');
    expect([job.status, job.note]).toEqual(['waiting', expect.stringContaining('500')]);
    broken = false;
    asked.length = 0;
    await runSql("UPDATE {jobs} SET run_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", job.id);
    await runJobs();
    expect(asked.filter((address) => address.includes('/posts')).map((address) => new URL(address).searchParams.get('page'))).toEqual([
      '3',
    ]);
    expect(await html()).toContain('T3');
    expect(existsSync(dataDir('plugins', 'import-wordpress'))).toBe(true);
    expect(readdirSync(dataDir('plugins', 'import-wordpress')).filter((name) => name.startsWith('read-'))).toEqual([]);
  });
  it('tries again without the file, and only what was missing', async () => {
    let there = false;
    answer = () => undefined;
    vi.spyOn(outside, 'download').mockImplementation(async () => {
      if (!there) throw new Error('serwer odpowiedział 404');
      return PIXEL;
    });
    const { act, html } = await panel();
    await act('check', {
      origin: 'file',
      file: wxr([
        { id: 1, text: '<p>A</p><img src="https://old.example/a.png" alt="">' },
        { id: 9, text: '', type: 'attachment', more: '<wp:attachment_url>https://old.example/a.png</wp:attachment_url>' },
      ]),
    });
    await act('start', { files: '1', types: '1' });
    expect(await html()).toContain('value="again"');
    there = true;
    await act('again');
    expect((await bySlug('t1')).content).toMatch(/src="\/uploads\/[^"]+a-?\w*\.png"/);
    expect(await html()).not.toContain('value="again"');
    expect(readdirSync(dataDir('plugins', 'import-wordpress'))).toEqual([]);
    await expect(act('again')).rejects.toThrow('Pliku eksportu już nie ma');
  });
});
