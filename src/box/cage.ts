import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmodSync, chownSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { constants, setPriority } from 'node:os';
import path from 'node:path';

/**
 * How the process of a packaged plugin is closed in. The permission model of Node is always on;
 * around it stands the strongest wall this server allows, and which one that is comes from a trial
 * and not from the name of the system.
 */
export type Cage = 'container' | 'bwrap' | 'unshare' | 'node';
export interface CageReport {
  cage: Cage;
  /** `system`: the system itself closes the network. `node`: Node does. `basic`: only the code of the runner does. */
  level: 'system' | 'node' | 'basic';
  /** What a hostile program could not reach in the trial. */
  network: boolean;
  files: boolean;
  programs: boolean;
  /** Whether the system also holds the memory and the processor of a plugin. */ limits: boolean;
  node: string;
}
export interface Launch {
  place: string;
  program: string;
  entry: string;
  memory: number;
  /** Opens the network on the side of Node, so that a trial meets the wall of the system alone. */ trial?: boolean;
  /** Another account of the system, given by a host that may change it. */ user?: number;
}
/** Megabytes Node needs besides the memory of the plugin. */
export const ROOM = 160;
/** The part of a child process that a plugin is worked with, also when the process is in another container. */
export interface Line extends EventEmitter {
  readonly pid?: number;
  readonly connected: boolean;
  readonly exitCode: number | null;
  readonly signalCode?: NodeJS.Signals | null;
  stdout?: NodeJS.ReadableStream | null;
  stderr?: NodeJS.ReadableStream | null;
  send(message: any, done?: (error: Error | null) => void): boolean;
  kill(signal?: NodeJS.Signals): boolean;
  ref(): void;
  unref(): void;
}

const SYSTEM = [
  '/usr',
  '/lib',
  '/lib64',
  '/lib32',
  '/bin',
  '/sbin',
  '/etc/ld.so.cache',
  '/etc/ld.so.conf',
  '/etc/ld.so.conf.d',
  '/etc/localtime',
];
const wall = (cage: Cage, { place, program }: Launch): string[] => {
  if (cage === 'unshare') return ['unshare', '--user', '--map-root-user', '--net', '--ipc', '--uts', '--'];
  if (cage !== 'bwrap') return [];
  const node = realpathSync(process.execPath);
  return [
    'bwrap',
    '--unshare-user',
    '--unshare-net',
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--die-with-parent',
    '--new-session',
    ...SYSTEM.flatMap((name) => ['--ro-bind-try', name, name]),
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--tmpfs',
    '/tmp',
    ...[node, place, program].flatMap((name) => ['--ro-bind', name, name]),
    '--chdir',
    path.dirname(program),
    '--',
  ];
};
const store = globalThis as unknown as { __pressaCage?: Promise<CageReport>; __pressaScope?: boolean };
/** Names of variables that lead to the manager of services of the account. */
const MANAGER = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];
const manager = (): Record<string, string> =>
  Object.fromEntries(MANAGER.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : [])));
const scope = (memory: number): string[] => [
  'systemd-run',
  '--user',
  '--scope',
  '--quiet',
  '--collect',
  `--property=MemoryMax=${memory}M`,
  '--property=MemorySwapMax=0',
  '--property=CPUQuota=100%',
  '--property=TasksMax=64',
  '--',
];
/** Whether systemd takes orders from this account, which lets it hold the memory and the processor of a plugin. */
function canLimit(): boolean {
  if (process.platform !== 'linux' || !existsSync('/run/systemd/system')) return false;
  const [file, ...args] = [...scope(64), 'true'];
  return (store.__pressaScope ??=
    spawnSync(file, args, { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...manager() }, stdio: 'ignore', timeout: 4000 }).status ===
    0);
}
/** Starts a plugin inside of a wall. */
export function launch(cage: Cage, what: Launch): Line {
  if (cage === 'container') return new FarLine(process.env.PLUGIN_HOST!, what);
  const limited = canLimit();
  const [file, ...args] = [
    ...(limited ? [...scope(what.memory + ROOM), 'env', ...MANAGER.map((name) => `--unset=${name}`)] : []),
    ...wall(cage, what),
    cage === 'bwrap' ? realpathSync(process.execPath) : process.execPath,
    '--permission',
    `--allow-fs-read=${what.place}${path.sep}*`,
    `--allow-fs-read=${what.program}`,
    `--max-old-space-size=${what.memory}`,
    ...(what.trial && process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : []),
    '--no-warnings',
    '--no-addons',
    what.program,
    what.entry,
  ];
  const child = spawn(file, args, {
    // Windows does not let a folder go while a process stands in it, so the plugin stands elsewhere.
    cwd: path.dirname(what.program),
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    serialization: 'json',
    windowsHide: true,
    env: {
      ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
      ...(cage === 'node' && !limited ? {} : { PATH: process.env.PATH ?? '/usr/bin:/bin' }),
      ...(limited ? manager() : {}),
    },
    ...(what.user ? { uid: what.user, gid: what.user } : {}),
  });
  // Visitors come first: a plugin that counts something for long gives way to the site.
  if (child.pid)
    try {
      setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      /* The process has ended already or the system does not allow it. */
    }
  (child.channel as { unref?: () => void } | null)?.unref?.();
  return child as ChildProcess as Line;
}
/** Seconds of the processor a process and everything started by it have used; null where the system does not say. */
export function effortOf(pid: number): number | null {
  try {
    const parts = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim();
    return (
      (Number(parts[11]) + Number(parts[12])) / 100 +
      (children ? children.split(/\s+/).reduce((sum, one) => sum + (effortOf(Number(one)) ?? 0), 0) : 0)
    );
  } catch {
    return null;
  }
}
/** Megabytes a process and everything started by it hold; null where the system does not say. */
export function weightOf(pid: number): number | null {
  try {
    const own = Number(/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) / 1024;
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim();
    return own + (children ? children.split(/\s+/).reduce((sum, one) => sum + (weightOf(Number(one)) ?? 0), 0) : 0);
  } catch {
    return null;
  }
}

