import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { backupFile, backupSource, createPassing, restoreBackup } from './archive.ts';
import { dataDir } from './db.ts';
import { t } from './i18n.ts';

/**
 * A site for trying Pressa out, open to everybody. People sign in with the account shown on the
 * screen and work in the panel for real, but nothing leaves the server: no mail, no requests to
 * other addresses, no plugins from outside. Once an hour the site goes back to its beginning.
 */
export const isDemo = (): boolean => process.env.PRESSA_DEMO === '1';
/** The account shown to everybody. The owner sets both; without them the screen shows none. */
export const demoAccount = (): { login: string; password: string } | null => {
  const { PRESSA_DEMO_LOGIN: login, PRESSA_DEMO_PASSWORD: password } = process.env;
  return isDemo() && login && password ? { login, password } : null;
};
/** Screens on which visitors of the demo may change things. Anything new stays closed until it is added here. */
const WRITES =
  /^\/admin(?:\/(?:content|docs|calendar|media|menus|widgets|customize|parts|terms|comments|approvals|news|versions|ask)(?:\/.*)?|\/api\/(?:media|part|notes|editing|share|pattern|keys|seo|notice|block|customize|live|locate)|\/themes|\/start|\/undo|\/login|\/wait)?$/;
/** These show or give away more than a visitor of a demo needs. */
const HIDDEN =
  /^\/(?:admin\/(?:security|guest|hub|server|copy|company|scripts|passkey|register|reset|install)(?:\/.*)?|api\/.*|pressa\/(?:hub|move|copy|deploy|config|backup|sso)(?:\/.*)?)$/;
export function demoRefuses(where: string, method: string): boolean {
  if (HIDDEN.test(where)) return true;
  return where.startsWith('/admin') && !['GET', 'HEAD', 'OPTIONS'].includes(method) && !WRITES.test(where);
}
export const demoReason = (): string => t('To wersja demonstracyjna. Tej zmiany w niej nie zapisujemy.');

const HOUR = 36e5;
const store = globalThis as unknown as { __pressaDemo?: { since: number; busy?: Promise<void>; closed?: boolean } };
/** Minutes to the next beginning. */
export const minutesLeft = (now = Date.now()): number => Math.max(1, Math.ceil(((store.__pressaDemo?.since ?? now) + HOUR - now) / 6e4));
const first = (): string => path.join(dataDir(), 'demo', 'first.tar.gz');
/** Called with every request: remembers how the site began, and brings that back when the hour is over. */
export async function keepDemo(now = Date.now()): Promise<void> {
  if (!isDemo()) return;
  const state = (store.__pressaDemo ??= { since: 0 });
  if (!state.closed) {
    state.closed = true;
    closeNetwork();
  }
  if (state.busy) return state.busy;
  if (now - state.since < HOUR) return;
  state.busy = (async () => {
    if (existsSync(first())) {
      rmSync(dataDir('uploads'), { recursive: true, force: true });
      await restoreBackup(backupSource(first()));
    } else {
      mkdirSync(path.dirname(first()), { recursive: true });
      renameSync(backupFile(await createPassing()), first());
    }
    state.since = now;
  })().finally(() => {
    state.busy = undefined;
  });
  return state.busy;
}
/** Requests of the application itself end here, so a visitor cannot use the server to reach others. */
function closeNetwork(): void {
  globalThis.fetch = async () => {
    throw new Error(demoReason());
  };
}
