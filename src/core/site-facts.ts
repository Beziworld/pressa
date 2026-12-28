import os from 'node:os';
import { VERSION } from './updates.ts';
import { all, count, dbConfig, get } from './db.ts';
import { siteLanguages } from './i18n.ts';
import { isSafe, isTest, option } from './options.ts';
import { isActive, pluginProblem, plugins } from './plugins.ts';
import { activeTheme } from './themes.ts';

/** Facts about an installation that help to find a fault. They hold versions, numbers and names of functions, and nothing about people, addresses or keys. */
export async function siteFacts(): Promise<string> {
  const driver = dbConfig()?.driver ?? 'sqlite';
  const row = await get(
    driver === 'sqlite' ? 'SELECT sqlite_version() AS v' : driver === 'postgres' ? 'SHOW server_version' : 'SELECT VERSION() AS v',
  );
  const types = await all<{ type: string; total: number }>(
    "SELECT type, COUNT(*) AS total FROM {posts} WHERE status != 'trash' GROUP BY type ORDER BY type",
  );
  const active = plugins().filter((plugin) => isActive(plugin.slug));
  const memory = process.memoryUsage();
  return Object.entries({
    Pressa: VERSION,
    Node: process.version,
    System: `${process.platform} ${process.arch}, ${os.release()}`,
    Database: `${driver} ${row ? String(Object.values(row)[0]).slice(0, 60) : ''}`,
    Start: process.env.PHP_WRAPPER || process.env.PRESSA_HOME ? 'hosting package' : 'own server',
    Tasks: process.env.SCHEDULER === 'cron' ? 'cron' : 'inside the application',
    Memory: `${Math.round(memory.rss / 1048576)} MB used, ${Math.round(os.totalmem() / 1048576)} MB in the computer`,
    Uptime: `${Math.round(process.uptime() / 60)} min`,
    Theme: activeTheme().slug,
    Plugins: active.map((plugin) => `${plugin.slug}${pluginProblem(plugin.slug) ? ' (does not work)' : ''}`).join(', '),
    Languages: siteLanguages().join(', '),
    Entries: types.map((item) => `${item.type} ${item.total}`).join(', '),
    Files: String(await count('SELECT COUNT(*) FROM {media}')),
    Modes:
      [
        isSafe() && 'safe',
        isTest() && 'test',
        option('maintenance') && 'closed',
        !option('cache_pages') && 'no ready pages',
        option('edge') && `CDN ${option('edge')}`,
        option('media_store') && 'outside store',
      ]
        .filter(Boolean)
        .join(', ') || 'none',
  })
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n');
}
