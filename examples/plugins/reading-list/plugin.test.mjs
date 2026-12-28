import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPlugin } from 'pressa-kit/testing';

let plugin;
before(async () => {
  plugin = await startPlugin(import.meta.dirname);
});
after(() => plugin.stop());

test('shows books that are still to be read', async () => {
  await plugin.send('books', 'add', { title: 'Lalka', author: 'Bolesław Prus' });
  await plugin.send('books', 'add', { title: 'Solaris', author: 'Stanisław Lem' });
  await plugin.send('books', 'done', { id: '1' });
  const html = await plugin.block('reading-list');
  assert.match(html, /Solaris/);
  assert.doesNotMatch(html, /Lalka/);
  assert.equal(await plugin.shortcode('lektury'), '1');
  assert.equal((await (await plugin.route('books.json')).json()).length, 1);
});
