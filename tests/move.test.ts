import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convert, type Context } from '../plugins/import-wordpress/convert.ts';
import { readContactForm, readElementorForms, readForms, readWpForms } from '../plugins/import-wordpress/forms.ts';
import { byOldNumber, importFile, oldPath, seoFields, variables } from '../plugins/import-wordpress/import.ts';
import { flowAround, renderBlock } from '../src/core/blocks.ts';
import { all, get, run as query } from '../src/core/db.ts';
import { embedSource } from '../src/core/embed.ts';
import { storeFile } from '../src/core/media.ts';
import { menus, saveMenu } from '../src/core/menus.ts';
import { setOption } from '../src/core/options.ts';
import { field, findPost, permalink, savePost, saveTerm, setMeta, type Post } from '../src/core/posts.ts';
import { pluginSettings } from '../src/core/plugins.ts';
import { findRedirect, saveRedirect } from '../src/core/redirects.ts';
import type { User } from '../src/core/users.ts';
import { cleanHtml, slugify } from '../src/core/util.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
beforeEach(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
});

const meta = (values: Record<string, string>): string =>
  Object.entries(values)
    .map(
      ([key, value]) => `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`,
    )
    .join('');
const item = (id: number, type: string, values: Record<string, string> = {}, extra = ''): string => {
  const data: Record<string, string> = {
    title: `T${id}`,
    link: `https://www.old.example/${id}/`,
    guid: `https://old.example/?p=${id}`,
    'dc:creator': 'ola',
    'content:encoded': '',
    'wp:post_id': String(id),
    'wp:post_type': type,
    'wp:status': 'publish',
    'wp:post_name': `t${id}`,
    'wp:post_date_gmt': '2020-02-03 04:05:06',
    'wp:post_parent': '0',
    ...values,
  };
  return `<item>${Object.entries(data)
    .map(([key, value]) => `<${key}><![CDATA[${value}]]></${key}>`)
    .join('')}${extra}</item>`;
};
const file = (items: string, head = ''): string =>
  `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d"><channel><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url>${head}${items}</channel></rss>`;
const run = (xml: string, options = {}) => importFile(xml, admin.id, { files: false, authors: false, ...options });

