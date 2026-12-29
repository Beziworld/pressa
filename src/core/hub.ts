import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createBackup, guard, isGuard, listBackups } from './archive.ts';
import { exportConfig, importConfig } from './config.ts';
import { count, dialect } from './db.ts';
import { Frozen, isFrozen } from './freeze.ts';
import { t } from './i18n.ts';
import { fileReport, isTampered } from './integrity.ts';
import { mailTrouble } from './mail.ts';
import { decrypt, encrypt, isTest, option, setOption, siteAddress } from './options.ts';
import { lateTasks } from './schedule.ts';
import { canInstall, checkUpdates, installUpdate, knownFlaws, updateOffers, VERSION } from './updates.ts';

/**
 * The side of a site that another Pressa looks after. The two share a secret, which signs every
 * call together with its time, a number used once and the whole body. Nothing here works until
 * the administrator of this site has made a code, and withdrawing the code ends it at once.
 */
interface Tie {
  secret: string;
  since: string;
}
const tie = (): Tie | null => {
  const saved = decrypt(option<string>('hub_tie', ''));
  return saved ? (JSON.parse(saved) as Tie) : null;
};
export const isTied = (): boolean => !!tie();
export const tiedSince = (): string => tie()?.since ?? '';
/** Makes a new code to be pasted in the panel that will look after this site. An earlier code stops working. */
export async function makeCode(): Promise<string> {
  const secret = randomBytes(32).toString('base64url');
  await setOption('hub_tie', encrypt(JSON.stringify({ secret, since: new Date().toISOString() } satisfies Tie)));
  return Buffer.from(JSON.stringify({ url: siteAddress(), secret })).toString('base64url');
}
export const untie = (): Promise<void> => setOption('hub_tie', '');
export function readCode(code: string): { url: string; secret: string } {
  try {
    const { url, secret } = JSON.parse(Buffer.from(code.trim(), 'base64url').toString());
    if (/^https?:\/\//.test(url) && URL.canParse(url) && /^[\w-]{43}$/.test(secret))
      return { url: String(url).replace(/\/+$/, ''), secret };
  } catch {
    /* Answered below. */
  }
  throw new Error('To nie jest kod z ekranu „Podłączenie do panelu”.');
}
export const signHub = (secret: string, stamp: string, once: string, body: string): string =>
  createHmac('sha256', secret)
    .update(`${stamp}.${once}.${createHash('sha256').update(body).digest('hex')}`)
    .digest('base64url');
const FRESH = 60_000;
const used = new Map<string, number>();
/** Whether a call comes from the panel that holds the secret, now and for the first time. */
export function isFromHub(headers: Headers, body: string, at = Date.now()): boolean {
  const now_ = tie();
  const [stamp, once, mark] = ['x-hub-time', 'x-hub-once', 'x-hub-mark'].map((name) => headers.get(name) ?? '');
  if (!now_ || Math.abs(at - Number(stamp)) > FRESH || !/^[\w-]{16,64}$/.test(once)) return false;
  const [expected, given] = [Buffer.from(signHub(now_.secret, stamp, once, body)), Buffer.from(mark)];
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  for (const [key, time] of used) if (at - time > FRESH * 3) used.delete(key);
  if (used.has(once)) return false;
  used.set(once, at);
  return true;
}

export interface SiteStatus {
  name: string;
  version: string;
  fix: string;
  next: string;
  flaws: number;
  installs: boolean;
  test: boolean;
  closed: boolean;
  tampered: boolean;
  mail: string;
  late: string[];
  backup: { created: string; size: number } | null;
  posts: number;
  users: number;
  database: string;
  plugins: string[];
  theme: string;
}
export async function siteStatus(): Promise<SiteStatus> {
  const { fix, next } = updateOffers();
  const backup = listBackups()
    .filter((item) => !isGuard(item.name))
    .sort((a, b) => b.created.localeCompare(a.created))[0];
  return {
    name: option('site_title'),
    version: VERSION,
    fix: fix?.version ?? '',
    next: next?.version ?? '',
    flaws: knownFlaws().length,
    installs: canInstall(),
    test: isTest(),
    closed: option('maintenance'),
    tampered: isTampered(fileReport()),
    mail: (await mailTrouble()).slice(0, 300),
    late: (await lateTasks()).map((task) => t(task.label)).slice(0, 10),
    backup: backup ? { created: backup.created, size: backup.size } : null,
    posts: await count("SELECT COUNT(*) FROM {posts} WHERE status = 'publish'"),
    users: await count('SELECT COUNT(*) FROM {users} WHERE no_account = 0'),
    database: await dialect(),
    plugins: option('active_plugins'),
    theme: option('theme'),
  };
}
/** What the panel may ask for. Each answer is plain data. */
export async function answerHub(action: string, data: any): Promise<unknown> {
  if (isFrozen() && !['status', 'check', 'backup', 'config-get'].includes(action)) throw new Frozen();
  switch (action) {
    case 'status':
      return siteStatus();
    case 'check':
      await checkUpdates();
      return siteStatus();
    case 'backup':
      return { name: await createBackup() };
    // A copy is made before the files change, and the launcher returns to the old version when the new one does not start.
    case 'update':
      return { version: await installUpdate(typeof data?.version === 'string' ? data.version : undefined) };
    case 'config-get': {
      const files = await exportConfig();
      const wanted: string[] = Array.isArray(data?.parts) ? data.parts : Object.keys(files);
      return Object.fromEntries(Object.entries(files).filter(([name]) => wanted.includes(name)));
    }
    case 'config-set': {
      if (!data?.files || typeof data.files !== 'object') throw new Error('Nie znaleziono plików ustawień.');
      await guard();
      return { remarks: await importConfig(data.files) };
    }
    case 'leave':
      await untie();
      return { ok: true };
    default:
      throw new Error('Nieznana operacja.');
  }
}
