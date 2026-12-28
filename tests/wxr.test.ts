import { parseDocument } from 'htmlparser2';
import { beforeEach, expect, it } from 'vitest';
import { addComment } from '../src/core/comments.ts';
import { insert, now, update } from '../src/core/db.ts';
import { saveMenu } from '../src/core/menus.ts';
import { setOption } from '../src/core/options.ts';
import { savePost, saveTerm } from '../src/core/posts.ts';
import { siteFacts } from '../src/core/site-facts.ts';
import type { User } from '../src/core/users.ts';
import { foreignTypes, wordpressBlock, wordpressExport } from '../src/core/wxr.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
beforeEach(async () => {
  await freshSite();
  await setOption('site_url', 'https://example.com');
  boss = await account('boss', 'administrator');
});
const whole = async (): Promise<string> => {
  let text = '';
  for await (const part of wordpressExport()) text += part;
  return text;
};

it('turns blocks into those of WordPress and leaves the rest as HTML', () => {
  expect(wordpressBlock('<p>A <strong>b</strong></p>')).toBe('<!-- wp:paragraph -->\n<p>A <strong>b</strong></p>\n<!-- /wp:paragraph -->');
  expect(wordpressBlock('<h3 id="x">T</h3>')).toBe(
    '<!-- wp:heading {"level":3} -->\n<h3 class="wp-block-heading" id="x">T</h3>\n<!-- /wp:heading -->',
  );
  expect(wordpressBlock('<ol><li><p>a</p></li></ol>')).toContain(
    '<!-- wp:list {"ordered":true} -->\n<ol class="wp-block-list"><!-- wp:list-item -->\n<li>a</li>',
  );
  expect(
    wordpressBlock(
      '<figure class="block-image"><img src="/uploads/a.jpg?size=large" alt="K" loading="lazy" /><figcaption>Opis</figcaption></figure>',
    ),
  ).toContain('<img src="https://example.com/uploads/a.jpg" alt="K"/><figcaption class="wp-element-caption">Opis</figcaption>');
  expect(wordpressBlock('<div class="block-columns"><p>x</p></div>')).toMatch(/^<!-- wp:html -->/);
});
it('gives a file with everything the importer of WordPress reads', async () => {
  const parent = await saveTerm({ taxonomy: 'category', name: 'Rodzic' });
  const child = await saveTerm({ taxonomy: 'category', name: 'Dziecko & co', parent_id: parent });
  const picture = await insert('media', {
    file: '2026/12/a.jpg',
    name: 'a.jpg',
    mime: 'image/jpeg',
    bytes: 1,
    width: 10,
    height: 10,
    alt: 'Kot',
    title: 'A',
    caption: '',
    user_id: boss.id,
    created_at: now(),
  });
  const post = await savePost(
    {
      status: 'publish',
      title: 'Tytuł ]]> i <b>',
      content: '<p>Tekst ]]> dalej</p>',
      featured_id: picture,
      terms: { category: [child] },
      meta: { seo_title: 'SEO', price: 12, _hidden: 'x' },
      published_at: '2026-12-01T10:00:00.000Z',
    },
    undefined,
    boss.id,
  );
  const comment = await addComment(
    post,
    { author: 'Ola', email: 'ola@example.com', url: '', content: 'Tak', parent_id: null },
    null,
    '1.1.1.1',
    [],
  );
  await update('comments', comment.id, { status: 'approved' });
  const page = await savePost({ type: 'page', status: 'draft', title: 'Szkic' }, undefined, boss.id);
  await savePost({ type: 'page', status: 'publish', title: 'W koszu' }, undefined, boss.id).then((gone) =>
    update('posts', gone.id, { status: 'trash' }),
  );
  await saveMenu('Główne', [
    { kind: 'term', ref: parent, url: '', label: '', blank: false, depth: 0 },
    { kind: 'url', ref: null, url: '/x/', label: 'X', blank: true, depth: 1 },
  ]);
  const xml = await whole();
  const tree = parseDocument(xml, { xmlMode: true });
  const find = (node: any, name: string): any[] =>
    (node.children ?? []).flatMap((item: any) => [...(item.name === name ? [item] : []), ...find(item, name)]);
  const read = (node: any, name: string): string => {
    const text = (item: any): string => item?.data ?? (item?.children ?? []).map(text).join('');
    return text(find(node, name)[0]);
  };
  const items = find(tree, 'item');
  expect(items.map((item) => read(item, 'wp:post_type'))).toEqual(['attachment', 'post', 'page', 'nav_menu_item', 'nav_menu_item']);
  const [file, entry, draft, first, second] = items;
  expect(read(file, 'wp:attachment_url')).toBe('https://example.com/uploads/2026/12/a.jpg');
  expect([read(entry, 'title'), read(entry, 'wp:post_date_gmt'), read(entry, 'wp:post_date')]).toEqual([
    'Tytuł ]]> i <b>',
    '2026-12-01 10:00:00',
    '2026-12-01 11:00:00',
  ]);
  const facts = Object.fromEntries(find(entry, 'wp:postmeta').map((item) => [read(item, 'wp:meta_key'), read(item, 'wp:meta_value')]));
  expect(facts).toEqual({ _thumbnail_id: read(file, 'wp:post_id'), _yoast_wpseo_title: 'SEO', price: '12' });
  expect([read(entry, 'wp:comment_author'), read(entry, 'wp:comment_approved')]).toEqual(['Ola', '1']);
  expect(find(entry, 'category')[0].attribs).toEqual({ domain: 'category', nicename: 'dziecko-co' });
  expect([Number(read(draft, 'wp:post_id')), read(draft, 'wp:status')]).toEqual([page.id, 'draft']);
  // Parents of categories come first, and an item below another knows its number.
  expect(
    find(tree, 'wp:category')
      .map((item) => read(item, 'wp:cat_name'))
      .slice(-2),
  ).toEqual(['Rodzic', 'Dziecko & co']);
  expect(find(second, 'wp:postmeta').map((item) => read(item, 'wp:meta_value'))).toContain(read(first, 'wp:post_id'));
  expect(xml).not.toContain('W koszu');
  expect(await foreignTypes()).toEqual([]);
});
it('gives facts for a report without anything about people', async () => {
  await setOption('admin_email', 'secret@example.com');
  await setOption('site_title', 'Nazwa firmy');
  const facts = await siteFacts();
  expect(facts).toMatch(/^Pressa: \d/);
  expect(facts).toContain('Database: ');
  for (const secret of ['secret@example.com', 'Nazwa firmy', 'example.com', 'boss']) expect(facts).not.toContain(secret);
});
