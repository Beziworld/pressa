import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convert, type Context } from '../plugins/import-wordpress/convert.ts';
import { importFile, oldPath, seoFields, variables } from '../plugins/import-wordpress/import.ts';
import { all, get } from '../src/core/db.ts';
import { menus } from '../src/core/menus.ts';
import { setOption } from '../src/core/options.ts';
import { field, findPost, permalink } from '../src/core/posts.ts';
import { findRedirect } from '../src/core/redirects.ts';
import type { User } from '../src/core/users.ts';
import { cleanHtml } from '../src/core/util.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
beforeEach(async () => { await freshSite(); admin = await account('admin', 'administrator'); });

const meta = (values: Record<string, string>): string => Object.entries(values).map(([key, value]) => `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value><![CDATA[${value}]]></wp:meta_value></wp:postmeta>`).join('');
const item = (id: number, type: string, values: Record<string, string> = {}, extra = ''): string => {
  const data: Record<string, string> = { title: `T${id}`, link: `https://www.old.example/${id}/`, guid: `https://old.example/?p=${id}`, 'dc:creator': 'ola', 'content:encoded': '', 'wp:post_id': String(id), 'wp:post_type': type, 'wp:status': 'publish', 'wp:post_name': `t${id}`, 'wp:post_date_gmt': '2020-02-03 04:05:06', 'wp:post_parent': '0', ...values };
  return `<item>${Object.entries(data).map(([key, value]) => `<${key}><![CDATA[${value}]]></${key}>`).join('')}${extra}</item>`;
};
const file = (items: string, head = ''): string => `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d"><channel><link>https://old.example</link><wp:base_blog_url>https://old.example</wp:base_blog_url>${head}${items}</channel></rss>`;
const run = (xml: string, options = {}) => importFile(xml, admin.id, { files: false, authors: false, ...options });

