import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { backupFile, backupSource, createPassing, removeBackup, restoreBackup } from './archive.ts';
import { withBase } from './base.ts';
import { dataDir } from './db.ts';
import { t } from './i18n.ts';
import { option, setOption, siteAddress } from './options.ts';

/**
 * A place for trying things out, made and thrown away from the panel. The copy is the same
 * application started once more beside the site, with its own folder and database. People of the
 * team see it under an address of the site itself, so no domain and no terminal are needed.
 */
export const COPY_PATH = '/pressa-test';
export interface CopyState {
  at: string;
  masked: boolean;
  port?: number;
  secret: string;
  error?: string;
}
interface Live {
  child: ChildProcess;
  secret: string;
  port: number;
  ready: Promise<void>;
  seen: number;
}
const store = globalThis as unknown as { __pressaCopy?: Live };
const folder = (): string => path.join(dataDir(), 'test-copy');
export const copyState = (): CopyState | null => {
  const state = option<CopyState | null>('test_copy', null);
  return state && existsSync(folder()) ? state : null;
};
// A copy ends together with the site it belongs to, also when that one is stopped by force.
if (process.env.PRESSA_COPY_SECRET && process.connected) {
  process.once('disconnect', () => process.exit(0));
  process.channel?.unref();
}
/** On a copy this secret comes with every request, so other programs on the same server cannot look inside. */
export const isLetIn = (request: Request): boolean =>
  !process.env.PRESSA_COPY_SECRET || request.headers.get('x-pressa-copy') === process.env.PRESSA_COPY_SECRET;

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
const REST = 60 * 6e4;
async function start(state: CopyState, more: Record<string, string> = {}): Promise<Live> {
  const known = store.__pressaCopy;
  if (known?.secret === state.secret) {
    known.seen = Date.now();
    await known.ready;
    return known;
  }
  if (known) await stopCopy();
  const port = await freePort();
  // Nothing of the way the site itself is started may leak into the copy, least of all its database.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(DB_|SMTP_|PRESSA_|SITE_URL$|BASE_PATH$|DATABASE)/.test(name)),
  );
  const key = process.env.APP_KEY || readFileSync(path.join(dataDir(), '.key'), 'utf8').trim();
  const child = spawn(process.execPath, [...process.execArgv, process.env.PRESSA_ENTRY || process.argv[1]], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true,
    env: {
      ...env,
      APP_KEY: key,
      DATA_DIR: folder(),
      PORT: String(port),
      HOST: '127.0.0.1',
      SITE_URL: `${siteAddress()}${COPY_PATH}`,
      SCHEDULER: 'cron',
      ASTRO_NODE_AUTOSTART: '',
      PRESSA_LISTEN: String(port),
      PRESSA_COPY_SECRET: state.secret,
      ...more,
    },
  });
  child.channel?.unref();
  child.unref();
  let said = '';
  for (const stream of [child.stdout, child.stderr])
    stream?.on('data', (data) => {
      said = (said + data).slice(-1500);
    });
  const own: Live = { child, secret: state.secret, port, seen: Date.now(), ready: Promise.resolve() };
  store.__pressaCopy = own;
  let ended = false;
  child
    .on('error', () => {
      ended = true;
    })
    .on('exit', () => {
      ended = true;
      if (store.__pressaCopy === own) store.__pressaCopy = undefined;
    });
  own.ready = (async () => {
    for (const end = Date.now() + (more.PRESSA_COPY_FROM ? 20 : 3) * 6e4; Date.now() < end && !ended;) {
      if (
        await fetch(`http://127.0.0.1:${port}/pressa/health`, {
          headers: { 'x-pressa-copy': state.secret },
          signal: AbortSignal.timeout(20_000),
        }).then(
          (answer) => answer.ok,
          () => false,
        )
      )
        return;
      await new Promise((resolve) => {
        setTimeout(resolve, 400);
      });
    }
    child.kill();
    throw new Error(
      t('Kopia się nie uruchomiła. {reason}', {
        reason:
          said
            .split('\n')
            .filter((line) => /error/i.test(line))
            .at(-1)
            ?.trim()
            .slice(0, 300) ?? '',
      }),
    );
  })();
  const watch = setInterval(() => {
    if (ended) return clearInterval(watch);
    if (Date.now() - own.seen > REST || option<CopyState | null>('test_copy', null)?.secret !== own.secret) child.kill();
  }, 60_000);
  watch.unref();
  await own.ready;
  return own;
}
export async function stopCopy(): Promise<void> {
  const known = store.__pressaCopy;
  store.__pressaCopy = undefined;
  if (!known || known.child.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    known.child.once('exit', () => resolve());
    setTimeout(resolve, 8000).unref();
    known.child.kill();
  });
}
const filesIn = (dir: string, base = ''): string[] =>
  readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((item) => {
    const name = path.join(base, item.name);
    return item.isDirectory() ? filesIn(dir, name) : item.isFile() ? [name] : [];
  });
