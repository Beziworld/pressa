import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encrypt } from '../src/core/options.ts';

/** The command line loads the core without the bundler, so what works in a page may still fail here. */
const root = path.join(import.meta.dirname, '..');
const pressa = async (dir: string, ...args: string[]): Promise<string> => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('DB_') && !name.startsWith('PRESSA_')));
  return (
    await promisify(execFile)(process.execPath, ['--no-warnings', 'scripts/cli.ts', ...args], { cwd: root, env: { ...env, DATA_DIR: dir } })
  ).stdout;
};
it('makes, checks and restores a backup and changes a password', async () => {
  mkdirSync(path.join(root, 'data', '.test'), { recursive: true });
  const dir = mkdtempSync(path.join(root, 'data', '.test', 'cli-'));
  await pressa(
    dir,
    'install',
    '--driver',
    'sqlite',
    '--login',
    'boss',
    '--email',
    'boss@example.com',
    '--password',
    'zielony-traktor-7',
    '--empty',
  );
  await pressa(dir, 'backup');
  const [name] = readdirSync(path.join(dir, 'backups'));
  const file = path.join(dir, 'backups', name);
  expect(await pressa(dir, 'backup:check', file)).toContain('konta: 1');
  await pressa(dir, 'user:password', 'boss', '--password', 'niebieski-rower-4');
  await pressa(dir, 'restore', file, '--yes');
  await pressa(dir, 'safe', 'on');
  await pressa(dir, 'safe', 'off');
  const note = () =>
    new DatabaseSync(path.join(dir, 'pressa.db')).prepare("SELECT value FROM pr_options WHERE name = 'read_only_note'").get()?.value;
  await pressa(dir, 'freeze', 'on', '--note', 'Przenosiny');
  expect(note()).toBe('"Przenosiny"');
  await pressa(dir, 'freeze', 'off');
  expect(note()).toBe('""');
  await expect(pressa(dir, 'user:password', 'boss', '--password', 'Password123')).rejects.toThrow('łatwe');
}, 60_000);
it('encrypts copies with the password from the panel and opens them with it or with the one it is given', async () => {
  mkdirSync(path.join(root, 'data', '.test'), { recursive: true });
  const dir = mkdtempSync(path.join(root, 'data', '.test', 'cli-'));
  await pressa(
    dir,
    'install',
    '--driver',
    'sqlite',
    '--login',
    'boss',
    '--email',
    'boss@example.com',
    '--password',
    'zielony-traktor-7',
    '--empty',
  );
  const set = (name: string, value: unknown): void => {
    const db = new DatabaseSync(path.join(dir, 'pressa.db'));
    db.prepare('INSERT INTO pr_options (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value').run(
      name,
      JSON.stringify(value),
    );
    db.close();
  };
  set('plugin_backup', { password: encrypt('correct horse battery') });
  set('backup_sealed', true);
  const file = (await pressa(dir, 'backup')).trim();
  expect(file).toMatch(/\.tar\.gz\.enc$/);
  expect(await pressa(dir, 'backup:check', file)).toContain('konta: 1');
  set('plugin_backup', { password: encrypt('a quite different one') });
  await expect(pressa(dir, 'restore', file, '--yes')).rejects.toThrow('Hasło jest inne');
  const given = async (password: string, ...args: string[]): Promise<string> => {
    process.env.BACKUP_PASSWORD = password;
    try {
      return await pressa(dir, ...args);
    } finally {
      delete process.env.BACKUP_PASSWORD;
    }
  };
  await expect(given('not that one at all', 'restore', file, '--yes')).rejects.toThrow('Hasło jest inne');
  expect(await given('correct horse battery', 'restore', file, '--yes')).toContain('przywrócona');
  // Another place knows no password and says how to give it.
  const elsewhere = mkdtempSync(path.join(root, 'data', '.test', 'cli-'));
  const moved = path.join(elsewhere, path.basename(file));
  writeFileSync(moved, readFileSync(file));
  await expect(pressa(elsewhere, 'backup:check', moved)).rejects.toThrow('BACKUP_PASSWORD');
}, 120_000);