describe('texts from WordPress', () => {
  it('become blocks that can be edited', () => {
    const cases: [string, string][] = [
      [
        '<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><p>a</p></div><!-- /wp:column --><div class="wp-block-column"></div></div><!-- /wp:columns -->',
        '<div class="block-columns"><div class="block-column"><p>a</p></div><div class="block-column"><p></p></div></div>',
      ],
      [
        '<!-- wp:buttons --><div class="wp-block-buttons"><div class="wp-block-button is-style-outline"><a class="wp-block-button__link" href="/x/">Go &amp; see</a></div></div>',
        '<div class="block-buttons"><a class="block-button is-outline" href="/x/">Go &amp; see</a></div>',
      ],
      ['<!-- wp:group --><div class="wp-block-group"><div class="wp-block-group__inner-container"><p>a</p></div></div>', '<p>a</p>'],
      [
        '<!-- wp:embed --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">\nhttps://www.youtube.com/watch?v=abcdefghijk\n</div></figure>',
        '<figure class="embed"><iframe src="https://www.youtube-nocookie.com/embed/abcdefghijk" title="Film" loading="lazy" allowfullscreen=""></iframe></figure>',
      ],
      [
        '<!-- wp:cover --><div class="wp-block-cover"><div role="img" class="wp-block-cover__image-background has-parallax" style="background-position:50% 50%;background-image:url(/b.jpg)"></div><div class="wp-block-cover__inner-container"><p>a</p></div></div>',
        '<section class="block-cover bg-dark dim-50"><img src="/b.jpg" alt="" loading="lazy"><div class="block-cover-inner"><p>a</p></div></section>',
      ],
      [
        '<!-- wp:latest-posts {"postsToShow":5} /-->',
        '<div class="block-dynamic" data-block="posts" data-attrs="{&quot;count&quot;:5}"></div>',
      ],
      [
        '<!-- wp:quote --><blockquote class="wp-block-quote"><p>a</p><cite>b</cite></blockquote>',
        '<blockquote><p>a</p><p class="ink-muted">b</p></blockquote>',
      ],
      [
        '<!-- wp:table --><figure class="wp-block-table"><table class="x"><tbody><tr><td>a</td></tr></tbody></table></figure>',
        '<table><tbody><tr><td>a</td></tr></tbody></table>',
      ],
    ];
    for (const [source, result] of cases) expect(convert(source).replace(/\n/g, '')).toBe(result);
  });
  it('keep paragraphs, captions, code and galleries of the classic editor', () => {
    const missing = vi.fn();
    const context: Context = { pictures: (ids) => ids.map((id) => ({ url: `/${id}.jpg`, alt: '', caption: `c${id}` })), missing };
    expect(convert('One\ntwo\n\n<h2>Head</h2>\nThree\n<pre>a\n\nb</pre>\nFour')).toBe(
      '<p>One<br>two</p>\n<h2>Head</h2>\n<p>Three</p>\n<pre>a\n\nb</pre>\n<p>Four</p>'.replace('a\n\nb', 'a\nb'),
    );
    expect(
      convert(
        '[caption id="attachment_7" align="alignleft" width="150"]<a href="/x/"><img src="/a.jpg" alt="A" width="150" /></a> Words <b>bold</b>[/caption]',
      ),
    ).toBe(
      '<figure class="block-image is-small wrap-left"><a href="/x/"><img src="/a.jpg" alt="A" loading="lazy"></a><figcaption>Words <b>bold</b></figcaption></figure>',
    );
    expect(convert('Before\n\n[gallery ids="3,4" columns="2"]\n\nAfter [contact-form-7 id="1"]', context)).toBe(
      '<p>Before</p>\n<div class="block-gallery cols-2"><figure><img src="/3.jpg" alt loading="lazy"><figcaption>c3</figcaption></figure><figure><img src="/4.jpg" alt loading="lazy"><figcaption>c4</figcaption></figure></div>\n<p>After [contact-form-7 id="1"]</p>',
    );
    expect(missing.mock.calls).toEqual([['[contact-form-7]']]);
  });
  it('cannot smuggle scripts through what is rebuilt', () => {
    const html = cleanHtml(
      convert(
        '<!-- wp:html --><img src="x" alt="&quot; onerror=&quot;x()"><a class="wp-block-button__link" href="javascript:x()">a</a><script>x()</script>[video mp4="javascript:x()"][gallery ids="1"]',
        { pictures: () => [{ url: '" onerror="x()', alt: '"><script>x()</script>', caption: '' }], missing: () => undefined },
      ),
    );
    const tags = html.replace(/"[^"]*"/g, '""');
    expect(tags).not.toMatch(/onerror|<script/i);
    expect(html).not.toMatch(/(src|href)="javascript:/i);
  });
});

describe('a move', () => {
  it('reads addresses, variables and settings of search plugins', () => {
    const roots = ['old.example/blog'];
    expect(oldPath('https://www.old.example/blog/a/?x=1', roots)).toBe('/a/?x=1');
    expect(oldPath('http://old.example/blog', roots)).toBe('/');
    expect(oldPath('https://old.example/blogger/', roots)).toBeNull();
    expect(variables('%%title%% %%page%% %%sep%% %%sitename%% %%cf_x%%')).toBe('%title% %page% %sep% %site%');
    expect(variables('%title% %sep% %sitename%')).toBe('%title% %sep% %site%');
    const values: Record<string, string> = {
      rank_math_focus_keyword: 'róże, cięcie róż',
      rank_math_robots: 'a:1:{i:0;s:7:"noindex";}',
      rank_math_primary_category: '5',
    };
    expect(
      seoFields(
        (key) => values[key] ?? '',
        (id) => (id === '5' ? 9 : undefined),
      ),
    ).toEqual({ seo_focus: 'róże', seo_related: 'cięcie róż', seo_noindex: true, seo_primary: 9 });
  });
  it('brings the tree of categories, authors, menus, search settings and old addresses', async () => {
    await setOption('permalink', '/%slug%/');
    const head =
      '<wp:author><wp:author_login>ola</wp:author_login><wp:author_email>ola@old.example</wp:author_email><wp:author_display_name>Ola K</wp:author_display_name></wp:author><wp:author><wp:author_login>boss</wp:author_login><wp:author_email>admin@example.com</wp:author_email><wp:author_display_name>B</wp:author_display_name></wp:author>' +
      '<wp:category><wp:term_id>5</wp:term_id><wp:category_nicename>roses</wp:category_nicename><wp:category_parent>garden</wp:category_parent><wp:cat_name>Roses &amp;amp; co</wp:cat_name></wp:category><wp:category><wp:term_id>4</wp:term_id><wp:category_nicename>garden</wp:category_nicename><wp:category_parent></wp:category_parent><wp:cat_name>Garden</wp:cat_name></wp:category>';
    const menu = (id: number, order: number, values: Record<string, string>): string =>
      item(
        id,
        'nav_menu_item',
        { title: values.label ?? '', 'wp:menu_order': String(order) },
        `<category domain="nav_menu" nicename="main">Old main</category>${meta({ _menu_item_menu_item_parent: '0', ...values })}`,
      );
    const xml = file(
      [
        item(1, 'page', { link: 'https://old.example/about/' }),
        item(2, 'page', { link: 'https://old.example/about/team/', 'wp:post_parent': '1' }),
        item(
          3,
          'post',
          {
            link: 'https://old.example/2020/02/t3/',
            'content:encoded':
              'See <a href="https://www.old.example/about/team/">team</a> and <a href="http://old.example/2020/02/t4/#x">other</a> and <a href="https://else.example/about/">else</a>',
          },
          `<category domain="category" nicename="roses">Roses</category>${meta({ _yoast_wpseo_focuskw: 'róże', _yoast_wpseo_primary_category: '5', note: 'n' })}`,
        ),
        item(4, 'post', { link: 'https://old.example/2020/02/t4/', 'dc:creator': 'boss' }),
        item(5, 'portfolio'),
        item(6, 'post', { 'wp:status': 'trash' }),
        menu(20, 2, { label: 'Team', _menu_item_type: 'post_type', _menu_item_object_id: '2', _menu_item_menu_item_parent: '21' }),
        menu(21, 1, { _menu_item_type: 'taxonomy', _menu_item_object_id: '5' }),
        menu(22, 3, {
          label: 'Start',
          _menu_item_type: 'custom',
          _menu_item_url: 'https://old.example/2020/02/t4/',
          _menu_item_target: '_blank',
        }),
        menu(23, 4, { label: 'Gone', _menu_item_type: 'post_type', _menu_item_object_id: '99' }),
      ].join(''),
      head,
    );
    const report = await run(xml, { authors: true });
    expect(report).toMatchObject({ posts: 2, pages: 2, terms: 2, authors: 1, menus: 1, skipped: 2, problems: [] });
    expect(report.review.join()).toContain('portfolio');
    const [roses, garden] = [
      await get("SELECT * FROM {terms} WHERE slug = 'roses'"),
      await get("SELECT * FROM {terms} WHERE slug = 'garden'"),
    ];
    expect(roses).toMatchObject({ parent_id: garden!.id, name: 'Roses & co' });
    const id = async (slug: string): Promise<number> => (await get('SELECT id FROM {posts} WHERE slug = ?', slug))!.id;
    const post = (await findPost(await id('t3')))!;
    const team = await permalink((await findPost(await id('t2')))!);
    expect(team).toBe('/t1/t2/');
    expect(post.content).toBe(
      `<p>See <a href="${team}">team</a> and <a href="/t4/#x">other</a> and <a href="https://else.example/about/">else</a></p>`,
    );
    expect(await field('seo_focus', post)).toBe('róże');
    expect(await field('seo_primary', post)).toBe(roses!.id);
    expect(await field('note', post)).toBe('n');
    expect(await get('SELECT * FROM {users} WHERE id = ?', post.author_id!)).toMatchObject({ login: 'ola', role: 'author', name: 'Ola K' });
    expect((await findPost(await id('t4')))!.author_id).toBe(admin.id);
    for (const [from, to] of [
      ['/2020/02/t3/', '/t3/'],
      ['/about/team/', team],
      ['/about/', '/t1/'],
      ['/category/garden/roses/', '/kategoria/roses/'],
    ])
      expect((await findRedirect(from))?.location, from).toBe(to);
    expect((await menus()).find((entry) => entry.name === 'Old main')!.items).toMatchObject([
      { kind: 'term', ref: roses!.id, depth: 0 },
      { kind: 'post', label: 'Team', depth: 1 },
      { kind: 'url', label: 'Start', url: '/t4/', blank: true, depth: 0 },
    ]);
    const counts = async () =>
      JSON.stringify(
        await Promise.all(
          ['posts', 'terms', 'menus', 'users', 'redirects', 'revisions'].map(
            async (name) => (await all(`SELECT id FROM {${name}}`)).length,
          ),
        ),
      );
    const before = await counts();
    expect(await run(xml, { authors: true })).toMatchObject({ posts: 0, pages: 0, terms: 0, authors: 0, menus: 0, redirects: 0 });
    expect(await counts()).toBe(before);
  });
  it('waits with the texts until every file is there', async () => {
    const xml = file(item(1, 'attachment', { 'wp:attachment_url': 'https://old.example/a.jpg' }) + item(2, 'post'));
    expect(await run(xml, { files: true, budget: -1 })).toMatchObject({ waiting: 1, posts: 0 });
    expect(await all('SELECT id FROM {posts}')).toEqual([]);
  });
  it('leaves pages and rules that are already here alone', async () => {
    await setOption('permalink', '/%slug%/');
    await savePost({ type: 'page', status: 'publish', title: 'About', author_id: admin.id });
    await saveRedirect({ source: '/mine', target: '/about/' });
    const report = await run(
      file(
        item(1, 'page', { link: 'https://old.example/about/', 'wp:post_name': 'company' }) +
          item(2, 'post', { link: 'https://old.example/mine/' }) +
          item(3, 'post', { link: 'https://old.example/x/t3/' }),
      ),
    );
    expect(report.redirects).toBe(1);
    expect(report.review.join()).toContain('/about/, /mine/');
    expect(await findRedirect('/about/')).toBeNull();
    expect((await findRedirect('/mine/'))?.location).toBe('/about/');
  });
  it('finishes what an interrupted run has left', async () => {
    await setOption('permalink', '/%slug%/');
    const xml = file(
      item(1, 'page') +
        item(2, 'post', {
          link: 'https://old.example/a/t2/',
          'wp:post_parent': '0',
          'content:encoded': '<a href="https://old.example/b/t3/">x</a> <a href="https://old.example/?page_id=1">y</a>',
        }) +
        item(3, 'post', { link: 'https://old.example/b/t3/' }),
    );
    await run(xml);
    const [second] = await all("SELECT id FROM {posts} WHERE slug = 't2'");
    // As if the process had stopped right after the entries were saved.
    await query('DELETE FROM {redirects}');
    for (const row of await all('SELECT id FROM {posts}')) await setMeta(row.id, 'import_pending', true);
    await savePost({ content: '<p><a href="/b/t3/">x</a> <a href="/?page_id=1">y</a></p>' }, second.id, admin.id);
    expect(await run(xml)).toMatchObject({ posts: 0, pages: 0, redirects: 3 });
    expect((await findPost(second.id))!.content).toBe('<p><a href="/t3/">x</a> <a href="/t1/">y</a></p>');
    expect(await all("SELECT post_id FROM {post_meta} WHERE name = 'import_pending'")).toEqual([]);
    expect(await byOldNumber('3')).toBe('/t3/');
    expect(await byOldNumber('77')).toBeNull();
  });
  it('puts files that came later into entries brought earlier', async () => {
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } })
      .png()
      .toBuffer();
    const xml = file(
      item(1, 'attachment', { 'wp:attachment_url': 'https://old.example/up/a.png' }, meta({ _wp_attachment_image_alt: 'A' })) +
        item(
          2,
          'post',
          { 'content:encoded': '<p><img src="https://old.example/up/a-300x200.png" alt=""></p>' },
          meta({ _thumbnail_id: '1' }),
        ),
    );
    await run(xml);
    // A file is known by the address it came from, so one put here by hand stands in for a download.
    await storeFile('a.png', png, admin.id, { alt: 'A', source_url: 'https://old.example/up/a.png' });
    await query("UPDATE {media} SET source_url = 'https://old.example/up/a.png'");
    const downloads = await run(xml, { files: true });
    expect(downloads.problems).toEqual([]);
    const post = (await get("SELECT * FROM {posts} WHERE slug = 't2'"))!;
    expect(post.content).toContain('src="/uploads/');
    expect(post.featured_id).toBeTruthy();
  });
  it('completes a menu nobody has touched, and only such a menu', async () => {
    const link = (id: number, target: string): string =>
      item(
        id,
        'nav_menu_item',
        { title: `L${id}`, 'wp:menu_order': String(id) },
        `<category domain="nav_menu" nicename="m">Top</category>${meta({ _menu_item_type: 'post_type', _menu_item_object_id: target, _menu_item_menu_item_parent: '0' })}`,
      );
    const parts = item(1, 'page') + link(20, '1') + link(21, '2');
    expect((await run(file(parts))).review.join()).toContain('L21');
    expect(await run(file(parts + item(2, 'page')))).toMatchObject({ menus: 1 });
    const [menu] = (await menus()).filter((entry) => entry.name === 'Top');
    expect(menu.items.map((entry) => entry.label)).toEqual(['L20', 'L21']);
    await saveMenu('Top', [{ ...menu.items[0], label: 'Own' }], menu.id);
    expect(await run(file(parts + item(2, 'page')))).toMatchObject({ menus: 0 });
  });
  it('moves canonical addresses and keeps foreign ones', async () => {
    await setOption('permalink', '/%slug%/');
    await run(
      file(
        [
          ['1', 'https://old.example/z/t1/'],
          ['2', 'https://old.example/z/t1/'],
          ['3', 'https://else.example/a/'],
        ]
          .map(([id, canonical]) =>
            item(Number(id), 'post', { link: `https://old.example/z/t${id}/` }, meta({ _yoast_wpseo_canonical: canonical })),
          )
          .join(''),
      ),
    );
    const read = async (slug: string) => field('seo_canonical', (await get('SELECT * FROM {posts} WHERE slug = ?', slug)) as Post, '');
    expect([await read('t1'), await read('t2'), await read('t3')]).toEqual(['', '/t1/', 'https://else.example/a/']);
  });
});

