import { watchBulk } from './bulk.ts';
import { watchComments } from './comment-judge.ts';
import { watchImports } from './csv-import.ts';
import { watchSources } from './sources.ts';
import { afterStuck, startWatchdog } from './watchdog.ts';
import { watchOptions } from './option-log.ts';
import { watchFacts } from './facts.ts';
import { watchEvents } from './events.ts';
import { watchHappenings } from './happenings.ts';
import { watchApprovals } from './approvals.ts';
import { watchParts } from './parts.ts';
import { watchPublications } from './confirm.ts';
import { configure, dbConfig, forLongWork, isOutage } from './db.ts';
import { doAction } from './hooks.ts';
import { isSafe, loadOptions, option } from './options.ts';
import { renewAfterUpdate, watchContent } from './page-cache.ts';
import { countVisit } from './permissions.ts';
import { hasForeignPlugins, syncPlugins, updateTables } from './plugins.ts';
import { repeatErasures } from './privacy.ts';
import { runDue } from './schedule.ts';
import { watchSearch } from './search.ts';
import { watchMoments } from './moments.ts';
import { startSeo } from './seo/index.ts';
import { startTheme } from './themes.ts';
import { leaveMark } from './twins.ts';
import { VERSION } from './updates.ts';
import { userCount } from './users.ts';

const store = globalThis as unknown as {
  __pressaInstalled?: boolean;
  __pressaTheme?: string;
  __pressaRenewed?: boolean;
  __pressaTimer?: NodeJS.Timeout;
  __pressaCopying?: Promise<void>;
};

/** The site counts as installed once the database answers and has at least one account. */
export async function isInstalled(): Promise<boolean> {
  if (store.__pressaInstalled) return true;
  if (process.env.PRESSA_COPY_FROM && !dbConfig()) await (store.__pressaCopying ??= becomeCopy(process.env.PRESSA_COPY_FROM));
  if (!dbConfig()) return false;
  return (store.__pressaInstalled = (await userCount()) > 0);
}

/** An empty installation started with a backup becomes a copy for tests, so another version can be tried on real content. */
async function becomeCopy(archive: string): Promise<void> {
  const { backupSource, restoreBackup } = await import('./archive.ts');
  await configure({ driver: 'sqlite', prefix: 'pr_' });
  await loadOptions();
  await restoreBackup(backupSource(archive), { url: process.env.SITE_URL ?? '' });
  if (process.env.PRESSA_COPY_MASK === '1') await (await import('./mask.ts')).maskPeople();
}

/** Tasks of the site from `schedule.ts` in the root of the project. */
import.meta.glob('/schedule.ts', { eager: true });

/** Prepares options, plugins and the theme for a request. */
export async function prepare(): Promise<void> {
  countVisit();
  await loadOptions();
  startSeo();
  watchContent();
  watchOptions();
  watchParts();
  watchApprovals();
  watchSearch();
  watchMoments();
  watchPublications();
  watchEvents();
  watchHappenings();
  watchFacts();
  watchImports();
  watchSources();
  watchBulk();
  watchComments();
  startWatchdog(hasForeignPlugins);
  await afterStuck();
  await updateTables();
  syncPlugins();
  await repeatErasures();
  const theme = `${option('theme')}${isSafe() ? ':safe' : ''}`;
  if (store.__pressaTheme !== theme) {
    startTheme();
    store.__pressaTheme = theme;
    await doAction('site.ready');
  }
  if (!store.__pressaRenewed) {
    store.__pressaRenewed = true;
    await renewAfterUpdate(VERSION);
  }
  void leaveMark().catch((error) => {
    if (!isOutage(error)) console.error('[twins]', error.message);
  });
  // With SCHEDULER=cron the system calls `npm run pressa schedule:run` every minute instead.
  // The first look makes tasks known, so those due in the very next minute are not missed. Later ones come right after each minute begins.
  if (process.env.SCHEDULER !== 'cron' && !store.__pressaTimer) {
    void tick();
    store.__pressaTimer = setTimeout(
      () => {
        void tick();
        store.__pressaTimer = setInterval(() => void tick(), 60_000).unref();
      },
      60_500 - (Date.now() % 60_000),
    ).unref();
  }
}
const tick = (): Promise<void> =>
  forLongWork(async () => {
    try {
      await loadOptions();
      await runDue();
    } catch (error) {
      if (isOutage(error)) console.error(`[schedule] The database does not answer (${(error as Error).message})`);
      else console.error('[schedule]', error);
    }
  });
