import { dbConfig } from './db.ts';
import { doAction } from './hooks.ts';
import { loadOptions, option } from './options.ts';
import { watchContent } from './page-cache.ts';
import { syncPlugins } from './plugins.ts';
import { runDue } from './schedule.ts';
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
  await loadOptions();
  startSeo();
  watchContent();
  syncPlugins();
  if (store.__pressaTheme !== option('theme')) {
    startTheme();
    store.__pressaTheme = option('theme');
    await doAction('site.ready');
  }
  // With SCHEDULER=cron the system calls `npm run pressa schedule:run` every minute instead.
  if (process.env.SCHEDULER !== 'cron') store.__pressaTimer ??= setInterval(() => void tick(), 60_000).unref();
}
async function tick(): Promise<void> {
  try {
    await loadOptions();
    await runDue();
  } catch (error) {
    console.error('[schedule]', error);
  }
}