describe('elements that used to be lost', () => {
  it('become blocks', () => {
    const block = (name: string, data: object): string =>
      `<div class="block-dynamic" data-block="${name}" data-attrs="${JSON.stringify(data).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div>`;
    const missing = vi.fn();
    const context: Context = { pictures: () => [], missing, form: (id, title) => (id === '7' || title === 'Ask' ? 'ask' : undefined) };
    const cases: [string, string][] = [
      [
        '<!-- wp:audio --><figure class="wp-block-audio"><audio controls src="/a.mp3"></audio><figcaption>One &amp; two</figcaption></figure>',
        block('audio', { src: '/a.mp3', caption: 'One & two' }),
      ],
      ['[audio mp3="/b.mp3"][/audio]', block('audio', { src: '/b.mp3' })],
      [
        '<!-- wp:social-links --><ul class="wp-block-social-links"><!-- wp:social-link {"url":"https://x.com/a","service":"x"} /--><!-- wp:social-link {"service":"mail"} /--></ul><!-- /wp:social-links -->',
        block('social', { links: 'https://x.com/a' }),
      ],
      [
        '<!-- wp:page-list /--><!-- wp:latest-comments {"commentsToShow":3} /-->',
        block('pages', { scope: 'all' }) + block('comments', { count: 3 }),
      ],
      ['Text\n\n[contact-form-7 id="7" title="x"]', `<p>Text</p>${block('form', { form: 'ask' })}`],
      [
        '<!-- wp:contact-form-7/contact-form-selector {"id":9} --><div class="wp-block-contact-form-7-contact-form-selector">[contact-form-7 id="9" title="Ask"]</div>',
        block('form', { form: 'ask' }),
      ],
      ['<!-- wp:wpforms/form-selector {"formId":"7"} /-->', block('form', { form: 'ask' })],
      [
        'Before <img src="/1.jpg" alt=""> middle <a href="/x/"><img src="/2.jpg" alt=""><img src="/3.jpg" alt=""></a> after',
        '<p>Before</p>' +
          ['1', '2', '3']
            .map((n) => {
              const picture = `<img src="/${n}.jpg" alt="" loading="lazy">`;
              return `${n === '2' ? '<p>middle</p>' : ''}<figure class="block-image">${n === '1' ? picture : `<a href="/x/">${picture}</a>`}<figcaption></figcaption></figure>`;
            })
            .join('') +
          '<p>after</p>',
      ],
      [
        '<img class="alignright" src="/c.jpg" alt="C" width="300">Words <img class="wp-smiley" src="/s.png" alt=":)">',
        '<figure class="block-image is-medium wrap-right"><img src="/c.jpg" alt="C" loading="lazy"><figcaption></figcaption></figure><p>Words <img src="/s.png" alt=":)" loading="lazy"></p>',
      ],
    ];
    for (const [source, result] of cases) expect(convert(source, context).replace(/\n/g, '')).toBe(result);
    expect(missing).not.toHaveBeenCalled();
  });
  it('reads forms of Contact Form 7 and WPForms', () => {
    const form = readContactForm(
      'Ask',
      '<label> Your name (required)\n [text* your-name autocomplete:name] </label>\n\n<label>E-mail: [email* your-email]</label>\n<p>Topic<br />\n[select topic include_blank "Sales|a@b.pl" "Help"]</p>\n[radio size default:1 "S" "M"]\n[checkbox* extras "A" "B"]\n[textarea your-message placeholder "Tell us"]\n[acceptance terms] I agree to <a href="/p/">rules</a>. [/acceptance]\nYour CV [file cv limit:2mb]\n[quiz q "1+1|2"]\n[submit "Send it"]',
      'a:2:{s:9:"recipient";s:13:"box@old.pl.eu";s:4:"body";s:1:"x";}',
    );
    expect(form).toEqual({
      title: 'Ask',
      recipient: 'box@old.pl.eu',
      button: 'Send it',
      lost: [],
      inputs: [
        { label: 'Your name', type: 'text', required: true, options: '' },
        { label: 'E-mail', type: 'email', required: true, options: '' },
        { label: 'Topic', type: 'select', required: false, options: 'Sales\nHelp' },
        { label: 'Size', type: 'select', required: false, options: 'S\nM' },
        { label: 'Extras', type: 'checkboxes', required: true, options: 'A\nB' },
        { label: 'Tell us', type: 'textarea', required: false, options: '' },
        { label: 'I agree to rules.', type: 'checkbox', required: true, options: '' },
        { label: 'Your CV', type: 'file', required: false, options: '' },
      ],
    });
    expect(readContactForm('A', '[text x]', 's:9:"recipient";s:19:"[_site_admin_email]";').recipient).toBe('');
    expect(
      readWpForms(
        JSON.stringify([
          {
            id: 5,
            fields: {
              0: { type: 'name', label: 'Name', required: '1' },
              1: { type: 'radio', label: 'Pick', choices: { 1: { label: 'a' }, 2: { label: 'b' } } },
              2: { type: 'file-upload', label: 'CV' },
            },
            settings: { form_title: 'Quote', submit_text: 'Go', notifications: { 1: { email: '{admin_email}' } } },
          },
        ]),
      ),
    ).toEqual([
      {
        id: '5',
        form: {
          title: 'Quote',
          recipient: '',
          button: 'Go',
          lost: [],
          inputs: [
            { label: 'Name', type: 'text', required: true, options: '' },
            { label: 'Pick', type: 'select', required: false, options: 'a\nb' },
            { label: 'CV', type: 'file', required: false, options: '' },
          ],
        },
      },
    ]);
    for (const bad of ['no', '{}', '[1]']) expect(() => readWpForms(bad)).toThrow();
  });
  it('come with the entries that use them, once', async () => {
    const xml = file(
      item(
        7,
        'wpcf7_contact_form',
        { title: 'Kontakt' },
        meta({ _form: '<label>Name [text* n]</label>[submit "Go"]', _mail: '', _hash: 'abcdef1234567' }),
      ) +
        item(8, 'page', { 'content:encoded': '[contact-form-7 id="abcdef1" title="Kontakt"]' }) +
        item(9, 'page', { 'content:encoded': '[contact-form-7 id="7"]' }),
    );
    expect(await run(xml)).toMatchObject({ forms: 1, pages: 2, problems: [] });
    // The form every site starts with is called the same, and stays.
    expect((pluginSettings('forms').forms as { slug: string }[]).map((form) => form.slug)).toEqual(['kontakt', 'kontakt-2']);
    for (const row of await all("SELECT content FROM {posts} WHERE type = 'page'")) expect(row.content).toContain('&quot;kontakt-2&quot;');
    expect(await run(xml)).toMatchObject({ forms: 0 });
    expect(pluginSettings('forms').forms).toHaveLength(2);
  });
});

