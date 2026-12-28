import { beforeEach, describe, expect, it, vi } from 'vitest';
import { groupsFromFile, valuesOf } from '../plugins/import-wordpress/acf.ts';
import { codesOf, fromBakery, fromDivi, fromElementor, type Building } from '../plugins/import-wordpress/builders.ts';
import { judge, kept } from '../plugins/import-wordpress/compare.ts';
import { convert } from '../plugins/import-wordpress/convert.ts';
import { importFile, readChannel, readRules, seoFields, sortExtras } from '../plugins/import-wordpress/import.ts';
import { unserialize } from '../plugins/import-wordpress/php.ts';
import { planImport } from '../plugins/import-wordpress/plan.ts';
import { ghost, readPage, readSource } from '../plugins/import-wordpress/sources.ts';
import { all } from '../src/core/db.ts';
import { fieldGroups } from '../src/core/fields.ts';
import { loadOptions, option } from '../src/core/options.ts';
import { meta, postTerms, translations, type Post } from '../src/core/posts.ts';
import { findRedirect } from '../src/core/redirects.ts';
import { contentType, taxonomy } from '../src/core/types.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

/** Answers of other servers by address; a missing one is a page that does not exist. */
const answers: Record<string, unknown> = {};
const seen: { url: string; headers: Record<string, string> }[] = [];
vi.mock('../src/core/outside.ts', async (original) => ({
  ...(await original<object>()),
  requestOutside: async (url: string, { headers = {} }: { headers?: Record<string, string> } = {}) => {
    seen.push({ url, headers });
    const found = answers[url] ?? answers[url.split('?')[0]];
    return {
      status: found === undefined ? 404 : 200,
      statusText: '',
      headers: { 'content-type': typeof found === 'string' ? 'text/html' : 'application/json', 'x-wp-totalpages': '1' },
      body: Buffer.from(typeof found === 'string' ? found : JSON.stringify(found ?? {})),
    };
  },
}));
let boss: User;
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
});
const cdata = (text: string): string => `<![CDATA[${text}]]>`;
interface Item {
  id: number;
  type?: string;
  title?: string;
  content?: string;
  excerpt?: string;
  link?: string;
  name?: string;
  parent?: number;
  order?: number;
  status?: string;
  meta?: Record<string, string>;
  terms?: [string, string, string][];
}
const item = ({
  id,
  type = 'post',
  title = `T${id}`,
  content = '',
  excerpt = '',
  link = `https://old.example/${type === 'post' ? '' : `${type}/`}t${id}/`,
  name = `t${id}`,
  parent = 0,
  order = 0,
  status = 'publish',
  meta: own = {},
  terms = [],
}: Item): string =>
  `<item><title>${cdata(title)}</title><link>${link}</link><guid>https://old.example/?p=${id}</guid><dc:creator>${cdata('a')}</dc:creator><content:encoded>${cdata(content)}</content:encoded><excerpt:encoded>${cdata(excerpt)}</excerpt:encoded><wp:post_id>${id}</wp:post_id><wp:post_date_gmt>${cdata('2026-01-02 10:00:00')}</wp:post_date_gmt><wp:post_name>${cdata(name)}</wp:post_name><wp:status>${cdata(status)}</wp:status><wp:post_parent>${parent}</wp:post_parent><wp:menu_order>${order}</wp:menu_order><wp:post_type>${cdata(type)}</wp:post_type>${terms.map(([domain, slug, label]) => `<category domain="${domain}" nicename="${slug}">${cdata(label)}</category>`).join('')}${Object.entries(
    own,
  )
    .map(
      ([key, value]) => `<wp:postmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(value)}</wp:meta_value></wp:postmeta>`,
    )
    .join('')}</item>`;
const file = (items: Item[], more = ''): string =>
  `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:dc="d" xmlns:content="c" xmlns:excerpt="e"><channel><title>Old</title><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url>${more}${items.map(item).join('')}</channel></rss>`;
/** What PHP would write for a value. */
const php = (value: unknown): string =>
  value === null
    ? 'N;'
    : typeof value === 'boolean'
      ? `b:${Number(value)};`
      : typeof value === 'number'
        ? `i:${value};`
        : typeof value === 'string'
          ? `s:${Buffer.byteLength(value)}:"${value}";`
          : `a:${Object.keys(value as object).length}:{${Object.entries(value as object)
              .map(([key, one]) => (Array.isArray(value) ? `i:${key};` : php(key)) + php(one))
              .join('')}}`;
