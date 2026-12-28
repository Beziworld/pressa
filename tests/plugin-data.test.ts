import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it } from 'vitest';
import { dataDir } from '../src/core/db.ts';
import { addFilter, applyFilters, removeFilter } from '../src/core/hooks.ts';
import { option, setOption } from '../src/core/options.ts';
import { countVisit, timeOf } from '../src/core/permissions.ts';
import { pluginData, removePluginData } from '../src/core/plugin-data.ts';
import { apiFor } from '../src/core/plugins.ts';
import { freshSite } from './setup.ts';

beforeEach(async () => {
  await freshSite();
  await setOption('active_plugins', ['smtp']);
});
const of = async (slug: string) => (await pluginData()).find((item) => item.slug === slug);

it('removes settings, records and files of one plugin and nothing else', async () => {
  const file = path.join(dataDir('plugins', 'gone'), 'deep', 'a.txt');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, 'x'.repeat(5000));
  await setOption('plugin_gone', { key: 'secret' });
  await setOption('plugin_gone-too', { key: 'stays' });
  await apiFor('gone').records.add('entry', { a: 1 });
  await apiFor('forms').records.add('entry', { a: 1 });
  expect(await of('gone')).toMatchObject({ records: 1, settings: true });
  expect((await of('gone'))!.bytes).toBeGreaterThan(5000);
  await removePluginData('gone');
  expect(await of('gone')).toBeUndefined();
  expect([existsSync(file), option('plugin_gone', ''), option('plugin_gone-too', null)]).toEqual([false, '', { key: 'stays' }]);
  expect(await of('forms')).toMatchObject({ records: 1 });
});
it('takes along options that a plugin declares', async () => {
  await setOption('plugin_backup', { keep: 3 });
  await setOption('backup_state', { since: 'x' });
  await removePluginData('backup');
  expect([option('plugin_backup', ''), option('backup_state', '')]).toEqual(['', '']);
});
it('refuses a plugin that works, one without data and a made-up name', async () => {
  await setOption('plugin_smtp', { host: 'mail' });
  await expect(removePluginData('smtp')).rejects.toThrow('wyłącz');
  await expect(removePluginData('nothing')).rejects.toThrow('nie ma');
  await expect(removePluginData('../uploads')).rejects.toThrow('nie ma');
  expect(option('plugin_smtp', null)).toEqual({ host: 'mail' });
});
it('adds up the time a plugin takes, also when it fails', async () => {
  const slow = async (value: string) => {
    await new Promise((done) => setTimeout(done, 30));
    throw new Error(value);
  };
  addFilter('robots', slow, 10, 'slow-one');
  countVisit();
  const before = timeOf('slow-one')!;
  await applyFilters('robots', 'x');
  removeFilter('robots', slow);
  expect(before).toBe(0);
  expect(timeOf('slow-one')).toBeGreaterThan(20);
});
