import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPlugin } from 'pressa-kit/testing';

let plugin;
let works = true;
const table = [
  {
    effectiveDate: '2026-12-22',
    rates: [
      { code: 'EUR', currency: 'euro', mid: 4.2513 },
      { code: 'JPY', currency: 'jen', mid: 0.0251 },
    ],
  },
];
before(async () => {
  plugin = await startPlugin(import.meta.dirname, {
    network: { 'https://api.nbp.pl/': () => (works ? Response.json(table) : new Response(null, { status: 503 })) },
  });
});
after(() => plugin.stop());

test('keeps the last rates when the bank does not answer', async () => {
  assert.match(await plugin.block('rates'), /po pierwszym pobraniu/);
  await plugin.task('refresh');
  works = false;
  await assert.rejects(plugin.task('refresh'), /503/);
  const html = await plugin.block('rates');
  assert.match(html, /EUR[\s\S]*4,2513/);
  assert.doesNotMatch(html, /JPY/);
  assert.equal(await plugin.shortcode('kurs', { waluta: 'jpy' }), '0,0251');
});
