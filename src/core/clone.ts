import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createBackup, readBackup, removeBackup, restoreBackup } from './archive.ts';
import { closeDb, configure, dataDir, dbConfig, type DbConfig } from './db.ts';
import { markAsTest, resetOptions } from './options.ts';
import { userCount } from './users.ts';

const place = (config: DbConfig, folder: string): string => (config.driver === 'sqlite' ? path.resolve(folder, config.file || 'pressa.db') : [config.driver, config.host, config.port, config.database, config.prefix].join('|'));

/**
 * Copies the whole site into another data folder and database and marks the copy as a place for
 * tests. Afterwards this process works on the copy, so it is meant for the command line.
 */
export async function cloneSite(folder: string, config: DbConfig, url: string): Promise<void> {
  const source = dbConfig();
  if (!source) throw new Error('Pressa nie jest jeszcze zainstalowana.');
  const target = path.resolve(folder);
  if (target === dataDir() || place(source, dataDir()) === place(config, target)) throw new Error('Kopia musi mieć inny katalog i inną bazę albo inny prefiks tabel.');
  if (existsSync(target) && readdirSync(target).length) throw new Error('Katalog kopii nie jest pusty.');
  const name = await createBackup();
  const archive = await readBackup(name);
  removeBackup(name);
  const key = path.join(dataDir(), '.key');
  const secret = existsSync(key) ? readFileSync(key) : null;
  await closeDb();
  resetOptions();
  process.env.DATA_DIR = target;
  // Saved passwords of services are encrypted, so the copy needs the same key to read them.
  if (secret) writeFileSync(path.join(dataDir(), '.key'), secret, { mode: 0o600 });
  await configure(config);
  if (await userCount()) throw new Error('W tej bazie jest już inna witryna.');
  await restoreBackup(archive);
  await markAsTest(url);
}