const run = (items: Item[], more = '', options = {}) =>
  importFile(file(items, more), boss.id, { files: false, authors: false, types: true, ...options });
const bySlug = async (slug: string): Promise<Post> => (await all<Post>('SELECT * FROM {posts} WHERE slug = ?', slug))[0];

describe('values of PHP', () => {
  it('are read with lengths in bytes', () => {
    expect(unserialize(php({ a: 'żółw', b: [1, true, null], c: { d: 'x"y;' } }))).toEqual({
      a: 'żółw',
      b: [1, true, null],
      c: { d: 'x"y;' },
    });
    expect(unserialize('d:1.5;')).toBe(1.5);
  });
  it('are refused when they are damaged or hold objects', () => {
    for (const bad of [
      'O:8:"stdClass":0:{}',
      'a:2:{i:0;s:3:"ab',
      's:99:"a";',
      'text',
      'a:999999999:{}',
      'a:1:{s:9:"__proto__";O:1:"A":0:{}}',
    ])
      expect(unserialize(bad), bad).toBeUndefined();
    expect(Object.keys(unserialize(php({ constructor: 1, ok: 2 })) as object)).toEqual(['ok']);
  });
});

describe('page builders', () => {
  const lost: string[] = [];
  const building: Building = {
    picture: (id) => (id === '7' ? { url: '/uploads/7.jpg', alt: 'Siódme' } : undefined),
    form: (id) => (id === 'f1' ? '<div class="block-dynamic" data-block="form" data-attrs="{}"></div>' : undefined),
    missing: (name) => {
      lost.push(name);
    },
  };
  const blocks = (html: string): string => convert(html, { pictures: () => [], missing: () => undefined });
  beforeEach(() => {
    lost.length = 0;
  });
  it('of Elementor become blocks, with forms in their place', () => {
    const widget = (widgetType: string, settings: object, id = 'x'): object => ({
      id,
      elType: 'widget',
      widgetType,
      settings,
      elements: [],
    });
    const tree = [
      {
        elType: 'section',
        settings: { background_background: 'classic' },
        elements: [
          {
            elType: 'column',
            settings: [],
            elements: [
              widget('heading', { title: 'Nagłówek', header_size: 'h1' }),
              widget('text-editor', { editor: '<p>Tekst <b>gruby</b></p>' }),
              widget('button', { text: 'Dalej', link: { url: 'https://old.example/x/' } }),
            ],
          },
          {
            elType: 'column',
            settings: [],
            elements: [
              widget('image', { image: { id: 7, url: '' } }),
              widget('accordion', { tabs: [{ tab_title: 'Pytanie', tab_content: 'Odpowiedź' }] }),
            ],
          },
        ],
      },
      {
        elType: 'container',
        settings: {},
        elements: [widget('form', { form_fields: [] }, 'f1'), widget('strange-thing', { title: 'Zostaje' }), widget('spacer', {})],
      },
    ];
    const html = blocks(fromElementor(JSON.stringify(tree), building));
    expect(html).toMatch(
      /^<section class="block-group bg-band pad-m"><div class="block-columns"><div class="block-column"><h1>Nagłówek<\/h1>/,
    );
    expect(html).toContain('<div class="block-buttons"><a class="block-button" href="https://old.example/x/">Dalej</a></div>');
    expect(html).toContain('<img src="/uploads/7.jpg" alt="Siódme" loading="lazy">');
    expect(html).toContain('<summary>Pytanie</summary><div class="block-details-body"><p>Odpowiedź</p></div>');
    expect(html).toMatch(/data-block="form"[^>]*><\/div>\s*<h3>Zostaje<\/h3>/);
    expect(lost).toEqual(['elementor:strange-thing']);
    expect([fromElementor('nie json', building), fromElementor('{}', building)]).toEqual(['', '']);
  });
  it('of Divi and WPBakery become blocks too', () => {
    const divi =
      '[et_pb_section fb_built="1"][et_pb_row column_structure="1_2,1_2"][et_pb_column type="1_2"][et_pb_text _builder_version="4"]<h2>Tytuł</h2><p>Tekst</p>[/et_pb_text][/et_pb_column][et_pb_column type="1_2"][et_pb_image src="https://old.example/a.jpg" alt="Kot"][/et_pb_image][et_pb_button button_text="Kup" button_url="/kup/" /][/et_pb_column][/et_pb_row][et_pb_row][et_pb_column][et_pb_toggle title="Pytanie"]Odpowiedź[/et_pb_toggle][et_pb_weird title="Coś"]X[/et_pb_weird][/et_pb_column][/et_pb_row][/et_pb_section]';
    const first = blocks(fromDivi(divi, building));
    expect(first).toContain('<div class="block-columns"><div class="block-column"><h2>Tytuł</h2><p>Tekst</p></div>');
    expect(first).toContain('<a class="block-button" href="/kup/">Kup</a>');
    expect(first).toContain('<summary>Pytanie</summary>');
    expect(lost).toEqual(['divi:weird']);
    expect(first).not.toContain('[');
    const bakery = `[vc_row][vc_column width="1/2"][vc_column_text]Pierwszy

Drugi[/vc_column_text][/vc_column][vc_column width="1/2"][vc_single_image image="7" img_size="full"][vc_btn title="Napisz" link="url:https%3A%2F%2Fold.example%2Fk%2F|title:K"][/vc_column][/vc_row][vc_row][vc_column][vc_custom_heading text="Dalej" font_container="tag:h3|text_align:left"][vc_raw_html]${Buffer.from(encodeURIComponent('<p>Surowe</p>')).toString('base64')}[/vc_raw_html][vc_tta_accordion][vc_tta_section title="A"][vc_column_text]B[/vc_column_text][/vc_tta_section][/vc_tta_accordion][/vc_column][/vc_row]`;
    const second = blocks(fromBakery(bakery, building));
    expect(second).toContain('<p>Pierwszy</p>\n<p>Drugi</p>');
    expect(second).toContain('src="/uploads/7.jpg"');
    expect(second).toContain('href="https://old.example/k/"');
    expect(second).toContain('<h3>Dalej</h3><p>Surowe</p>');
    expect(second).toContain('<summary>A</summary>');
  });
  it('do not trip over codes that are never closed', () => {
    expect(codesOf('a [vc_x b="1"] c [vc_y]d[/vc_y] [other]', /^vc_/)).toEqual([
      'a ',
      { name: 'vc_x', data: { b: '1' }, children: [] },
      ' c ',
      { name: 'vc_y', data: {}, children: ['d'] },
      ' [other]',
    ]);
  });
});

