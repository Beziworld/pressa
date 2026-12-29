import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderBlock } from '../src/core/blocks.ts';
import { finishPictures, imageTag, deleteMedia, findMedia, storeFile, updateMedia } from '../src/core/media.ts';
import { hasMarkdown, markdownResponse, toMarkdown, wantsMarkdown } from '../src/core/markdown.ts';
import { mediaUses } from '../src/core/media-uses.ts';
import { momentsOf, passMoments, watchMoments } from '../src/core/moments.ts';
import { option, setOption } from '../src/core/options.ts';
import { pagePlace } from '../src/core/page-cache.ts';
import { deletePost, excerpt, savePost } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import { searchPosts, watchSearch } from '../src/core/search.ts';
import { exportContent, importContent } from '../src/core/transfer.ts';
import type { User } from '../src/core/users.ts';
import { cleanHtml } from '../src/core/util.ts';
import { duringVisit } from '../src/core/visit.ts';
import { clockNow, fromLocalDate, openText, readWhen, shownNow } from '../src/core/when.ts';
import { joined, partsOf } from '../src/admin/blocks/when-text.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
beforeEach(async () => {
  await freshSite();
  admin = await account('admin', 'administrator');
  watchSearch();
  watchMoments();
});
afterEach(() => void vi.unstubAllEnvs());
const hour = (shift: number): string => clockNow(new Date(Date.now() + shift * 36e5));
const visit = <T>(user: User | null, work: () => T): T => {
  const url = new URL('http://localhost/');
  return duringVisit({ request: new Request(url), url, user, address: '' }, work);
};
const publish = (content: string, more: object = {}) =>
  savePost({ type: 'post', title: 'Entry', content, status: 'publish', ...more } as never, undefined, admin.id);

describe('blocks with a condition', () => {
  it('are kept by the cleaner, and the editor writes what the server reads', () => {
    const html = '<p data-when="members;from=2026-12-01T10:00">Hello</p>';
    expect(cleanHtml(html)).toBe(html);
    const parts = { who: 'members', from: '2026-12-01T10:00', until: '2026-12-24T18:00' };
    expect(partsOf(joined(parts))).toEqual(parts);
    expect(readWhen(joined(parts))).toEqual(parts);
    expect(joined({ who: '', from: '', until: '' })).toBe('');
    expect(readWhen('robots;from=tomorrow;until=')).toEqual({});
  });
  it('are shown to those they are meant for, and leave nothing behind for the others', () => {
    const html =
      '<p>All</p><div class="block-group" data-when="members"><p>In</p><p data-when="guests">Never</p></div><p data-when="guests">Out</p>';
    expect(visit(null, () => shownNow(html))).toBe('<p>All</p><p>Out</p>');
    expect(visit(admin, () => shownNow(html))).toBe('<p>All</p><div class="block-group"><p>In</p></div>');
    expect(openText(html)).toBe('<p>All</p><p>Out</p>');
  });
  it('come and go at their time', () => {
    const at = (from: number, until: number): string => shownNow(`<p data-when="from=${hour(from)};until=${hour(until)}">Now</p>`);
    expect(at(-2, 2)).toBe('<p>Now</p>');
    expect(at(1, 2)).toBe('');
    expect(at(-2, -1)).toBe('');
  });
  it('stay out of the page, the excerpt and the search', async () => {
    const post = await publish('<p>Common words</p><p data-when="members">Secretword inside</p>');
    expect(await contentHtml(post, null)).not.toContain('Secretword');
    expect(await visit(admin, () => contentHtml(post, admin))).toContain('Secretword');
    expect(await excerpt(post)).toBe('Common words');
    expect((await searchPosts('secretword')).total).toBe(0);
    expect((await searchPosts('common')).total).toBe(1);
  });
  it('renew pages and the search when their moment has come', async () => {
    const post = await publish(`<p>Common</p><p data-when="from=${hour(1)}">Lateword</p>`);
    expect(option(`when_${post.id}` as never, null)).toEqual([hour(1)]);
    expect(await passMoments()).toBe(0);
    expect(momentsOf(post.content)).toHaveLength(1);
    // The same as waiting for an hour: the moment kept for the entry and the one in its text lie in the past.
    const past = post.content.replace(hour(1), hour(-1));
    const { run } = await import('../src/core/db.ts');
    await run('UPDATE {posts} SET content = ? WHERE id = ?', past, post.id);
    await setOption(`when_${post.id}`, [hour(-1)]);
    expect(await passMoments()).toBe(1);
    expect(option(`when_${post.id}` as never, null)).toBeFalsy();
    expect((await searchPosts('lateword')).total).toBe(1);
    const next = await publish(`<p data-when="until=${hour(3)}">Soon gone</p>`);
    await deletePost(next.id);
    expect(option(`when_${next.id}` as never, null)).toBeFalsy();
  });
});

