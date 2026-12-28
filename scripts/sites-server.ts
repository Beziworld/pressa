import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, request as ask, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, createServer as createNet } from 'node:net';
import path from 'node:path';

/**
 * Several sites from one copy of the application. Each has its own folder with data, its own
 * database and its own process, so a fault, a plugin or a leak of one never reaches another. This
 * process only passes requests on, by the name of the host, and starts sites when they are needed.
 */
export interface SiteEntry {
  name: string;
  domains: string[];
  url: string;
  /** Additional variables, such as an address of a mail server. */ env?: Record<string, string>;
}
export interface SitesFile {
  sites: SiteEntry[];
  /** Minutes without a visit after which a site is put to sleep; 0 keeps all awake. */ sleep?: number;
}
export const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const listFile = (root: string): string => path.join(root, 'sites.json');
export const siteFolder = (root: string, name: string): string => path.join(root, name);
export function readSites(root: string): SitesFile {
  return existsSync(listFile(root)) ? (JSON.parse(readFileSync(listFile(root), 'utf8')) as SitesFile) : { sites: [] };
}
export function writeSites(root: string, data: SitesFile): void {
  mkdirSync(root, { recursive: true });
  // Written beside and moved into place, so a running server never reads half of a list.
  writeFileSync(`${listFile(root)}.part`, `${JSON.stringify(data, null, 2)}\n`);
  renameSync(`${listFile(root)}.part`, listFile(root));
}
export const hostOf = (value: string | undefined): string => (value ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
export function checkEntry(data: SitesFile, entry: SiteEntry): void {
  if (!NAME.test(entry.name)) throw new Error('Nazwa witryny to małe litery, cyfry i myślniki.');
  if (data.sites.some((site) => site.name === entry.name)) throw new Error('Witryna o tej nazwie już jest.');
  if (!entry.domains.length || entry.domains.some((domain) => !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(domain)))
    throw new Error('Podaj domenę, na przykład --domain example.com');
  const taken = data.sites.find((site) => site.domains.some((domain) => entry.domains.includes(domain)));
  if (taken) throw new Error(`Tę domenę ma już witryna ${taken.name}.`);
}

interface Running {
  child: ChildProcess;
  port: number;
  ready: Promise<void>;
  seen: number;
  open: number;
}
export interface SitesOptions {
  root: string;
  port: number;
  host?: string;
  entry?: string;
  /** First of the ports used inside; each site takes the next free one. */ inside?: number;
  quiet?: boolean;
}
export interface SitesServer {
  server: Server;
  running: Map<string, Running>;
  stop: () => Promise<void>;
}
const free = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket
      .once('connect', () => {
        socket.destroy();
        resolve(false);
      })
      .once('error', () => resolve(true));
  });
/** Whether a process can listen here. A connection that goes out may hold the port too, and only listening shows that. */
const vacant = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const trial = createNet();
    trial.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => trial.close(() => resolve(true)));
  });
/** Ends a site together with this process, also when this one is killed and cannot say goodbye. */
const FOLLOW = `data:text/javascript,${encodeURIComponent("process.channel?.unref(); process.on('disconnect', () => process.exit(0));")}`;
const ended = (child: ChildProcess, patience: number): Promise<void> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const timer = setTimeout(resolve, patience);
    child.once('exit', () => {
      clearTimeout(timer);
      setImmediate(resolve);
    });
  });
const pause = (time: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, time));