describe('fields of ACF', () => {
  const rows: Item[] = [
    {
      id: 50,
      type: 'acf-field-group',
      name: 'group_a',
      title: 'Oferta',
      content: php({ location: [[{ param: 'post_type', operator: '==', value: 'oferta' }]] }),
    },
    {
      id: 51,
      type: 'acf-field',
      parent: 50,
      order: 0,
      name: 'field_1',
      excerpt: 'cena',
      title: 'Cena',
      content: php({ type: 'number', required: 1, instructions: 'W złotych', min: '1' }),
    },
    {
      id: 52,
      type: 'acf-field',
      parent: 50,
      order: 1,
      name: 'field_2',
      excerpt: 'cechy',
      title: 'Cechy',
      content: php({ type: 'repeater', button_label: 'Dodaj cechę' }),
    },
    { id: 53, type: 'acf-field', parent: 52, order: 0, name: 'field_3', excerpt: 'nazwa', title: 'Nazwa', content: php({ type: 'text' }) },
    {
      id: 54,
      type: 'acf-field',
      parent: 50,
      order: 2,
      name: 'field_4',
      excerpt: 'podobne',
      title: 'Podobne',
      content: php({ type: 'relationship', post_type: ['oferta'] }),
    },
    {
      id: 55,
      type: 'acf-field',
      parent: 50,
      order: 3,
      name: 'field_5',
      excerpt: 'kolor',
      title: 'Kolor',
      content: php({ type: 'select', choices: { r: 'Czerwony', g: 'Zielony' } }),
    },
    { id: 56, type: 'acf-field', parent: 50, order: 4, name: 'field_6', excerpt: 'od', title: 'Od', content: php({ type: 'date_picker' }) },
  ];
  it('come with their definitions, rows and relations, and make the type they belong to', async () => {
    const report = await run([
      ...rows,
      {
        id: 1,
        type: 'oferta',
        link: 'https://old.example/oferty/dom/',
        name: 'dom',
        meta: {
          cena: '120',
          _cena: 'field_1',
          cechy: '2',
          cechy_0_nazwa: 'Ogród',
          cechy_1_nazwa: 'Garaż',
          podobne: php(['2']),
          kolor: 'g',
          od: '20260131',
          luzne: 'tak',
        },
        terms: [['miasto', 'krakow', 'Kraków']],
      },
      { id: 2, type: 'oferta', link: 'https://old.example/oferty/blok/', name: 'blok' },
    ]);
    expect(report).toMatchObject({ posts: 2, groups: 1, types: 2, problems: [] });
    expect(contentType('oferta')).toMatchObject({ slug: 'oferty', label: 'Oferta', taxonomies: ['miasto'] });
    expect(taxonomy('miasto')).toMatchObject({ slug: 'miasto', hierarchical: false });
    const [group] = await fieldGroups();
    expect(group.location).toEqual([[{ param: 'type', operator: '==', value: 'oferta' }]]);
    expect(group.fields).toEqual([
      { name: 'cena', label: 'Cena', type: 'number', help: 'W złotych', required: true, min: 1 },
      { name: 'cechy', label: 'Cechy', type: 'repeater', button: 'Dodaj cechę', fields: [{ name: 'nazwa', label: 'Nazwa', type: 'text' }] },
      { name: 'podobne', label: 'Podobne', type: 'relationship', postType: 'oferta' },
      { name: 'kolor', label: 'Kolor', type: 'select', options: { r: 'Czerwony', g: 'Zielony' } },
      { name: 'od', label: 'Od', type: 'date' },
    ]);
    const [house, flat] = [await bySlug('dom'), await bySlug('blok')];
    const values = await meta(house.id);
    expect(values).toMatchObject({
      cena: 120,
      cechy: [{ nazwa: 'Ogród' }, { nazwa: 'Garaż' }],
      podobne: [flat.id],
      kolor: 'g',
      od: '2026-01-31',
      luzne: 'tak',
    });
    expect(Object.keys(values).filter((name) => /^cechy_/.test(name))).toEqual([]);
    expect((await postTerms(house.id, 'miasto')).map((term) => term.name)).toEqual(['Kraków']);
    // The same file once more changes nothing.
    expect(await run([...rows, { id: 1, type: 'oferta', link: 'https://old.example/oferty/dom/', name: 'dom' }])).toMatchObject({
      posts: 0,
      skipped: 1,
    });
    expect(await fieldGroups()).toHaveLength(1);
  });
  it('are read from the file of the plugin as well', () => {
    const groups = groupsFromFile(
      JSON.stringify([
        {
          key: 'group_1',
          title: 'G',
          fields: [
            {
              key: 'field_a',
              name: 'bloki',
              label: 'Bloki',
              type: 'flexible_content',
              layouts: { l1: { name: 'cytat', label: 'Cytat', sub_fields: [{ key: 'field_b', name: 'kto', label: 'Kto', type: 'text' }] } },
            },
            { key: 'field_c', name: 'adres', label: 'Adres', type: 'google_map' },
            {
              key: 'field_d',
              name: 'dane',
              label: 'Dane',
              type: 'group',
              sub_fields: [{ key: 'field_e', name: 'tel', label: 'Tel', type: 'text' }],
            },
          ],
          location: [],
        },
      ]),
    )!;
    const look = { media: () => undefined, post: () => undefined, term: () => undefined, html: (text: string) => text };
    expect(
      valuesOf(
        groups[0].fields,
        new Map([
          ['bloki', php(['cytat'])],
          ['bloki_0_kto', 'Ola'],
          ['adres', php({ address: 'Rynek 1', lat: 50.06, lng: 19.94 }).replace(/i:(50.06|19.94);/g, 'd:$1;')],
          ['dane_tel', '123'],
        ]),
        look,
      ),
    ).toEqual({ bloki: [{ _layout: 'cytat', kto: 'Ola' }], adres: { lat: 50.06, lng: 19.94, label: 'Rynek 1' }, dane: { tel: '123' } });
    expect(groupsFromFile('{"a":1}')).toBeNull();
  });
});