describe('a picture for dark pages', () => {
  const picture = (background: string): Promise<Buffer> =>
    sharp({ create: { width: 300, height: 200, channels: 3, background } })
      .png()
      .toBuffer();
  it('stands next to the light one wherever that is used, and goes away with its file', async () => {
    const light = await storeFile('light.png', await picture('#ffffff'), admin.id);
    const dark = await storeFile('dark.png', await picture('#000000'), admin.id);
    expect(await imageTag(light.id)).not.toContain('data-dark');
    await updateMedia(light.id, { ...light, dark_id: dark.id });
    expect(await imageTag(light.id)).toMatch(new RegExp(`--dark:url\\(/uploads/${dark.file}[^)]*\\).* data-dark`));
    expect(await finishPictures(`<p><img src="/uploads/${light.file}" alt=""></p>`)).toContain('data-dark');
    expect((await mediaUses()).get(dark.id)).toHaveLength(1);
    await updateMedia(dark.id, { ...dark, access: 'members' });
    expect(await imageTag(light.id)).not.toContain('data-dark');
    await deleteMedia(dark.id);
    expect((await findMedia(light.id))!.dark_id).toBeNull();
  });
  it('travels with an entry to another site', async () => {
    const light = await storeFile('light.png', await picture('#ffffff'), admin.id);
    const dark = await storeFile('dark.png', await picture('#000000'), admin.id);
    await updateMedia(light.id, { ...light, dark_id: dark.id });
    const post = await publish(`<p><img src="/uploads/${light.file}" alt=""></p>`);
    const file = await exportContent([post.id]);
    await freshSite();
    admin = await account('admin', 'administrator');
    await importContent(file, admin.id);
    const { all } = await import('../src/core/db.ts');
    const rows = await all('SELECT m.uuid, d.uuid AS dark FROM {media} m LEFT JOIN {media} d ON d.id = m.dark_id ORDER BY m.id');
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.uuid === light.uuid)?.dark).toBe(dark.uuid);
  });
});

describe('new blocks', () => {
  it('count down to a moment of the site and say something after it', async () => {
    await setOption('timezone', 'Europe/Warsaw');
    const html = await renderBlock('countdown', { date: '2090-07-01', time: '12:00', title: 'Soon <b>', done: 'Over' }, null);
    expect(html).toContain('data-until="2090-07-01T10:00:00.000Z"');
    expect(html).toContain('Soon &lt;b&gt;');
    expect(html).not.toContain('is-over');
    expect(toMarkdown(html)).not.toContain('Over');
    expect(await renderBlock('countdown', { date: '2020-01-01', time: '12:00', done: 'Over' }, null)).toContain('is-over');
    expect(await renderBlock('countdown', { date: 'x' }, null)).not.toContain('data-until');
    expect(fromLocalDate('2026-01-01T12:00', 'Europe/Warsaw')).toBe('2026-01-01T11:00:00.000Z');
  });
  it('put points on a picture that open without a script', async () => {
    const media = await storeFile(
      'map.png',
      await sharp({ create: { width: 300, height: 200, channels: 3, background: '#fff' } })
        .png()
        .toBuffer(),
      admin.id,
    );
    const html = await renderBlock(
      'hotspots',
      { image: media.id, points: '20 | 80 | Door | Oak | /door/\n150 | -4\n1 | 2 | X | Y | javascript:alert(1)' },
      null,
    );
    expect(html.match(/<details/g)).toHaveLength(3);
    expect(html).toContain('style="--x:20%;--y:80%"');
    expect(html).toContain('style="--x:100%;--y:0%"');
    expect(html).toContain('<a href="/door/">');
    expect(html).not.toContain('javascript:');
  });
});

