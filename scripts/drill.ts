import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export interface Drill {
  read: number;
  restored: number;
  total: number;
  pages: number;
  /** Where the restored site was left, when it was asked for. */ folder: string;
}
/**
 * What happens after a server is lost, done for practice: the copy is opened, an empty installation
 * takes it in, and the time runs until visitors would see the pages again. The folder is a new one
 * and the running site is never touched.
 */
export async function drill(
  archive: AsyncIterable<Buffer>,
  {
    keep = false,
    say = () => undefined,
    entry = path.resolve('dist/server/entry.mjs'),
    place = path.resolve('.claude/drill'),
  }: { keep?: boolean; say?: (text: string) => void; entry?: string; place?: string } = {},
): Promise<Drill> {
  if (!existsSync(entry)) throw new Error('Najpierw zbuduj aplikację: npm run build.');
  const folder = path.join(place, new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-'));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const begun = performance.now();
  const passed = (): number => Math.round((performance.now() - begun) / 100) / 10;
  const file = path.join(folder, 'pressa-drill.tar.gz');
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.on('error', reject).listen(0, '127.0.0.1', () => {
      const { port: free } = server.address() as AddressInfo;
      server.close(() => resolve(free));
    });
  });
  const site = `http://127.0.0.1:${port}`;
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await pipeline(Readable.from(archive), createWriteStream(file, { mode: 0o600 }));
    const read = passed();
    say(`Kopia odczytana i odszyfrowana: ${read} s`);
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/^(DB_|SMTP_|PRESSA_|SITE_URL$|BASE_PATH$|APP_KEY$|BACKUP_|DATABASE)/.test(name)),
    );
    child = spawn(process.execPath, ['--no-warnings', entry], {
      stdio: ['ignore', 'ignore', 'inherit'],
      windowsHide: true,
      env: {
        ...env,
        DATA_DIR: path.join(folder, 'data'),
        PORT: String(port),
        HOST: '127.0.0.1',
        SITE_URL: site,
        SCHEDULER: 'cron',
        PRESSA_COPY_FROM: file,
      },
    });
    let ended = false;
    child.on('exit', () => {
      ended = true;
    });
    const open = (address: string): Promise<Response | null> =>
      fetch(address, { signal: AbortSignal.timeout(3_600_000) }).catch(() => null);
    let first: Response | null = null;
    while (!first && !ended) {
      first = await open(`${site}/`);
      if (!first)
        await new Promise((resolve) => {
          setTimeout(resolve, 200);
        });
    }
    if (!first?.ok) throw new Error('Odtworzona witryna się nie uruchomiła.');
    const restored = passed();
    say(`Baza i pliki przywrócone, strona główna działa: ${restored} s`);
    const links = [
      ...new Set(
        [...(await first.text()).matchAll(/<a\b[^>]*\shref="(\/[^"#?]*|http:\/\/127\.0\.0\.1:\d+\/[^"#?]*)"/g)].map(
          (match) => new URL(match[1], site).href,
        ),
      ),
    ]
      .filter((address) => address.startsWith(site) && !address.includes('/admin'))
      .slice(0, 20);
    for (const address of links) {
      const answer = await open(address);
      if (!answer?.ok) throw new Error(`Strona ${new URL(address).pathname} nie działa po odtworzeniu.`);
      await answer.body?.cancel();
    }
    return { read, restored, total: passed(), pages: links.length + 1, folder: keep ? path.join(folder, 'data') : '' };
  } finally {
    if (child && child.exitCode === null) {
      const gone = new Promise((resolve) => {
        child!.once('exit', resolve);
        setTimeout(resolve, 5000).unref();
      });
      child.kill();
      await gone;
    }
    rmSync(file, { force: true });
    if (!keep) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