export async function serveSites({
  root,
  port,
  host = '0.0.0.0',
  entry = path.resolve('dist/server/entry.mjs'),
  inside = 41_000,
  quiet = false,
}: SitesOptions): Promise<SitesServer> {
  const running = new Map<string, Running>();
  const say = (text: string): void => {
    if (!quiet) console.log(`[sites] ${text}`);
  };
  let next = inside;
  let closing = false;
  let data = readSites(root);
  /** The list is read again for each unknown host and once a minute, so a site added by hand works without a restart. */
  const find = (name: string): SiteEntry | undefined => data.sites.find((site) => site.domains.includes(name));
  async function start(site: SiteEntry): Promise<Running> {
    const known = running.get(site.name);
    if (known) return known;
    let settle!: { resolve: () => void; reject: (error: Error) => void };
    const ready = new Promise<void>((resolve, reject) => {
      settle = { resolve, reject };
    });
    ready.catch(() => undefined);
    const own: Running = { child: null as unknown as ChildProcess, port: 0, ready, seen: Date.now(), open: 0 };
    // Noted before anything is awaited, so two visits at one moment start one process.
    running.set(site.name, own);
    do own.port = next++;
    while (!(await vacant(own.port)));
    const { APP_KEY: _, DATA_DIR: __, SITE_URL: ___, DB_HOST: ____, ...shared } = process.env;
    own.child = spawn(process.execPath, ['--no-warnings', '--import', FOLLOW, entry], {
      stdio: ['ignore', quiet ? 'ignore' : 'inherit', quiet ? 'ignore' : 'inherit', 'ipc'],
      env: {
        ...shared,
        ...site.env,
        DATA_DIR: siteFolder(path.resolve(root), site.name),
        HOST: '127.0.0.1',
        PORT: String(own.port),
        SITE_URL: site.url,
        TRUST_PROXY: '1',
      },
    });
    own.child.on('exit', (code) => {
      if (running.get(site.name) === own) running.delete(site.name);
      settle.reject(new Error('stopped'));
      if (!closing && code) say(`${site.name}: proces zakończył się kodem ${code}`);
    });
    void (async () => {
      for (let attempt = 0; attempt < 240; attempt++) {
        if (own.child.exitCode !== null) return;
        if (!(await free(own.port))) {
          say(`${site.name}: działa`);
          return settle.resolve();
        }
        await pause(125);
      }
      settle.reject(new Error('timeout'));
      own.child.kill();
    })();
    return own;
  }
  const refuse = (response: ServerResponse, status: number, text: string): void => {
    if (!response.headersSent)
      response.writeHead(status, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        ...(status === 503 ? { 'retry-after': '10' } : {}),
      });
    response.end(text);
  };
  async function pass(incoming: IncomingMessage, response: ServerResponse, again = false): Promise<void> {
    const name = hostOf(incoming.headers.host);
    let site = find(name);
    if (!site) {
      data = readSites(root);
      site = find(name);
    }
    if (!site) return refuse(response, 404, 'Nie ma tu takiej witryny.');
    const target = await start(site);
    target.seen = Date.now();
    target.open++;
    response.on('close', () => {
      target.open--;
      target.seen = Date.now();
    });
    // Somebody may take the port just before the process does. Nothing has been read yet, so the visit starts it once more on the next one.
    try {
      await target.ready;
    } catch {
      return again || closing ? refuse(response, 503, 'Witryna zaraz wróci.') : pass(incoming, response, true);
    }
    // The address of the visitor comes from the connection, unless a proxy in front of this one is trusted.
    const before = process.env.TRUST_PROXY === '1' ? incoming.headers['x-forwarded-for'] : undefined;
    const secure = process.env.TRUST_PROXY === '1' && incoming.headers['x-forwarded-proto'];
    const outgoing = ask(
      {
        host: '127.0.0.1',
        port: target.port,
        method: incoming.method,
        path: incoming.url,
        headers: {
          ...incoming.headers,
          'x-forwarded-for': [before, before ? undefined : incoming.socket.remoteAddress].flat().filter(Boolean).join(', '),
          'x-forwarded-proto': secure || new URL(site.url).protocol.replace(':', ''),
        },
      },
      (answer) => {
        response.writeHead(
          answer.statusCode ?? 502,
          answer.statusMessage,
          answer.rawHeaders.length ? pairs(answer.rawHeaders) : answer.headers,
        );
        answer.pipe(response);
        answer.on('error', () => response.destroy());
      },
    );
    outgoing.on('error', (error: NodeJS.ErrnoException) => {
      // A process that has just ended refuses the connection before its end is noticed. Nothing has been read yet, so the visit starts it anew.
      if (error.code === 'ECONNREFUSED' && !again && !response.headersSent && ['GET', 'HEAD'].includes(incoming.method ?? '')) {
        if (running.get(site.name) === target) running.delete(site.name);
        target.child.kill();
        return void pass(incoming, response, true).catch(() => refuse(response, 503, 'Witryna zaraz wróci.'));
      }
      // A connection kept from an earlier visit may be closed by the site at the very moment it is used again.
      if (
        outgoing.reusedSocket &&
        error.code === 'ECONNRESET' &&
        !again &&
        !response.headersSent &&
        target.child.exitCode === null &&
        ['GET', 'HEAD'].includes(incoming.method ?? '')
      )
        return void pass(incoming, response, true).catch(() => refuse(response, 503, 'Witryna zaraz wróci.'));
      // The end of a process may be noticed a moment after its connections break. The answer waits for it, so the next visit already starts a new one.
      void ended(target.child, 1000).then(() => refuse(response, 503, 'Witryna zaraz wróci.'));
    });
    response.on('close', () => outgoing.destroy());
    incoming.pipe(outgoing);
  }
  const server = createServer(
    (incoming, response) => void pass(incoming, response).catch(() => refuse(response, 500, 'Błąd serwera witryn.')),
  );
  /** Without this a site that sleeps would never publish what was planned for a date. */
  const WAKE = 15;
  let minute = 0;
  const timer = setInterval(() => {
    data = readSites(root);
    minute++;
    const names = new Set(data.sites.map((site) => site.name));
    for (const [name, site] of running)
      if (!names.has(name)) site.child?.kill();
      else if (data.sleep && !site.open && Date.now() - site.seen > data.sleep * 6e4) {
        say(`${name}: śpi`);
        site.child?.kill();
      }
    for (const site of data.sites) if (!data.sleep || minute % WAKE === 0) void start(site).catch(() => undefined);
  }, 60_000);
  timer.unref();
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  if (!data.sleep) for (const site of data.sites) void start(site);
  return {
    server,
    running,
    stop: async () => {
      closing = true;
      clearInterval(timer);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await Promise.all(
        [...running.values()].map(
          (site) =>
            new Promise<void>((resolve) => {
              if (!site.child || site.child.exitCode !== null || site.child.signalCode) return resolve();
              site.child.once('exit', () => resolve());
              site.child.kill();
            }),
        ),
      );
    },
  };
}
/** Repeated headers, such as several cookies, stay separate lines. */
function pairs(raw: string[]): Record<string, string | string[]> {
  const found: Record<string, string[]> = {};
  for (let at = 0; at < raw.length; at += 2)
    if (!/^(connection|keep-alive|transfer-encoding)$/i.test(raw[at])) (found[raw[at]] ??= []).push(raw[at + 1]);
  return Object.fromEntries(Object.entries(found).map(([name, values]) => [name, values.length > 1 ? values : values[0]]));
}
