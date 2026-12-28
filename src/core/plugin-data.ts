import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { guard } from './archive.ts';
import { all, dataDir, run } from './db.ts';
import { loadOptions, option, optionNames } from './options.ts';
import { findPlugin, isActive } from './plugins.ts';

/** What plugins keep: settings, records and files. It stays after a plugin is switched off, until somebody removes it. */
export interface PluginData {
  slug: string;
  records: number;
  bytes: number;
  settings: boolean;
}
const NAME = /^[a-z0-9][a-z0-9-]*$/;
/** Working files of a plugin, and those it keeps among the uploads so that backups hold them. */
const folders = (slug: string): string[] => [path.join(dataDir(), 'plugins', slug), path.join(dataDir(), 'uploads', 'private', slug)];
const optionsOf = (slug: string): string[] => {
  const own = [`plugin_${slug}`, ...(findPlugin(slug)?.options ?? [])];
  return optionNames().filter((name) => own.includes(name));
};

function folderSize(place: string): number {
  if (!existsSync(place)) return 0;
  return readdirSync(place, { withFileTypes: true }).reduce(
    (sum, item) =>
      sum + (item.isDirectory() ? folderSize(path.join(place, item.name)) : item.isFile() ? statSync(path.join(place, item.name)).size : 0),
    0,
  );
}
/** Data of every plugin that has any, also of those whose code is gone. */
export async function pluginData(): Promise<PluginData[]> {
  const rows = new Map(
    (
      await all<{ plugin: string; records: number; bytes: number }>(
        'SELECT plugin, COUNT(*) AS records, SUM(LENGTH(data)) AS bytes FROM {plugin_records} GROUP BY plugin',
      )
    ).map((row) => [row.plugin, row]),
  );
  const kept = [path.join(dataDir(), 'plugins'), path.join(dataDir(), 'uploads', 'private')].flatMap((place) =>
    existsSync(place) ? readdirSync(place) : [],
  );
  const saved = optionNames()
    .filter((name) => name.startsWith('plugin_'))
    .map((name) => name.slice(7));
  // Records of a theme belong to the site as long as there is one.
  return [...new Set([...rows.keys(), ...kept, ...saved])]
    .filter((slug) => NAME.test(slug) && slug !== 'theme')
    .sort()
    .map((slug) => {
      const own = optionsOf(slug);
      return {
        slug,
        records: Number(rows.get(slug)?.records ?? 0),
        settings: own.length > 0,
        bytes:
          Number(rows.get(slug)?.bytes ?? 0) +
          own.reduce((sum, name) => sum + JSON.stringify(option(name, null)).length, 0) +
          folders(slug).reduce((sum, item) => sum + folderSize(item), 0),
      };
    })
    .filter((item) => item.records || item.settings || item.bytes);
}
/** Removes everything a plugin that is switched off has kept. A copy of the site is made first. */
export async function removePluginData(slug: string): Promise<void> {
  if (!NAME.test(slug) || !(await pluginData()).some((item) => item.slug === slug)) throw new Error('Ta wtyczka nie ma żadnych danych.');
  if (isActive(slug)) throw new Error('Najpierw wyłącz wtyczkę.');
  await guard();
  await run('DELETE FROM {plugin_records} WHERE plugin = ?', slug);
  for (const name of optionsOf(slug)) await run('DELETE FROM {options} WHERE name = ?', name);
  for (const item of folders(slug)) rmSync(item, { recursive: true, force: true });
  await loadOptions();
}