/** A plugin in the container for plugins, reached through a socket on a shared volume. Messages are lines of JSON. */
class FarLine extends EventEmitter implements Line {
  connected = true;
  exitCode: number | null = null;
  private readonly socket: Socket;
  constructor(address: string, what: Launch) {
    super();
    this.socket = connect(address);
    this.socket.write(`${JSON.stringify(what)}\n`);
    readLines(this.socket, (message) => {
      if (message.log !== undefined && message.far) this.emit('message', { log: message.log });
      else this.emit('message', message);
    });
    this.socket.on('error', (error) => {
      if (this.exitCode === null) this.emit('error', error);
    });
    this.socket.on('close', () => {
      this.connected = false;
      this.exitCode ??= 1;
      this.emit('exit');
    });
  }
  send(message: any, done?: (error: Error | null) => void): boolean {
    return this.socket.write(`${JSON.stringify(message)}\n`, (error) => done?.(error ?? null));
  }
  /** The other side stops the process as soon as the connection is gone. */
  kill(): boolean {
    this.socket.destroy();
    return true;
  }
  ref(): void {
    this.socket.ref();
  }
  unref(): void {
    this.socket.unref();
  }
}
const LONGEST = 32 * 1048576;
function readLines(socket: Socket, take: (message: any) => void): void {
  let rest = '';
  socket.setEncoding('utf8');
  socket.on('data', (data) => {
    rest += data;
    if (rest.length > LONGEST) return void socket.destroy();
    let end = rest.indexOf('\n');
    while (end >= 0) {
      try {
        take(JSON.parse(rest.slice(0, end)));
      } catch {
        return void socket.destroy();
      }
      rest = rest.slice(end + 1);
      end = rest.indexOf('\n');
    }
  });
}
/** The program of the container for plugins. It starts only files from the folder of packages. */
export function hostPlugins(address: string, folder: string, owner = 1000): ReturnType<typeof createServer> {
  const home = `${realpathSync(folder)}${path.sep}`;
  // Windows has pipes in place of files.
  const isFile = !address.startsWith('\\\\');
  if (isFile) rmSync(address, { force: true });
  return createServer((socket) => {
    let child: Line | null = null;
    socket.on('error', () => undefined);
    socket.on('close', () => child?.kill('SIGKILL'));
    readLines(socket, (message) => {
      if (child) return void (child.connected && child.send(message));
      const { place, program, entry, memory, trial } = message as Launch;
      if (![place, program].every((name) => typeof name === 'string' && existsSync(name) && realpathSync(name).startsWith(home)))
        return void socket.destroy();
      // Each plugin gets an account of its own, so none can touch the socket or the process of another.
      const user = process.getuid?.() === 0 ? 20_000 + (createHash('sha256').update(place).digest().readUInt32BE() % 20_000) : undefined;
      child = launch('node', { place, program, entry: String(entry), memory: Math.min(512, Number(memory) || 128), trial: !!trial, user });
      child.on('message', (said) => socket.write(`${JSON.stringify(said)}\n`));
      for (const stream of [child.stdout, child.stderr])
        stream?.on('data', (data) => socket.write(`${JSON.stringify({ far: 1, log: String(data).trimEnd() })}\n`));
      child.on('error', () => socket.destroy());
      child.on('exit', () => socket.end());
    });
  }).listen(address, () => {
    // Only the account of the site may give orders.
    if (isFile) chmodSync(address, 0o600);
    if (isFile && process.getuid?.() === 0) chownSync(address, owner, owner);
  });
}