it('takes WPForms from their own file, also after the pages', async () => {
  const xml = file(
    item(1, 'page', { 'content:encoded': 'a\n\n[wpforms id="5"]' }) +
      item(2, 'page', { 'content:encoded': '<!-- wp:wpforms/form-selector {"formId":"5"} /-->' }),
  );
  expect((await run(xml)).review.join()).toContain('[wpforms]');
  const title = 'x'.repeat(200);
  const wpforms = JSON.stringify(
    [5, 6].map((id) => ({ id, fields: { 1: { type: 'text', label: 'Name' } }, settings: { form_title: title } })),
  );
  expect(await run(xml, { forms: [wpforms] })).toMatchObject({ forms: 2, pages: 0, problems: [] });
  const slugs = (pluginSettings('forms').forms as { slug: string }[]).slice(1).map((form) => form.slug);
  expect(new Set(slugs.map(slugify)).size).toBe(2);
  for (const row of await all("SELECT content FROM {posts} WHERE type = 'page'"))
    expect(row.content).toContain(`data-block="form" data-attrs="{&quot;form&quot;:&quot;${slugs[0]}&quot;}"`);
  expect(await run(xml, { forms: [wpforms] })).toMatchObject({ forms: 0 });
  expect(pluginSettings('forms').forms).toHaveLength(3);
});