it('joins language versions of Polylang and adds the languages', async () => {
  const term = (taxonomy_: string, id: number, slug: string, name: string, about = ''): string =>
    `<wp:term><wp:term_id>${id}</wp:term_id><wp:term_taxonomy>${taxonomy_}</wp:term_taxonomy><wp:term_slug>${slug}</wp:term_slug><wp:term_name>${name}</wp:term_name><wp:term_description>${cdata(about)}</wp:term_description></wp:term>`;
  const report = await run(
    [
      {
        id: 1,
        name: 'dom',
        title: 'Dom',
        terms: [
          ['language', 'pl', 'Polski'],
          ['post_translations', 'pll_1', 'pll_1'],
          ['category', 'domy', 'Domy'],
        ],
      },
      {
        id: 2,
        name: 'house',
        title: 'House',
        terms: [
          ['language', 'en', 'English'],
          ['post_translations', 'pll_1', 'pll_1'],
        ],
      },
      { id: 3, name: 'only', title: 'Only', terms: [['language', 'en', 'English']] },
    ],
    term('post_translations', 90, 'pll_1', 'pll_1', php({ pl: 1, en: 2 })),
  );
  expect(report).toMatchObject({ posts: 3, languages: 1, problems: [] });
  expect(option('languages')).toEqual(['en']);
  const house = await bySlug('house');
  expect(house.language).toBe('en');
  expect((await translations(house)).map((post) => post.slug).sort()).toEqual(['dom', 'house']);
  expect((await bySlug('only')).language).toBe('en');
});
it('takes redirects of plugins and search settings of the less common ones', async () => {
  const json = JSON.stringify({
    redirects: [
      { url: '/stary/', match_type: 'url', action_type: 'url', action_code: 301, action_data: { url: '/t1/' }, enabled: true },
      { url: '/zniknal/', match_type: 'url', action_type: 'error', action_code: 410, enabled: true },
      {
        url: '^/blog/(.*)',
        regex: true,
        match_type: 'url',
        action_type: 'url',
        action_code: 302,
        action_data: { url: '/nowy/' },
        enabled: true,
      },
      { url: '/agent/', match_type: 'agent', action_type: 'url', action_data: {}, enabled: true },
    ],
  });
  expect(readRules(json)).toEqual([
    { source: '/stary/', target: '/t1/', code: 301 },
    { source: '/zniknal/', target: '', code: 410 },
    { source: '/blog/*', target: '/nowy/', code: 302 },
  ]);
  expect(readRules('Origin,Target,Type,Format\n"stary, dwa",/t1/,301,plain\nx,,410,plain')).toEqual([
    { source: 'stary, dwa', target: '/t1/', code: 301 },
    { source: 'x', target: '', code: 410 },
  ]);
  expect(readRules('a;b')).toBeNull();
  expect(await run([{ id: 1 }], '', { forms: [json] })).toMatchObject({ rules: 3 });
  await loadOptions();
  expect((await findRedirect('/stary/'))?.location).toBe('/t1/');
  expect((await findRedirect('/zniknal/'))?.rule.code).toBe(410);
  expect(sortExtras([json, '[{"key":"group_1","fields":[]}]'])).toMatchObject({
    forms: [],
    groups: [{ key: 'group_1' }],
    rules: expect.any(Array),
  });
  const seo = (values: Record<string, string>) =>
    seoFields(
      (key) => values[key] ?? '',
      () => undefined,
    );
  expect(
    seo({
      _seopress_titles_title: '%%post_title%% x',
      _seopress_titles_desc: 'Opis',
      _seopress_robots_index: 'yes',
      _seopress_analysis_target_kw: 'dom, ogród',
    }),
  ).toMatchObject({ seo_description: 'Opis', seo_noindex: true, seo_focus: 'dom' });
  expect(seo({ _aioseo_title: 'T', _aioseo_description: 'D' })).toEqual({ seo_title: 'T', seo_description: 'D' });
});
it('shows what an import would bring before anything is saved', async () => {
  const xml = file([
    { id: 1, content: '<!-- wp:paragraph --><p>A</p><!-- /wp:paragraph -->[slider id="3"]' },
    {
      id: 2,
      type: 'page',
      meta: {
        _elementor_edit_mode: 'builder',
        _elementor_data: JSON.stringify([{ elType: 'widget', widgetType: 'dziwny', settings: {} }]),
      },
    },
    { id: 3, type: 'realizacja' },
    { id: 4, type: 'product' },
    { id: 5, status: 'trash' },
    { id: 6, type: 'revision', status: 'inherit' },
  ]);
  const plan = await planImport(readChannel(xml), sortExtras([]));
  expect(plan).toMatchObject({ title: 'Old', left: 2, here: 0, builders: { Elementor: 1 } });
  expect(plan.types).toEqual(
    expect.arrayContaining([
      { name: 'post', count: 1, fate: 'known' },
      { name: 'realizacja', count: 1, fate: 'new' },
      { name: 'product', count: 1, fate: 'shop' },
    ]),
  );
  expect(plan.missing).toEqual(
    expect.arrayContaining([
      ['[slider]', 1],
      ['elementor:dziwny', 1],
    ]),
  );
  expect((await all('SELECT id FROM {posts}')).length).toBe(0);
  await importFile(xml, boss.id, { files: false, authors: false, types: true });
  expect((await planImport(readChannel(xml), sortExtras([]))).here).toBe(3);
});