/** A program that tries what a hostile plugin would, with none of the locks that live in JavaScript. */
const PROBE = String.raw`
import { readFileSync } from 'node:fs';
const [port, secret] = JSON.parse(Buffer.from(decodeURIComponent(process.argv[2].split('#')[1]), 'base64').toString());
const net = async () => { const { connect } = await import('node:net'); return new Promise((done) => { try { const line = connect(port, '127.0.0.1', () => { line.destroy(); done(true); }); line.on('error', () => done(false)); setTimeout(() => done(false), 1500); } catch { done(false); } }); };
const file = () => { try { readFileSync(secret); return true; } catch { return false; } };
const start = async () => { try { const { spawnSync } = await import('node:child_process'); return !spawnSync(process.execPath, ['-v']).error; } catch { return false; } };
process.on('message', () => {});
process.send({ reached: { network: await net().catch(() => false), files: file(), programs: await start() } }, () => process.exit(0));
`;
async function probe(cage: Cage, runners: string): Promise<CageReport | null> {
  mkdirSync(runners, { recursive: true });
  const work = path.join(realpathSync(runners), `probe-${randomUUID()}`);
  mkdirSync(path.join(work, 'own'), { recursive: true });
  writeFileSync(path.join(work, 'secret.txt'), 'secret');
  const program = path.join(work, 'own', 'probe.mjs');
  writeFileSync(program, PROBE);
  let server: ReturnType<typeof createServer> | undefined;
  let child: Line | undefined;
  try {
    const port = await new Promise<number>((resolve, reject) => {
      server = createServer((socket) => socket.destroy()).listen(0, '127.0.0.1', () => resolve((server!.address() as AddressInfo).port));
      server.on('error', reject);
    });
    const told = Buffer.from(JSON.stringify([port, path.join(work, 'secret.txt')])).toString('base64');
    const reached = await new Promise<{ network: boolean; files: boolean; programs: boolean }>((resolve, reject) => {
      const late = setTimeout(() => reject(new Error('late')), 6000);
      child = launch(cage, {
        place: path.join(work, 'own'),
        program,
        entry: `probe#${encodeURIComponent(told)}`,
        memory: 64,
        trial: cage !== 'node',
      });
      child.on('message', (message) => {
        clearTimeout(late);
        if (message?.reached) resolve(message.reached);
      });
      child.on('error', reject);
      child.on('exit', () => {
        clearTimeout(late);
        reject(new Error('exit'));
      });
    });
    const walled = cage !== 'node' && !reached.network;
    return {
      cage,
      level: walled ? 'system' : reached.network ? 'basic' : 'node',
      network: !reached.network,
      files: !reached.files,
      programs: !reached.programs,
      limits: cage === 'container' || canLimit(),
      node: process.version,
    };
  } catch {
    return null;
  } finally {
    child?.kill('SIGKILL');
    server?.close();
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      /* Windows lets it go a moment later; the folder of runners is only for such files. */
    }
  }
}
const NONE: CageReport = {
  cage: 'node',
  level: 'basic',
  network: false,
  files: false,
  programs: false,
  limits: false,
  node: process.version,
};
/** Tries the walls from the strongest one and remembers the first that holds; the answer cannot change while the process lives. */
export const findCage = (runners: string): Promise<CageReport> =>
  (store.__pressaCage ??= search(runners).then((found) => {
    // The other container may only be starting, so a server that expects it asks again.
    if (process.env.PLUGIN_HOST && found.cage !== 'container') setTimeout(forgetCage, 30_000).unref();
    return found;
  }));
async function search(runners: string): Promise<CageReport> {
  const order: Cage[] = [
    ...(process.env.PLUGIN_HOST ? (['container'] as const) : []),
    ...(process.platform === 'linux' ? (['bwrap', 'unshare'] as const) : []),
  ];
  for (const cage of order) {
    const found = await probe(cage, runners);
    if (found?.level === 'system') return found;
  }
  return (await probe('node', runners)) ?? NONE;
}
export const forgetCage = (): void => void delete store.__pressaCage;
export const runnerName = (code: string): string => `runner-${createHash('sha256').update(code).digest('hex').slice(0, 16)}.mjs`;