/** Makes the copy anew. `masked` hides customers in it. */
export async function makeCopy(masked: boolean, tell: (text: string) => void = () => undefined): Promise<void> {
  await dropCopy();
  const secret = randomBytes(24).toString('base64url');
  tell(t('Zapisuję bazę danych.'));
  const archive = await createPassing([]);
  try {
    mkdirSync(folder(), { recursive: true, mode: 0o700 });
    const uploads = dataDir('uploads');
    const files = filesIn(uploads);
    for (const [index, name] of files.entries()) {
      const target = path.join(folder(), 'uploads', name);
      mkdirSync(path.dirname(target), { recursive: true });
      // Some disks can share the content until one of the files changes, which costs no room at all.
      await copyFile(path.join(uploads, name), target, constants.COPYFILE_FICLONE);
      if (index % 200 === 0) tell(t('Kopiuję pliki: {done} z {total}.', { done: index, total: files.length }));
    }
    for (const name of ['packages'])
      if (existsSync(path.join(dataDir(), name)))
        for (const file of filesIn(path.join(dataDir(), name))) {
          const target = path.join(folder(), name, file);
          mkdirSync(path.dirname(target), { recursive: true });
          await copyFile(path.join(dataDir(), name, file), target);
        }
    const state: CopyState = { at: new Date().toISOString(), masked, secret };
    await setOption('test_copy', state);
    tell(t('Uruchamiam kopię.'));
    await start(state, { PRESSA_COPY_FROM: backupFile(archive), ...(masked ? { PRESSA_COPY_MASK: '1' } : {}) });
  } catch (error) {
    await dropCopy();
    throw error;
  } finally {
    removeBackup(archive);
  }
}
export async function dropCopy(): Promise<void> {
  await stopCopy();
  rmSync(folder(), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  await setOption('test_copy', null);
}
/** Asks the copy for something the panel of the site needs, such as an archive of it. */
export async function askCopy(what: string, body?: unknown): Promise<Record<string, any>> {
  const state = copyState();
  if (!state) throw new Error('Nie ma kopii testowej.');
  const { port } = await start(state);
  const answer = await fetch(`http://127.0.0.1:${port}/pressa/copy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-pressa-copy': state.secret },
    body: JSON.stringify({ do: what, ...(body === undefined ? {} : { body }) }),
    signal: AbortSignal.timeout(30 * 6e4),
  });
  const data = (await answer.json().catch(() => ({}))) as Record<string, any>;
  if (!answer.ok) throw new Error(data.error || t('Kopia nie odpowiada.'));
  return data;
}
/** Brings content, looks and settings of the copy to the site. What came in on the site in the meantime stays. */
export async function bringCopy(tell: (text: string) => void = () => undefined): Promise<void> {
  tell(t('Kopia testowa zapisuje swój stan.'));
  const { name } = await askCopy('backup');
  if (!/^pressa-[\w-]+\.tar\.gz$/.test(String(name))) throw new Error('Kopia nie odpowiada.');
  tell(t('Łączę zmiany z danymi strony.'));
  const kept = option('test_copy', null);
  await restoreBackup(backupSource(path.join(folder(), 'backups', name)));
  await setOption('test_copy', kept);
  rmSync(path.join(folder(), 'backups', name), { force: true });
}
/** Size of the copy on the disk, in bytes. */
export const copyWeight = (): number =>
  existsSync(folder())
    ? filesIn(folder()).reduce((sum, name) => sum + (statSync(path.join(folder(), name), { throwIfNoEntry: false })?.size ?? 0), 0)
    : 0;

const PREFIX = 'test_';
/** Hands a request over to the copy and brings its answer back. Cookies of the copy have names of their own, so signing in there changes nothing here. */
export async function visitCopy(request: Request, url: URL): Promise<Response> {
  const state = copyState();
  if (!state) return new Response(null, { status: 404 });
  const { port } = await start(state);
  const headers = new Headers(request.headers);
  for (const name of [
    'host',
    'connection',
    'content-length',
    'accept-encoding',
    'x-pressa-base',
    'x-pressa-copy',
    'transfer-encoding',
    'expect',
  ])
    headers.delete(name);
  const cookies = (request.headers.get('cookie') ?? '')
    .split(/;\s*/)
    .filter((item) => item.startsWith(PREFIX))
    .map((item) => item.slice(PREFIX.length))
    .join('; ');
  if (cookies) headers.set('cookie', cookies);
  else headers.delete('cookie');
  headers.set('x-pressa-base', COPY_PATH);
  headers.set('x-pressa-copy', state.secret);
  const target = `http://127.0.0.1:${port}${url.pathname.slice(COPY_PATH.length) || '/'}${url.search}`;
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : request.body;
  // A copy that hangs must not hold those who look at it; what it has begun to say may take as long as it needs.
  const patience = new AbortController();
  const timer = setTimeout(() => patience.abort(new Error('Kopia nie odpowiedziała na czas.')), 120_000);
  const answer = await fetch(target, {
    method: request.method,
    headers,
    body,
    redirect: 'manual',
    signal: patience.signal,
    ...(body ? { duplex: 'half' } : {}),
  } as RequestInit).finally(() => clearTimeout(timer));
  const out = new Headers();
  answer.headers.forEach((value, name) => {
    if (
      !['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'strict-transport-security'].includes(name)
    )
      out.append(name, name === 'location' ? withBase(COPY_PATH, value) : value);
  });
  for (const line of answer.headers.getSetCookie())
    out.append(
      'set-cookie',
      `${PREFIX}${line.replace(/;\s*path=(\/[^;]*)/i, (_, place: string) => `; Path=${place === '/' ? COPY_PATH : withBase(COPY_PATH, place)}`)}`,
    );
  out.set('x-robots-tag', 'noindex, nofollow');
  out.set('cache-control', 'private, no-store');
  return new Response([204, 304].includes(answer.status) || request.method === 'HEAD' ? null : answer.body, {
    status: answer.status,
    headers: out,
  });
}
