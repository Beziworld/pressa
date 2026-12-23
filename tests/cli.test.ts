import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

/** The command line loads the core without the bundler, so what works in a page may still fail here. */
const root = path.join(import.meta.dirname, '..');
const pressa = async (dir: string, ...args: string[]): Promise<string> => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('DB_') && !name.startsWith('PRESSA_')));
  return (await promisify(execFile)(process.execPath, ['--no-warnings', 'scripts/cli.ts', ...args], { cwd: root, env: { ...env, DATA_DIR: dir } })).stdout;
};
it('makes, checks and restores a backup and changes a password', async () => {
  mkdirSync(path.join(root, 'data', '.test'), { recursive: true });
  const dir = mkdtempSync(path.join(root, 'data', '.test', 'cli-'));
  await pressa(dir, 'install', '--driver', 'sqlite', '--login', 'boss', '--email', 'boss@example.com', '--password', 'zielony-traktor-7', '--empty');
  await pressa(dir, 'backup');
  const [name] = readdirSync(path.join(dir, 'backups'));
  const file = path.join(dir, 'backups', name);
  expect(await pressa(dir, 'backup:check', file)).toContain('konta: 1');
  await pressa(dir, 'user:password', 'boss', '--password', 'niebieski-rower-4');
  await pressa(dir, 'restore', file, '--yes');
  await pressa(dir, 'safe', 'on');
  await pressa(dir, 'safe', 'off');
  await expect(pressa(dir, 'user:password', 'boss', '--password', 'Password123')).rejects.toThrow('łatwe');
}, 60_000);
