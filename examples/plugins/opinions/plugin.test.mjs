import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPlugin } from 'pressa-kit/testing';

let plugin;
before(async () => {
  plugin = await startPlugin(import.meta.dirname, { settings: { notify: 'firma@example.com' } });
});
after(() => plugin.stop());
const send = (values) =>
  plugin.route('send', {
    method: 'POST',
    body: String(new URLSearchParams(values)),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });

test('shows an opinion only after somebody accepts it', async () => {
  assert.equal((await send({ name: 'Ola <b>', stars: '5', words: 'Polecam!' })).status, 200);
  assert.equal(plugin.site.mail[0].to, 'firma@example.com');
  assert.doesNotMatch(await plugin.block('opinions'), /Polecam/);
  await plugin.send('list', 'show', { id: '1' });
  assert.match(await plugin.block('opinions'), /Polecam![\s\S]*Ola &lt;b&gt;/);
});
test('refuses what is not complete and ignores bots', async () => {
  assert.equal((await send({ name: 'Ola', stars: '9', words: 'x' })).status, 422);
  assert.equal((await send({ name: 'Bot', stars: '5', words: 'Kup', site: 'http://spam.example' })).status, 200);
  assert.equal(plugin.site.tables.list.length, 1);
});
test('speaks the language of the page', async () => {
  plugin.site.language = 'en';
  assert.match(await plugin.block('opinions'), /action="\/pressa\/opinions\/send"[\s\S]*Send your opinion/);
});
