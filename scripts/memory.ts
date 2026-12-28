import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Checks that the application fits in the memory of a small server while people read the site,
 * search, work in the panel and add large pictures:
 *
 *   npm run build && node scripts/memory.ts --limit 256
 */
const LIMIT = Number(process.argv[process.argv.indexOf('--limit') + 1]) || 256;
const folder = path.resolve('.bench', 'memory');
const PASSWORD = 'memory-password-long';
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
const env = { ...process.env, DATA_DIR: folder, APP_KEY: 'memory' };
const install = spawnSync(
  process.execPath,
  [
    '--no-warnings',
    'scripts/cli.ts',
    'install',
    '--driver',
    'sqlite',
    '--title',
    'Memory',
    '--login',
    'boss',
    '--email',
    'boss@example.com',
    '--password',
    PASSWORD,
  ],
  { env, encoding: 'utf8' },
);
if (install.status !== 0) throw new Error(install.stderr || install.stdout);
const port = await new Promise<number>((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port: found } = server.address() as AddressInfo;
    server.close(() => resolve(found));
  });
});
const base = `http://127.0.0.1:${port}`;
const child = spawn(
  process.execPath,
  ['--no-warnings', '--max-old-space-size=128', '--max-semi-space-size=2', '--optimize-for-size', 'dist/server/entry.mjs'],
  {
    env: {
      ...env,
      HOST: '127.0.0.1',
      PORT: String(port),
      SITE_URL: base,
      UV_THREADPOOL_SIZE: '2',
      MALLOC_ARENA_MAX: '1',
      MALLOC_MMAP_THRESHOLD_: '65536',
      MALLOC_TRIM_THRESHOLD_: '65536',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  },
);
process.on('exit', () => child.kill('SIGKILL'));
/** Memory of the process in the computer, in megabytes. Linux remembers the highest value by itself. */
const highest = (): number =>
  process.platform === 'win32' ? 0 : Number(/^VmHWM:\s+(\d+)/m.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) / 1024;
const used = (): number =>
  process.platform === 'win32'
    ? Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${child.pid}).WorkingSet64`], { encoding: 'utf8' })) /
      1048576
    : Number(/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1]) / 1024;
const BROWSER = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36',
  'Accept-Language': 'en',
};
for (let turn = 0; ; turn++) {
  if (
    await fetch(`${base}/pressa/health`).then(
      (answer) => answer.ok,
      () => false,
    )
  )
    break;
  if (turn > 120) throw new Error('The server has not started');
  await new Promise((resolve) => {
    setTimeout(resolve, 250);
  });
}
const signed = await fetch(`${base}/admin/login`, {
  method: 'POST',
  redirect: 'manual',
  headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ _action: 'login', login: 'boss', password: PASSWORD }),
});
const cookie =
  signed.headers
    .getSetCookie()
    .map((item) => item.split(';')[0])
    .find((item) => item.startsWith('pressa_session=')) ?? '';

let peak = used();
const report = (what: string): void => {
  const now = used();
  peak = Math.max(peak, now);
  console.log(`${what.padEnd(34)}${now.toFixed(0).padStart(5)} MB`);
};
report('after the start');
const read = async (address: string, headers: Record<string, string> = {}): Promise<void> => {
  const answer = await fetch(base + address, { headers: { ...BROWSER, ...headers } });
  await answer.arrayBuffer();
  if (answer.status >= 500) throw new Error(`${address}: ${answer.status}`);
};
for (let turn = 0; turn < 40; turn++)
  await Promise.all([read('/'), read(`/?p=${turn}`), read(`/szukaj/?q=slowo${turn}`), read('/sitemap.xml'), read('/feed')]);
report('200 pages for visitors');
for (let turn = 0; turn < 15; turn++)
  await Promise.all(
    ['/admin', '/admin/content/post', '/admin/media', '/admin/plugins', '/admin/content/post/new', '/admin/settings/general'].map(
      (address) => read(address, { cookie }),
    ),
  );
report('90 screens of the panel');
for (let turn = 0; turn < 4; turn++) {
  const picture = await sharp({
    create: {
      width: 4000,
      height: 3000,
      channels: 3,
      background: { r: 40 * turn, g: 120, b: 200 },
      noise: { type: 'gaussian', mean: 120, sigma: 40 },
    },
  })
    .jpeg({ quality: 88 })
    .toBuffer();
  const body = new FormData();
  body.set('file', new Blob([new Uint8Array(picture)], { type: 'image/jpeg' }), `photo-${turn}.jpg`);
  const answer = await fetch(`${base}/admin/api/media`, { method: 'POST', headers: { cookie, Origin: base }, body });
  if (!answer.ok) throw new Error(`A picture was refused: ${await answer.text()}`);
  report(`picture ${turn + 1} of 12 megapixels`);
}
for (let turn = 0; turn < 20; turn++) {
  await new Promise((resolve) => {
    setTimeout(resolve, 500);
  });
  peak = Math.max(peak, used());
}
report('ten seconds later');
peak = Math.max(peak, highest());
console.log(`peak ${peak.toFixed(0)} MB of ${LIMIT} MB`);
process.exit(peak > LIMIT ? 1 : 0);
