import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import path from 'node:path';
import { backupFile, createPassing, removeBackup } from './archive.ts';
import { t } from './i18n.ts';
import { siteAddress } from './options.ts';
import { permalink, queryPosts } from './posts.ts';
import { contentTypes } from './types.ts';

/** How a page of the site looks in the version on trial, next to the way it looks now. */
export interface PageTrial {
  path: string;
  state: 'same' | 'changed' | 'broken' | 'unknown';
  notes: string[];
}
export interface Trial {
  version: string;
  at: string;
  pages: PageTrial[];
  error: string;
}
interface Look {
  status: number;
  title: string;
  words: string[];
  counts: Record<string, number>;
}

const PAGES = 12;
const START = 90_000;
const text = (html: string): string =>
  html
    .replace(/<(script|style|template|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
export function lookOf(status: number, html: string): Look {
  const tags = (name: string): number => (html.match(new RegExp(`<${name}\\b`, 'gi')) ?? []).length;
  return {
    status,
    title: text(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''),
    words: text(/<body\b[\s\S]*/i.exec(html)?.[0] ?? html)
      .split(' ')
      .filter(Boolean),
    counts: { img: tags('img'), a: tags('a'), form: tags('form'), h: tags('h[1-6]') },
  };
}
/** Words one list has and the other does not, as many as people care to read. */
function extra(list: string[], other: string[]): string[] {
  const left = new Map<string, number>();
  for (const word of other) left.set(word, (left.get(word) ?? 0) + 1);
  return list.filter((word) => {
    const count = left.get(word) ?? 0;
    if (count) left.set(word, count - 1);
    return !count;
  });
}
export function compareLooks(path: string, now: Look | null, then: Look | null): PageTrial {
  if (!then || then.status >= 500)
    return {
      path,
      state: 'broken',
      notes: [then ? t('Strona zwraca błąd {status}.', { status: then.status }) : t('Strona nie odpowiada.')],
    };
  if (!now) return { path, state: 'unknown', notes: [t('Nie udało się otworzyć obecnej strony, więc nie ma z czym porównać.')] };
  const notes: string[] = [];
  if (now.status !== then.status)
    notes.push(t('Kod odpowiedzi: {before}, po aktualizacji {after}.', { before: now.status, after: then.status }));
  if (now.title !== then.title) notes.push(t('Tytuł: „{before}”, po aktualizacji „{after}”.', { before: now.title, after: then.title }));
  const [gone, fresh] = [extra(now.words, then.words), extra(then.words, now.words)];
  const show = (list: string[]): string => list.slice(0, 15).join(' ') + (list.length > 15 ? '…' : '');
  if (gone.length) notes.push(t('Znika tekst: {words}', { words: show(gone) }));
  if (fresh.length) notes.push(t('Dochodzi tekst: {words}', { words: show(fresh) }));
  const names: Record<string, string> = { img: t('Obrazy'), a: t('Linki'), form: t('Formularze'), h: t('Nagłówki') };
  for (const [name, count] of Object.entries(now.counts))
    if (count !== then.counts[name]) notes.push(`${names[name]}: ${count} → ${then.counts[name]}`);
  // A page that worked and does not any more is broken, whatever else it says.
  return { path, state: now.status < 400 && then.status >= 400 ? 'broken' : notes.length ? 'changed' : 'same', notes };
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
async function open(address: string): Promise<Look | null> {
  try {
    const response = await fetch(address, {
      headers: { 'User-Agent': 'Pressa', Accept: 'text/html' },
      redirect: 'follow',
      signal: AbortSignal.timeout(20_000),
    });
    return lookOf(response.status, await response.text());
  } catch {
    return null;
  }
}
/** The front page and the newest entries of every kind, which together use most of what a site has. */
export async function mainPages(limit = PAGES): Promise<string[]> {
  const lists = await Promise.all(contentTypes().map((type) => queryPosts({ type: type.name, perPage: type.name === 'page' ? 6 : 3 })));
  return [...new Set(['/', ...(await Promise.all(lists.flatMap((list) => list.posts).map((post) => permalink(post))))])].slice(0, limit);
}

/**
 * Starts another version of the application on a copy of the site and compares the main pages with
 * the present ones. The copy has its own database and folder, sends nothing to customers and is
 * removed at the end, so the site itself does not change.
 */
export async function tryVersion(
  start: string,
  folder: string,
  version: string,
  report: (done: number, total: number) => Promise<void> = async () => undefined,
  address = siteAddress(),
): Promise<Trial> {
  const trial: Trial = { version, at: new Date().toISOString(), pages: [], error: '' };
  const pages = await mainPages();
  const archive = await createPassing([]);
  let child: ChildProcess | undefined;
  let said = '';
  try {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const port = await freePort();
    const copy = `http://127.0.0.1:${port}`;
    // Nothing of the site may leak into the copy: not its database, its address nor the way it is started.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/^(DB_|SMTP_|PRESSA_|SITE_URL$|BASE_PATH$|APP_KEY$|CLAMAV$|DATABASE)/.test(name)),
    );
    child = spawn(process.execPath, ['--no-warnings', start], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...env,
        DATA_DIR: folder,
        PORT: String(port),
        HOST: '127.0.0.1',
        SITE_URL: copy,
        SCHEDULER: 'cron',
        PRESSA_COPY_FROM: backupFile(archive),
      },
    });
    for (const stream of [child.stdout, child.stderr])
      stream?.on('data', (data) => {
        said = (said + data).slice(-2000);
      });
    let ended = false;
    child
      .on('exit', () => {
        ended = true;
      })
      .on('error', () => {
        ended = true;
      });
    const end = Date.now() + START;
    let first: Look | null = null;
    while (!first && !ended && Date.now() < end) {
      first = await open(`${copy}/`);
      if (!first)
        await new Promise((resolve) => {
          setTimeout(resolve, 500);
        });
    }
    if (!first)
      throw new Error(
        t('Nowa wersja nie uruchomiła się na kopii. {reason}', {
          reason:
            said
              .split('\n')
              .find((line) => /error/i.test(line))
              ?.trim()
              .slice(0, 300) ?? '',
        }),
      );
    for (const [index, page] of pages.entries()) {
      const [now, then] = await Promise.all([open(address + page), open(copy + page)]);
      trial.pages.push(compareLooks(page, now, then));
      await report(index + 1, pages.length);
    }
  } catch (error) {
    trial.error = (error as Error).message;
  } finally {
    if (child && child.exitCode === null) {
      const gone = new Promise((resolve) => {
        child!.once('exit', resolve);
        setTimeout(resolve, 5000).unref();
      });
      child.kill();
      await gone;
    }
    removeBackup(archive);
    // Windows may hold a database for a moment after its process has ended.
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  return trial;
}