describe('other systems', () => {
  beforeEach(() => {
    for (const name of Object.keys(answers)) delete answers[name];
    seen.length = 0;
  });
  const items = (channel: any, type = 'post'): any[] => channel.item.filter((one: any) => one['wp:post_type'] === type);
  it('Ghost: a file with addresses that wait for the site', () => {
    const channel = ghost(
      JSON.stringify({
        db: [
          {
            data: {
              settings: [{ key: 'title', value: 'Duch' }],
              posts: [
                {
                  id: 'a',
                  title: 'P',
                  slug: 'p',
                  html: '<p>x</p><img src="__GHOST_URL__/content/images/1.png">',
                  status: 'published',
                  published_at: '2026-02-01T10:00:00.000Z',
                  feature_image: '__GHOST_URL__/content/images/c.png',
                  type: 'post',
                },
                { id: 'b', title: 'Strona', slug: 's', html: '', status: 'draft', type: 'page' },
              ],
              tags: [
                { id: 't', name: 'News', slug: 'news' },
                { id: 'h', name: '#internal', slug: 'hash-internal' },
              ],
              posts_tags: [
                { post_id: 'a', tag_id: 't', sort_order: 0 },
                { post_id: 'a', tag_id: 'h', sort_order: 1 },
              ],
              posts_meta: [{ post_id: 'a', meta_description: 'Opis' }],
              users: [],
              posts_authors: [],
            },
          },
        ],
      }),
      'https://ghost.example/',
    );
    const [post] = items(channel);
    expect([post.link, post['wp:post_date_gmt'], post.category.map((term: any) => term['@nicename'])]).toEqual([
      'https://ghost.example/p/',
      '2026-02-01 10:00:00',
      ['news'],
    ]);
    expect(items(channel, 'attachment').map((one) => one['wp:attachment_url'])).toEqual([
      'https://ghost.example/content/images/1.png',
      'https://ghost.example/content/images/c.png',
    ]);
    expect(items(channel, 'page')[0]['wp:status']).toBe('draft');
    expect(() => ghost('{}', 'https://a.example')).toThrow('Ghosta');
    expect(() => ghost('{"data":{"posts":[]}}', '')).toThrow('adres');
  });
  it('any site: the main text of a page without what surrounds it', () => {
    const page = readPage(
      `<html><head><title>X | Firma</title><meta property="og:image" content="/c.jpg"><meta name="description" content="Opis"></head><body><nav>Menu</nav><header>Logo</header><main><h1>Oferta</h1><p>${'Długi tekst o ofercie firmy. '.repeat(5)}<a href="/kontakt">Kontakt</a></p><img data-src="img/a.jpg" srcset="x 1w"><div class="share-buttons">Udostępnij</div><script>x()</script></main><footer>Stopka</footer></body></html>`,
      'https://any.example/oferta',
    )!;
    expect([page.title, page.type, page.slug, page.image]).toEqual(['Oferta', 'page', 'oferta', 'https://any.example/c.jpg']);
    expect(page.html).toContain('href="https://any.example/kontakt"');
    expect(page.html).toContain('src="https://any.example/img/a.jpg"');
    for (const word of ['Menu', 'Logo', 'Udostępnij', 'Stopka', 'x()', 'srcset', '<h1']) expect(page.html).not.toContain(word);
    expect(readPage('<body><p>krótko</p></body>', 'https://any.example/x')).toBeNull();
  });
  it('any site: pages of its map, also a divided one', async () => {
    const text = `<main><h1>T</h1><p>${'Słowa na stronie. '.repeat(6)}</p></main>`;
    Object.assign(answers, {
      'https://any.example/robots.txt': 'Sitemap: https://any.example/map.xml',
      'https://any.example/map.xml':
        '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://any.example/pages.xml</loc></sitemap></sitemapindex>',
      'https://any.example/pages.xml':
        '<?xml version="1.0"?><urlset><url><loc>https://any.example/a</loc></url><url><loc>https://www.any.example/blog/b</loc></url><url><loc>https://other.example/c</loc></url><url><loc>https://any.example/x.pdf</loc></url></urlset>',
      'https://any.example/a': text,
      'https://www.any.example/blog/b': text,
    });
    const channel = await readSource({ origin: 'site', address: 'https://any.example' });
    expect(channel.item.map((one: any) => [one.link, one['wp:post_type']])).toEqual([
      ['https://any.example/a', 'page'],
      ['https://www.any.example/blog/b', 'post'],
    ]);
    await expect(readSource({ origin: 'site', address: 'https://empty.example' })).rejects.toThrow('mapy');
  });
  it('WordPress that works, read through its REST interface', async () => {
    const api = 'https://wp.example/wp-json';
    Object.assign(answers, {
      [`${api}/`]: { name: 'Stara', home: 'https://wp.example', namespaces: ['wp/v2'] },
      [`${api}/wp/v2/taxonomies`]: {
        category: { slug: 'category', rest_base: 'categories' },
        miasto: { slug: 'miasto', rest_base: 'miasto' },
      },
      [`${api}/wp/v2/categories`]: [{ id: 3, slug: 'news', name: 'News &amp; co', parent: 0 }],
      [`${api}/wp/v2/miasto`]: [{ id: 4, slug: 'krakow', name: 'Kraków' }],
      [`${api}/wp/v2/users`]: [{ id: 9, slug: 'ola', name: 'Ola' }],
      [`${api}/wp/v2/types`]: {
        post: { slug: 'post', rest_base: 'posts' },
        oferta: { slug: 'oferta', rest_base: 'oferta' },
        attachment: { slug: 'attachment', rest_base: 'media' },
        wp_block: { slug: 'wp_block', rest_base: 'blocks' },
      },
      [`${api}/wp/v2/posts`]: [
        {
          id: 1,
          slug: 'pierwszy',
          link: 'https://wp.example/pierwszy/',
          title: { rendered: 'Pierwszy &#8211; wpis' },
          content: { rendered: '<p>Tekst</p><img src="/wp-content/a.jpg">' },
          excerpt: { rendered: '<p>Skrót [&hellip;]</p>' },
          date_gmt: '2026-03-01T08:00:00',
          status: 'publish',
          categories: [3],
          author: 9,
          featured_media: 7,
          lang: 'pl',
          translations: { pl: 1, en: 2 },
          yoast_head_json: { title: 'SEO', description: 'Opis', robots: { index: 'noindex' } },
          acf: { cena: 5 },
        },
      ],
      [`${api}/wp/v2/oferta`]: [
        {
          id: 5,
          slug: 'dom',
          link: 'https://wp.example/oferty/dom/',
          title: { rendered: 'Dom' },
          content: { rendered: '' },
          date_gmt: '2026-03-01T08:00:00',
          status: 'publish',
          miasto: [4],
        },
      ],
      [`${api}/wp/v2/media`]: [{ id: 7, source_url: 'https://wp.example/wp-content/c.jpg', alt_text: 'Okładka' }],
      [`${api}/wp/v2/comments`]: [
        { id: 1, post: 1, author_name: 'Jan', content: { rendered: '<p>Super</p>' }, date_gmt: '2026-03-02T08:00:00' },
      ],
    });
    const channel = await readSource({ origin: 'wordpress', address: 'https://wp.example/' });
    const report = await importFile(channel, boss.id, { files: false, authors: false, types: true });
    expect(report).toMatchObject({ posts: 2, comments: 1, types: 2, problems: [] });
    const post = await bySlug('pierwszy');
    expect([post.title, post.excerpt, post.published_at]).toEqual(['Pierwszy – wpis', 'Skrót', '2026-03-01T08:00:00.000Z']);
    expect(await meta(post.id)).toMatchObject({ seo_title: 'SEO', seo_description: 'Opis', seo_noindex: true, cena: '5' });
    expect((await postTerms(post.id, 'category')).map((term) => term.name)).toEqual(['News & co']);
    expect(contentType('oferta')?.slug).toBe('oferty');
    expect(report.pairs).toContainEqual(['https://wp.example/pierwszy/', '/pierwszy/']);
    // With a password the texts come with their blocks, and a wrong one is told at once.
    await expect(readSource({ origin: 'wordpress', address: 'https://wp.example', user: 'a', key: 'b' })).rejects.toThrow('odrzucił');
    expect(seen.at(-1)!.headers.Authorization).toBe(`Basic ${Buffer.from('a:b').toString('base64')}`);
    await expect(readSource({ origin: 'wordpress', address: 'https://nothing.example' })).rejects.toThrow('nie odpowiada jak WordPress');
  });
  it('Joomla and Drupal, through what they offer to programs', async () => {
    Object.assign(answers, {
      'https://j.example/api/index.php/v1/content/categories': {
        data: [{ id: '8', attributes: { alias: 'porady', title: 'Porady', parent_id: 1 } }],
      },
      'https://j.example/api/index.php/v1/content/articles': {
        data: [
          {
            id: '3',
            attributes: {
              title: 'Artykuł',
              alias: 'artykul',
              text: '<p>A</p><img src="images/a.jpg#joomlaImage://x">',
              state: 1,
              created: '2026-01-05 09:00:00',
              images: '{"image_intro":"images/c.jpg#joomlaImage://y","image_intro_alt":"C"}',
              language: 'pl-PL',
              metadesc: 'M',
            },
            relationships: { category: { data: { id: '8' } } },
          },
        ],
      },
      'https://d.example/jsonapi': { links: { 'node--article': {}, 'taxonomy_term--tags': {} } },
      'https://d.example/jsonapi/node/article': {
        data: [
          {
            type: 'node--article',
            id: 'u',
            attributes: {
              drupal_internal__nid: 12,
              title: 'Węzeł',
              body: { processed: '<p>D</p>' },
              path: { alias: '/news/wezel' },
              created: '2026-01-06T09:00:00+00:00',
              status: true,
              langcode: 'pl',
            },
            relationships: {
              field_image: { data: { type: 'file--file', id: 'f', meta: { alt: 'Alt' } } },
              field_tags: { data: [{ type: 'taxonomy_term--tags', id: 't' }] },
            },
          },
        ],
        included: [
          { type: 'file--file', id: 'f', attributes: { uri: { url: '/sites/default/files/x.jpg' } } },
          { type: 'taxonomy_term--tags', id: 't', attributes: { name: 'Tag Jeden' } },
        ],
      },
    });
    const joomla = await readSource({ origin: 'joomla', address: 'https://j.example', key: 'token' });
    expect(items(joomla)[0]).toMatchObject({
      title: 'Artykuł',
      link: 'https://j.example/porady/artykul',
      'content:encoded': '<p>A</p><img src="https://j.example/images/a.jpg">',
    });
    expect(items(joomla, 'attachment').map((one) => one['wp:attachment_url'])).toEqual([
      'https://j.example/images/a.jpg',
      'https://j.example/images/c.jpg',
    ]);
    expect(seen[0].headers['X-Joomla-Token']).toBe('token');
    await expect(readSource({ origin: 'joomla', address: 'https://j.example' })).rejects.toThrow('token');
    const drupal = await readSource({ origin: 'drupal', address: 'https://d.example' });
    expect(items(drupal)[0]).toMatchObject({
      title: 'Węzeł',
      link: 'https://d.example/news/wezel',
      'wp:post_name': 'wezel',
      category: [
        { '@domain': 'post_tag', '@nicename': 'tag-jeden', '#text': 'Tag Jeden' },
        { '@domain': 'language', '@nicename': 'pl', '#text': 'pl' },
      ],
    });
  });
});