describe('Markdown', () => {
  it('keeps what a text says', () => {
    const cases: [string, string][] = [
      ['<h2>One <em>two</em></h2><p>A <strong>b </strong>c<br>d</p>', '## One *two*\n\nA **b** c  \nd'],
      ['<p>1. not a list, a*b_c</p><p># no</p>', '1\\. not a list, a\\*b\\_c\n\n\\# no'.replace('1\\.', '\\1.')],
      ['<ul><li>a<ul><li>b</li></ul></li><li><p>c</p></li></ul>', '- a\n  - b\n- c'],
      ['<ol start="3"><li>x</li><li>y</li></ol>', '3. x\n4. y'],
      ['<blockquote><p>a</p><p>b</p></blockquote>', '> a\n>\n> b'],
      ['<pre class="x"><code class="language-js">a &lt; b\n```\n</code></pre>', '````js\na < b\n```\n````'],
      ['<table><tr><th>A|B</th><th>C</th></tr><tr><td>1</td></tr></table>', '| A\\|B | C |\n| --- | --- |\n| 1 |  |'],
      ['<p><a href="https://a.pl/x_(y)">go</a> <a href="javascript:x">no</a></p>', '[go](https://a.pl/x_%28y%29) no'],
      ['<figure><img src="https://a.pl/i.png" alt="Pic"><figcaption>Cap</figcaption></figure>', '![Pic](https://a.pl/i.png)\n\nCap'],
      ['<details><summary>Q</summary><p>A</p></details><script>x</script><form><input></form>', '**Q**\n\nA'],
      ['<a href="/x"><h3>Card</h3><p>Text</p></a>', '### Card\n\nText'],
    ];
    for (const [html, text] of cases) expect(toMarkdown(html)).toBe(text);
  });
  it('is given only to those who ask for it', () => {
    const asks = (accept: string, address = 'http://localhost/a/'): boolean =>
      wantsMarkdown(new Request(address, { headers: { accept } }), new URL(address));
    expect(asks('text/markdown, text/html;q=0.8')).toBe(true);
    expect(asks('text/html,application/xhtml+xml,*/*;q=0.8')).toBe(false);
    expect(asks('text/html, text/markdown;q=0.5')).toBe(false);
    expect(asks('*/*', 'http://localhost/a/?format=markdown')).toBe(true);
  });
  it('shows what a guest may read and nothing more', async () => {
    const post = await publish('<p>Open</p><p data-when="members">Inner</p>');
    const url = new URL('http://localhost/entry/');
    const answer = await visit(admin, () => markdownResponse(post, url));
    const text = await answer.text();
    expect(text).toContain('title: "Entry"');
    expect(text).toContain('\n# Entry\n\nOpen\n');
    expect(text).not.toContain('Inner');
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(answer.headers.get('vary')).toBe('Accept');
    expect(await hasMarkdown(post)).toBe(true);
    expect(await hasMarkdown(await publish('<p>x</p>', { password: 'abc' }))).toBe(false);
    expect(await hasMarkdown(await publish('<p>x</p>', { status: 'draft' }))).toBe(false);
    expect(await hasMarkdown(await publish('<p>x</p>', { meta: { seo_noindex: true } }))).toBe(false);
    await setOption('discourage_search', true);
    expect(await hasMarkdown(post)).toBe(false);
  });
  it('never takes the place of a kept page', async () => {
    vi.stubEnv('DEV', false);
    const place = (accept: string) =>
      pagePlace(new Request('http://localhost/a/', { headers: { accept } }), new URL('http://localhost/a/'));
    expect((await place('text/markdown')).key).toBe('');
    expect((await place('text/html')).key).not.toBe('');
  });
});