describe('new blocks', () => {
  it('show profiles, sound, pages and what happened lately', async () => {
    const social = await renderBlock(
      'social',
      { links: 'https://www.linkedin.com/company/a\nhttps://m.facebook.com/b Our page\njavascript:x()\n\nhttps://own.example/"><b>' },
      null,
    );
    expect(social).toContain('>LinkedIn</a>');
    expect(social).toContain('>Our page</a>');
    expect(social).not.toMatch(/javascript|<b>/);
    expect(await renderBlock('audio', { src: 'javascript:x()' }, null)).toBe('');
    expect(await renderBlock('audio', { src: '/a.mp3', caption: '<i>' }, null)).toBe(
      '<figure class="block-audio"><audio src="/a.mp3" controls preload="metadata"></audio><figcaption>&lt;i&gt;</figcaption></figure>',
    );
    const above = await savePost({ type: 'page', status: 'publish', title: 'Above', author_id: admin.id });
    await savePost({ type: 'page', status: 'publish', title: 'Below', parent_id: above.id, author_id: admin.id });
    await savePost({ type: 'page', status: 'draft', title: 'Hidden', author_id: admin.id });
    const pages = await renderBlock('pages', {}, above);
    expect(pages.replace(/<a [^>]*>/g, '<a>')).toBe(
      '<div class="block-list"><ul><li><a>Above</a><ul><li><a>Below</a></li></ul></li></ul></div>',
    );
    expect(await renderBlock('pages', { scope: 'children' }, above)).not.toContain('Above');
    await savePost({ type: 'post', status: 'publish', title: 'P', published_at: '2020-02-03T00:00:00.000Z', author_id: admin.id });
    expect(await renderBlock('archives', {}, null)).toContain('2020');
    expect(await renderBlock('comments', {}, null)).toBe('');
    const [a, b, c] = await Promise.all(['Aa', 'Bb', 'Cc'].map((label) => saveTerm({ taxonomy: 'category', name: label })));
    for (const list of [[a, c], [c], [b, c, a]])
      await savePost({ type: 'post', status: 'publish', title: 'T', author_id: admin.id, terms: { category: list } });
    expect((await renderBlock('terms', { taxonomy: 'category', limit: 2 }, null)).match(/>\w+<\/a>/g)).toEqual(['>Aa</a>', '>Cc</a>']);
    expect((await renderBlock('terms', { taxonomy: 'category' }, null)).match(/>\w+<\/a>/g)).toHaveLength(3);
  });
  it('keep a picture together with the text that flows around it', () => {
    const figure = '<figure class="block-image wrap-left"><img src="/a.jpg" alt="" /><figcaption></figcaption></figure>';
    const long = `<p>${'a'.repeat(800)}</p>`;
    expect(flowAround(`${figure}<p>a</p>\n<p>b</p><h2>c</h2>`)).toBe(`<div class="block-flow">${figure}<p>a</p>\n<p>b</p></div><h2>c</h2>`);
    expect(flowAround(`${figure}${long}<p>next</p>`)).toBe(`<div class="block-flow">${figure}${long}</div><p>next</p>`);
    expect(flowAround('<figure class="block-image"><img /></figure><p>a</p>')).not.toContain('block-flow');
  });
});

