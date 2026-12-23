import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';

export interface Site { /** Address of the site, without a slash at the end. */ base: string; login: string; password: string; /** What the server has written to its log. */ said: () => string; stop: () => void }
/** Starts the built application on an empty folder of its own, for checks that meet it the way people do. */
export async function startSite(name: string): Promise<Site> {
  const folder = path.resolve('.bench', name);
  const [login, password] = ['boss', `${name}-password-long`];
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  mkdirSync(folder, { recursive: true });
  const port = await new Promise<number>((resolve) => { const server = createServer().listen(0, '127.0.0.1', () => { const { port: found } = server.address() as AddressInfo; server.close(() => resolve(found)); }); });
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: folder, SITE_URL: base, HOST: '127.0.0.1', PORT: String(port) };
  const install = spawnSync(process.execPath, ['--no-warnings', 'scripts/cli.ts', 'install', '--driver', 'sqlite', '--title', 'Pressa', '--login', login, '--email', 'boss@example.com', '--password', password], { env, encoding: 'utf8' });
  if (install.status !== 0) throw new Error(install.stderr || install.stdout);
  const child = spawn(process.execPath, ['--no-warnings', 'dist/server/entry.mjs'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  child.stderr.on('data', (data) => { said += data; });
  process.on('exit', () => child.kill('SIGKILL'));
  for (let turn = 0; ; turn++) { if (await fetch(`${base}/pressa/health`).then((answer) => answer.ok, () => false)) break; if (turn > 120) throw new Error('The server has not started.'); await new Promise((next) => { setTimeout(next, 250); }); }
  return { base, login, password, said: () => said, stop: () => { child.kill('SIGKILL'); } };
}