describe('texts from WordPress', () => {
  it('become blocks that can be edited', () => {
    const cases: [string, string][] = [
      ['<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><p>a</p></div><!-- /wp:column --><div class="wp-block-column"></div></div><!-- /wp:columns -->', '<div class="block-columns"><div class="block-column"><p>a</p></div><div class="block-column"><p></p></div></div>'],
      ['<!-- wp:buttons --><div class="wp-block-buttons"><div class="wp-block-button is-style-outline"><a class="wp-block-button__link" href="/x/">Go &amp; see</a></div></div>', '<div class="block-buttons"><a class="block-button is-outline" href="/x/">Go &amp; see</a></div>'],
      ['<!-- wp:group --><div class="wp-block-group"><div class="wp-block-group__inner-container"><p>a</p></div></div>', '<p>a</p>'],
      ['<!-- wp:embed --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">\nhttps://www.youtube.com/watch?v=abcdefghijk\n</div></figure>', '<figure class="embed"><iframe src="https://www.youtube-nocookie.com/embed/abcdefghijk" title="Film" loading="lazy" allowfullscreen=""></iframe></figure>'],
      ['<!-- wp:cover --><div class="wp-block-cover"><div role="img" class="wp-block-cover__image-background has-parallax" style="background-position:50% 50%;background-image:url(/b.jpg)"></div><div class="wp-block-cover__inner-container"><p>a</p></div></div>', '<section class="block-cover bg-dark dim-50"><img src="/b.jpg" alt="" loading="lazy"><div class="block-cover-inner"><p>a</p></div></section>'],
      ['<!-- wp:latest-posts {"postsToShow":5} /-->', '<div class="block-dynamic" data-block="posts" data-attrs="{&quot;count&quot;:5}"></div>'],
      ['<!-- wp:quote --><blockquote class="wp-block-quote"><p>a</p><cite>b</cite></blockquote>', '<blockquote><p>a</p><p class="ink-muted">b</p></blockquote>'],
      ['<!-- wp:table --><figure class="wp-block-table"><table class="x"><tbody><tr><td>a</td></tr></tbody></table></figure>', '<table><tbody><tr><td>a</td></tr></tbody></table>'],
    ];
    for (const [source, result] of cases) expect(convert(source).replace(/\n/g, '')).toBe(result);
  });
  it('keep paragraphs, captions, code and galleries of the classic editor', () => {
    const missing = vi.fn();
    const context: Context = { pictures: (ids) => ids.map((id) => ({ url: `/${id}.jpg`, alt: '', caption: `c${id}` })), missing };
    expect(convert('One\ntwo\n\n<h2>Head</h2>\nThree\n<pre>a\n\nb</pre>\nFour')).toBe('<p>One<br>two</p>\n<h2>Head</h2>\n<p>Three</p>\n<pre>a\n\nb</pre>\n<p>Four</p>'.replace('a\n\nb', 'a\nb'));
    expect(convert('[caption id="attachment_7" align="alignleft" width="150"]<a href="/x/"><img src="/a.jpg" alt="A" width="150" /></a> Words <b>bold</b>[/caption]')).toBe('<figure class="block-image is-small"><a href="/x/"><img src="/a.jpg" alt="A" loading="lazy"></a><figcaption>Words <b>bold</b></figcaption></figure>');
    expect(convert('Before\n\n[gallery ids="3,4" columns="2"]\n\nAfter [contact-form-7 id="1"]', context)).toBe('<p>Before</p>\n<div class="block-gallery cols-2"><img src="/3.jpg" alt="c3" loading="lazy"><img src="/4.jpg" alt="c4" loading="lazy"></div>\n<p>After [contact-form-7 id="1"]</p>');
    expect(missing.mock.calls).toEqual([['[contact-form-7]']]);
  });
  it('cannot smuggle scripts through what is rebuilt', () => {
    const html = cleanHtml(convert('<!-- wp:html --><img src="x" alt="&quot; onerror=&quot;x()"><a class="wp-block-button__link" href="javascript:x()">a</a><script>x()</script>[video mp4="javascript:x()"][gallery ids="1"]', { pictures: () => [{ url: '" onerror="x()', alt: '"><script>x()</script>', caption: '' }], missing: () => undefined }));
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
    const values: Record<string, string> = { rank_math_focus_keyword: 'róże, cięcie róż', rank_math_robots: 'a:1:{i:0;s:7:"noindex";}', rank_math_primary_category: '5' };
    expect(seoFields((key) => values[key] ?? '', (id) => (id === '5' ? 9 : undefined))).toEqual({ seo_focus: 'róże', seo_related: 'cięcie róż', seo_noindex: true, seo_primary: 9 });
  });
  it('brings the tree of categories, authors, menus, search settings and old addresses', async () => {
    await setOption('permalink', '/%slug%/');
    const head = '<wp:author><wp:author_login>ola</wp:author_login><wp:author_email>ola@old.example</wp:author_email><wp:author_display_name>Ola K</wp:author_display_name></wp:author><wp:author><wp:author_login>boss</wp:author_login><wp:author_email>admin@example.com</wp:author_email><wp:author_display_name>B</wp:author_display_name></wp:author>'
      + '<wp:category><wp:term_id>5</wp:term_id><wp:category_nicename>roses</wp:category_nicename><wp:category_parent>garden</wp:category_parent><wp:cat_name>Roses &amp;amp; co</wp:cat_name></wp:category><wp:category><wp:term_id>4</wp:term_id><wp:category_nicename>garden</wp:category_nicename><wp:category_parent></wp:category_parent><wp:cat_name>Garden</wp:cat_name></wp:category>';
    const menu = (id: number, order: number, values: Record<string, string>): string => item(id, 'nav_menu_item', { title: values.label ?? '', 'wp:menu_order': String(order) }, `<category domain="nav_menu" nicename="main">Old main</category>${meta({ _menu_item_menu_item_parent: '0', ...values })}`);
    const xml = file([
      item(1, 'page', { link: 'https://old.example/about/' }),
      item(2, 'page', { link: 'https://old.example/about/team/', 'wp:post_parent': '1' }),
      item(3, 'post', { link: 'https://old.example/2020/02/t3/', 'content:encoded': 'See <a href="https://www.old.example/about/team/">team</a> and <a href="http://old.example/2020/02/t4/#x">other</a> and <a href="https://else.example/about/">else</a>' }, `<category domain="category" nicename="roses">Roses</category>${meta({ _yoast_wpseo_focuskw: 'róże', _yoast_wpseo_primary_category: '5', note: 'n' })}`),
      item(4, 'post', { link: 'https://old.example/2020/02/t4/', 'dc:creator': 'boss' }),
      item(5, 'portfolio'), item(6, 'post', { 'wp:status': 'trash' }),
      menu(20, 2, { label: 'Team', _menu_item_type: 'post_type', _menu_item_object_id: '2', _menu_item_menu_item_parent: '21' }),
      menu(21, 1, { _menu_item_type: 'taxonomy', _menu_item_object_id: '5' }),
      menu(22, 3, { label: 'Start', _menu_item_type: 'custom', _menu_item_url: 'https://old.example/2020/02/t4/', _menu_item_target: '_blank' }),
      menu(23, 4, { label: 'Gone', _menu_item_type: 'post_type', _menu_item_object_id: '99' }),
    ].join(''), head);
    const report = await run(xml, { authors: true });
    expect(report).toMatchObject({ posts: 2, pages: 2, terms: 2, authors: 1, menus: 1, skipped: 2, problems: [] });
    expect(report.review.join()).toContain('portfolio');
    const [roses, garden] = [await get("SELECT * FROM {terms} WHERE slug = 'roses'"), await get("SELECT * FROM {terms} WHERE slug = 'garden'")];
    expect(roses).toMatchObject({ parent_id: garden!.id, name: 'Roses & co' });
    const id = async (slug: string): Promise<number> => (await get('SELECT id FROM {posts} WHERE slug = ?', slug))!.id;
    const post = (await findPost(await id('t3')))!;
    const team = await permalink((await findPost(await id('t2')))!);
    expect(team).toBe('/t1/t2/');
    expect(post.content).toBe(`<p>See <a href="${team}">team</a> and <a href="/t4/#x">other</a> and <a href="https://else.example/about/">else</a></p>`);
    expect(await field('seo_focus', post)).toBe('róże');
    expect(await field('seo_primary', post)).toBe(roses!.id);
    expect(await field('note', post)).toBe('n');
    expect((await get('SELECT * FROM {users} WHERE id = ?', post.author_id!))).toMatchObject({ login: 'ola', role: 'author', name: 'Ola K' });
    expect((await findPost(await id('t4')))!.author_id).toBe(admin.id);
    for (const [from, to] of [['/2020/02/t3/', '/t3/'], ['/about/team/', team], ['/about/', '/t1/'], ['/category/garden/roses/', '/kategoria/roses/']]) expect((await findRedirect(from))?.location, from).toBe(to);
    expect((await menus()).find((entry) => entry.name === 'Old main')!.items).toMatchObject([{ kind: 'term', ref: roses!.id, depth: 0 }, { kind: 'post', label: 'Team', depth: 1 }, { kind: 'url', label: 'Start', url: '/t4/', blank: true, depth: 0 }]);
    const counts = async () => JSON.stringify(await Promise.all(['posts', 'terms', 'menus', 'users', 'redirects', 'revisions'].map(async (name) => (await all(`SELECT id FROM {${name}}`)).length)));
    const before = await counts();
    expect(await run(xml, { authors: true })).toMatchObject({ posts: 0, pages: 0, terms: 0, authors: 0, menus: 0, redirects: 0 });
    expect(await counts()).toBe(before);
  });
  it('waits with the texts until every file is there', async () => {
    const xml = file(item(1, 'attachment', { 'wp:attachment_url': 'https://old.example/a.jpg' }) + item(2, 'post'));
    expect(await run(xml, { files: true, budget: -1 })).toMatchObject({ waiting: 1, posts: 0 });
    expect(await all('SELECT id FROM {posts}')).toEqual([]);
  });
});
