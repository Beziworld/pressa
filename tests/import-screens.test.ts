import { afterEach, beforeEach, expect, it } from 'vitest';
import { all, count } from '../src/core/db.ts';
import { setOption } from '../src/core/options.ts';
import { screens, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { listJobs, runJobs } from '../src/core/queue.ts';
import { findUser, saveUser, type User } from '../src/core/users.ts';
import { freshSite } from './setup.ts';

let owner: User;
beforeEach(async () => {
  await freshSite();
  await setOption('active_plugins', []);
  owner = (await findUser(
    await saveUser({ login: 'owner', email: 'owner@example.com', name: 'owner', role: 'administrator', password: 'something-long-55' }),
  ))!;
  for (const slug of ['shop', 'import-shop', 'import-wordpress']) await togglePlugin(slug, true);
});
afterEach(async () => {
  await setOption('active_plugins', []);
  syncPlugins();
});
/** The whole way from a form in the panel to a finished job, with the file kept on the disk in between. */
async function send(place: string, action: string, values: Record<string, string | File>): Promise<void> {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.set(name, value);
  const screen = screens().find((one) => `${one.plugin}/${one.slug}` === place)!;
  await screen.actions![action](form, { user: owner, params: new URLSearchParams(), url: new URL('http://localhost:4321/') } as Parameters<
    NonNullable<typeof screen.actions>[string]
  >[1]);
  for (let turn = 0; turn < 5; turn++) await runJobs();
}
it('brings a file of Shopify from the panel', async () => {
  await send('import-shop/move', 'start', {
    kind: 'shopify',
    products: '1',
    files: new File(['Handle,Title,Variant Price\na,Thing,10.00\n'], 'products.csv'),
  });
  expect((await listJobs('import-shop')).map((job) => [job.status, job.note])).toEqual([['done', expect.any(String)]]);
  expect(await count("SELECT COUNT(*) FROM {posts} WHERE type = 'product'")).toBe(1);
});
it('shows in a trial what a file holds and brings it only after a second word', async () => {
  const screen = screens().find((one) => one.slug === 'move')!;
  const show = async (): Promise<string> =>
    String(
      await screen.render({ user: owner, params: new URLSearchParams(), url: new URL('http://localhost:4321/') } as unknown as Parameters<
        typeof screen.render
      >[0]),
    );
  await expect(send('import-shop/move', 'go', {})).rejects.toThrow('Najpierw zrób próbę');
  await send('import-shop/move', 'start', {
    kind: 'shopify',
    products: '1',
    reviews: '1',
    trial: '1',
    files: new File(['Handle,Title,Variant Price\na,<b>Thing</b>,10.00\n'], 'products.csv'),
  });
  expect(await count("SELECT COUNT(*) FROM {posts} WHERE type = 'product'")).toBe(0);
  const html = await show();
  expect(html).toContain('Wynik próby');
  expect(html).toContain('&lt;b&gt;Thing&lt;/b&gt;');
  expect(html).toContain('value="go"');
  await send('import-shop/move', 'go', {});
  expect(await count("SELECT COUNT(*) FROM {posts} WHERE type = 'product'")).toBe(1);
  expect(await show()).not.toContain('value="go"');
  // The file of customers' data does not stay behind.
  await expect(send('import-shop/move', 'go', {})).rejects.toThrow('Najpierw zrób próbę');
});
it('brings an export of WordPress from the panel', async () => {
  const xml =
    '<?xml version="1.0"?><rss xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"><channel><title>Old</title><link>https://old.example</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_blog_url>https://old.example</wp:base_blog_url><item><title>From before</title><link>https://old.example/from-before/</link><dc:creator>x</dc:creator><content:encoded><![CDATA[<p>Text</p>]]></content:encoded><excerpt:encoded></excerpt:encoded><wp:post_id>5</wp:post_id><wp:post_date>2020-01-01 10:00:00</wp:post_date><wp:post_date_gmt>2020-01-01 09:00:00</wp:post_date_gmt><wp:post_name>from-before</wp:post_name><wp:status>publish</wp:status><wp:post_type>post</wp:post_type></item></channel></rss>';
  await send('import-wordpress/import', 'run', { file: new File([xml], 'export.xml') });
  expect((await listJobs('import-wordpress')).map((job) => job.status)).toEqual(['done']);
  expect((await all("SELECT title FROM {posts} WHERE title = 'From before'")).length).toBe(1);
});
