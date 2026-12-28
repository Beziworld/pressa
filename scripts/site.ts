import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';

/** Asks once more when the server has closed a connection kept open just as it was used again, which says nothing of the server. */
export async function reach(address: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(address, init);
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code !== 'ECONNRESET') throw error;
    return fetch(address, init);
  }
}
export interface Site {
  /** Address of the site, without a slash at the end. */ base: string;
  login: string;
  password: string;
  /** Where the site keeps its data. */ folder: string;
  /** Number of the process of the server. */ pid: number;
  /** What the server has written to its log. */ said: () => string;
  /** Whether the process still lives. */ lives: () => boolean;
  stop: () => void;
}
/** What the installer has to know about a database on a server. */
export const onServer = (server: URL, prefix: string): string[] => {
  const postgres = server.protocol.startsWith('postgres');
  return [
    '--driver',
    postgres ? 'postgres' : 'mysql',
    '--db-host',
    server.hostname,
    '--db-port',
    server.port || (postgres ? '5432' : '3306'),
    '--db-name',
    server.pathname.slice(1) || (postgres ? 'postgres' : 'pressa_checks'),
    '--db-user',
    decodeURIComponent(server.username),
    '--db-password',
    decodeURIComponent(server.password),
    '--db-prefix',
    prefix,
  ];
};
/** Starts the built application on an empty folder of its own, for checks that meet it the way people do. */
export async function startSite(
  name: string,
  { database = ['--driver', 'sqlite'], env: more = {} }: { database?: string[]; env?: Record<string, string> } = {},
): Promise<Site> {
  const folder = path.resolve('.bench', name);
  const [login, password] = ['boss', `${name}-password-long`];
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  mkdirSync(folder, { recursive: true });
  const port = await new Promise<number>((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port: found } = server.address() as AddressInfo;
      server.close(() => resolve(found));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATA_DIR: folder, SITE_URL: base, HOST: '127.0.0.1', PORT: String(port), ...more };
  // Awaited, because the door to the database may stand in this very process.
  const install = await new Promise<{ status: number | null; text: string }>((resolve) => {
    const task = spawn(
      process.execPath,
      [
        '--no-warnings',
        'scripts/cli.ts',
        'install',
        ...database,
        '--title',
        'Pressa',
        '--login',
        login,
        '--email',
        'boss@example.com',
        '--password',
        password,
      ],
      { env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let text = '';
    for (const stream of [task.stdout, task.stderr])
      stream.on('data', (data) => {
        text += data;
      });
    task.once('close', (status) => resolve({ status, text }));
  });
  if (install.status !== 0) throw new Error(install.text);
  const child = spawn(process.execPath, ['--no-warnings', 'dist/server/entry.mjs'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '';
  child.stderr.on('data', (data) => {
    said += data;
  });
  process.on('exit', () => child.kill('SIGKILL'));
  for (let turn = 0; ; turn++) {
    if (
      await fetch(`${base}/pressa/health`).then(
        (answer) => answer.ok,
        () => false,
      )
    )
      break;
    if (turn > 120) throw new Error('The server has not started.');
    await new Promise((next) => {
      setTimeout(next, 250);
    });
  }
  return {
    base,
    login,
    password,
    folder,
    pid: child.pid!,
    said: () => said,
    lives: () => child.exitCode === null && child.signalCode === null,
    stop: () => {
      child.kill('SIGKILL');
    },
  };
}