it('plays films only from the services themselves', () => {
  expect(embedSource('https://youtu.be/abcdefghijk?t=3')).toBe('https://www.youtube-nocookie.com/embed/abcdefghijk');
  expect(embedSource('https://www.youtube.com/watch?a=1&amp;v=abcdefghijk')).toBe('https://www.youtube-nocookie.com/embed/abcdefghijk');
  expect(embedSource('player.vimeo.com/video/123')).toBe('https://player.vimeo.com/video/123');
  for (const bad of ['https://else.example/?u=https://vimeo.com/123', 'https://youtube.com.evil.example/watch?v=abcdefghijk', 'text'])
    expect(embedSource(bad)).toBe('');
});

describe('forms of other plugins', () => {
  const gravity = JSON.stringify({
    0: {
      id: 5,
      title: 'Quote',
      button: { text: 'Ask' },
      notifications: { a: { toType: 'email', to: 'sales@old.example' } },
      fields: [
        {
          id: 1,
          type: 'select',
          label: 'Kind',
          isRequired: true,
          choices: [
            { text: 'Windows', value: 'Windows' },
            { text: 'Doors', value: 'Doors' },
          ],
        },
        {
          id: 2,
          type: 'number',
          label: 'How many',
          conditionalLogic: { actionType: 'show', logicType: 'all', rules: [{ fieldId: 1, operator: 'is', value: 'Windows' }] },
        },
        {
          id: 3,
          type: 'text',
          label: 'Other',
          conditionalLogic: { actionType: 'hide', logicType: 'all', rules: [{ fieldId: '1', operator: 'is', value: 'Doors' }] },
        },
        { id: 4, type: 'consent', label: 'Consent', checkboxLabel: 'I agree', isRequired: true },
        { id: 5, type: 'list', label: 'Items' },
        { id: 6, type: 'html', label: 'x' },
      ],
    },
    version: '2.9.1',
  });
  const fluent = JSON.stringify([
    {
      id: 5,
      title: 'Talk',
      form_fields: {
        fields: [
          {
            element: 'input_name',
            fields: {
              first_name: {
                element: 'input_text',
                settings: { label: 'First name', visible: true, validation_rules: { required: { value: true } } },
              },
              middle_name: { element: 'input_text', settings: { label: 'Middle', visible: false } },
            },
          },
          {
            element: 'container',
            columns: [
              { fields: [{ element: 'input_email', settings: { label: 'Email', validation_rules: { required: { value: true } } } }] },
              {
                fields: [
                  { element: 'input_checkbox', settings: { label: 'Days', advanced_options: [{ label: 'Mon' }, { label: 'Tue' }] } },
                ],
              },
            ],
          },
        ],
        submitButton: { settings: { button_ui: { text: 'Send' } } },
      },
      metas: [{ meta_key: 'notifications', value: '{"sendTo":{"type":"email","email":"{wp.admin_email}"}}' }],
    },
  ]);
  const elementor = JSON.stringify([
    {
      elType: 'section',
      elements: [
        {
          elType: 'widget',
          id: 'ab12',
          widgetType: 'form',
          settings: {
            form_name: 'Book',
            email_to: 'a@b.pl',
            button_text: 'Go',
            form_fields: [
              { custom_id: 'name', field_label: 'Name', required: 'true' },
              { field_type: 'radio', field_label: 'Size', field_options: 'Small|s\nBig|b' },
              { field_type: 'acceptance', field_label: 'Terms', acceptance_text: 'I accept' },
              { field_type: 'hidden', field_label: 'h' },
            ],
          },
          elements: [],
        },
      ],
    },
  ]);
  it('are read with their rules and what has no counterpart is named', () => {
    const [{ maker, id, form }] = readForms(gravity);
    expect([maker, id, form.recipient, form.button]).toEqual(['gravity', '5', 'sales@old.example', 'Ask']);
    expect(form.inputs).toEqual([
      { label: 'Kind', type: 'select', required: true, options: 'Windows\nDoors' },
      { label: 'How many', type: 'number', required: false, options: '', show_if: 'Kind', show_value: 'Windows' },
      { label: 'Other', type: 'text', required: false, options: '' },
      { label: 'Consent', type: 'consent', required: true, options: '', consent: 'I agree' },
    ]);
    expect(form.lost).toEqual(['Other [conditional logic]', 'Items [list]']);
    expect(readForms(fluent)[0]).toMatchObject({
      maker: 'fluent',
      form: {
        title: 'Talk',
        recipient: '',
        button: 'Send',
        lost: [],
        inputs: [
          { label: 'First name', required: true },
          { label: 'Email', type: 'email' },
          { label: 'Days', type: 'checkboxes', options: 'Mon\nTue' },
        ],
      },
    });
    expect(readElementorForms(elementor)).toEqual([
      {
        id: 'ab12',
        form: {
          title: 'Book',
          recipient: 'a@b.pl',
          button: 'Go',
          lost: [],
          inputs: [
            { label: 'Name', type: 'text', required: true, options: '' },
            { label: 'Size', type: 'select', required: false, options: 'Small\nBig' },
            { label: 'I accept', type: 'checkbox', required: false, options: '' },
          ],
        },
      },
    ]);
    expect(readElementorForms('broken')).toEqual([]);
    for (const bad of ['no', '{}', '[1]', '{"version":"2"}', '[{"a":1}]']) expect(() => readForms(bad)).toThrow();
  });
  it('take the places of their short codes, although two plugins count from one', async () => {
    const xml = file(
      item(1, 'page', { 'content:encoded': 'a\n\n[gravityform id="5" title="false"]\n\nb\n\n[fluentform id="5"]' }) +
        item(2, 'page', { 'content:encoded': '<!-- wp:gravityforms/form {"formId":"5"} /-->' }) +
        item(3, 'page', { 'content:encoded': 'Built' }, meta({ _elementor_data: elementor })),
    );
    expect(await run(xml, { forms: [gravity, fluent] })).toMatchObject({ forms: 3, pages: 3, problems: [] });
    const pages = (await all("SELECT content FROM {posts} WHERE type = 'page' ORDER BY id")).map((row) =>
      [...String(row.content).matchAll(/&quot;form&quot;:&quot;([^&]*)&quot;/g)].map((match) => match[1]),
    );
    expect(pages).toEqual([['quote', 'talk'], ['quote'], ['book']]);
  });
});
