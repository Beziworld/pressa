import { watchPublications } from './confirm.ts';
import { dbConfig } from './db.ts';
import { doAction } from './hooks.ts';
import { isSafe, loadOptions, option } from './options.ts';
import { watchContent } from './page-cache.ts';
import { countVisit } from './permissions.ts';
import { syncPlugins } from './plugins.ts';
import { runDue } from './schedule.ts';
import { watchSearch } from './search.ts';
import { startSeo } from './seo/index.ts';
import { startTheme } from './themes.ts';
import { userCount } from './users.ts';

const store = globalThis as unknown as { __pressaInstalled?: boolean; __pressaTheme?: string; __pressaTimer?: NodeJS.Timeout };

/** The site counts as installed once the database answers and has at least one account. */
export async function isInstalled(): Promise<boolean> {
  if (store.__pressaInstalled) return true;
  if (!dbConfig()) return false;
  return (store.__pressaInstalled = (await userCount()) > 0);
}

/** Tasks of the site from `schedule.ts` in the root of the project. */
import.meta.glob('/schedule.ts', { eager: true });

/** Prepares options, plugins and the theme for a request. */
export async function prepare(): Promise<void> {
  countVisit();
  await loadOptions();
  startSeo();
  watchContent();
  watchSearch();
  watchPublications();
  syncPlugins();
  const theme = `${option('theme')}${isSafe() ? ':safe' : ''}`;
  if (store.__pressaTheme !== theme) {
    startTheme();
    store.__pressaTheme = theme;
    await doAction('site.ready');
  }
  // With SCHEDULER=cron the system calls `npm run pressa schedule:run` every minute instead.
  // The first look makes tasks known, so those due in the very next minute are not missed. Later ones come right after each minute begins.
  if (process.env.SCHEDULER !== 'cron' && !store.__pressaTimer) {
    void tick();
    store.__pressaTimer = setTimeout(() => { void tick(); store.__pressaTimer = setInterval(() => void tick(), 60_000).unref(); }, 60_500 - (Date.now() % 60_000)).unref();
  }
}
async function tick(): Promise<void> {
  try {
    await loadOptions();
    await runDue();
  } catch (error) {
    console.error('[schedule]', error);
  }
}