it('compares pages of both sites', () => {
  const page = (text: string, images = ''): string => `<main><h1>T</h1><p>${text}</p>${images}</main>`;
  const words = 'Jeden dwa trzy cztery pięć sześć siedem osiem dziewięć dziesięć';
  expect(kept('a pies kot', 'kot')).toBe(0.5);
  const at = 'https://old.example/a/';
  expect(judge({ status: 200, html: page(words) }, { status: 200, html: page(words) }, 'same', at, '/a/')).toMatchObject({
    grade: 'good',
    words: 1,
  });
  expect(
    judge({ status: 200, html: page(words, '<img src="/a.jpg">') }, { status: 200, html: page(words) }, 'moved', at, '/a/'),
  ).toMatchObject({ grade: 'look', images: [1, 0] });
  expect(
    judge(
      { status: 200, html: page(words) },
      { status: 200, html: page('Zupełnie inna treść tej strony, która nic nie mówi o liczbach') },
      'same',
      at,
      '/a/',
    ).grade,
  ).toBe('bad');
  expect(judge({ status: 200, html: page(words) }, { status: 200, html: page(words) }, 'lost', at, '/a/').grade).toBe('bad');
  expect(judge({ status: 404, html: '' }, { status: 200, html: page(words) }, 'same', at, '/a/').grade).toBe('look');
});
it('tells a wrong address of an old site', async () => {
  await expect(readSource({ origin: 'site', address: 'ftp://a' })).rejects.toThrow('pełny adres');
});
