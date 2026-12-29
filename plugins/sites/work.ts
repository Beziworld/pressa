import type { SiteStatus } from '@/core/hub';
import { t } from '@/core/i18n';
import { JobStop, MORE, type JobRun } from '@/core/queue';
import { compareVersions } from '@/core/updates';
import { ask, findSite, isUp, refresh, tell, type Site } from './model';

export interface Round {
  sites: number[];
  version?: string;
}
const WAIT = 8 * 6e4;
const pause = (time: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, time));
/** Times between looks at a site that starts again; tests make them short. */
export const pace = { look: 5000 };

/**
 * Updates sites one after another. The next one starts only when the present one runs the new
 * version and opens its front page, so a bad release stops at the first site and the rest stay
 * as they were. A round goes on from the same place after a restart of this panel.
 */
export const updateRound: JobRun = async ({ data, state, until, report }) => {
  const { sites: ids, version } = data as Round;
  state.done ??= [];
  state.skipped ??= [];
  state.without ??= [];
  while (state.done.length + state.skipped.length < ids.length) {
    const at: number = state.done.length + state.skipped.length;
    await report(at, ids.length);
    if (Date.now() > until - 10_000) return MORE;
    const site = await findSite(ids[at]);
    if (!site) {
      state.skipped.push(ids[at]);
      continue;
    }
    try {
      if (!state.waiting) {
        const status = await refresh(site, 'check');
        const wanted = version || status.fix;
        // A site that already has a newer version is left alone, because a round never goes back.
        if (!wanted || compareVersions(status.version, wanted) >= 0) {
          state.skipped.push(site.id);
          continue;
        }
        // A site installs only versions it offers. One that knows a different one is named at the end, and the round goes on.
        if (![status.fix, status.next].includes(wanted)) {
          state.skipped.push(site.id);
          state.without.push(site.name);
          continue;
        }
        if (!status.installs) throw new JobStop(t('{name}: ta witryna nie aktualizuje się sama.', { name: site.name }));
        // Written down before the call, so that after a restart nobody asks for the same update twice.
        state.waiting = { version: wanted, until: Date.now() + WAIT };
        await report(at, ids.length);
        await ask(site, 'update', { version: wanted }, 5 * 6e4);
      }
      const answer = await settled(site, state.waiting.version, Math.min(until - 5000, state.waiting.until));
      if (!answer) {
        if (Date.now() < state.waiting.until) return MORE;
        throw new JobStop(t('{name}: nowa wersja nie uruchomiła się na czas.', { name: site.name }));
      }
      const problem = await isUp({ ...site, status: answer });
      if (problem) throw new JobStop(t('{name}: po aktualizacji strona {problem}.', { name: site.name, problem }));
      state.done.push(site.id);
      state.waiting = undefined;
    } catch (error) {
      const text = error instanceof JobStop ? error.message : `${site.name}: ${(error as Error).message}`;
      await tell(
        t('Aktualizacja witryn zatrzymana'),
        `${text} ${t('Zaktualizowane wcześniej: {done}. Pozostałe są bez zmian.', { done: state.done.length })}`,
        site.url,
      );
      throw new JobStop(text);
    }
  }
  await report(ids.length, ids.length);
  const note = t('Zaktualizowane: {done}, już aktualne: {skipped}.', {
    done: state.done.length,
    skipped: state.skipped.length - state.without.length,
  });
  return state.without.length
    ? `${note} ${t('Nie mają tej wersji do zainstalowania: {names}.', { names: state.without.join(', ') })}`.slice(0, 900)
    : note;
};
/** Waits until a site answers with the wanted version. */
async function settled(site: Site, version: string, until: number): Promise<SiteStatus | null> {
  while (Date.now() < until) {
    const status = await refresh(site).catch(() => null);
    if (status?.version === version) return status;
    await pause(pace.look);
  }
  return null;
}

export interface Share {
  sites: number[];
  from: number;
  parts: string[];
}
/** Parts that a group of sites may have in common. Texts, menus and addresses belong to each site alone. */
export const PARTS = ['theme', 'plugins', 'roles', 'content', 'seo', 'settings'] as const;
/** Settings that name a site, so they never go along with the others. */
const OWN = [
  'site_title',
  'tagline',
  'site_icon',
  'front_page',
  'posts_page',
  'language',
  'languages',
  'timezone',
  'mail_footer',
  'mail_logo',
  'panel_logo',
];
export function shareable(files: Record<string, any>): Record<string, any> {
  const { settings, ...rest } = files;
  return {
    ...rest,
    ...(settings ? { settings: Object.fromEntries(Object.entries(settings).filter(([name]) => !OWN.includes(name))) } : {}),
  };
}
/** Gives the chosen settings of one site to others. A site that refuses them is named, and the rest get theirs. */
export const shareRound: JobRun = async ({ data, state, until, report }) => {
  const { sites: ids, from, parts } = data as Share;
  if (!state.files) {
    const wanted = parts.filter((part) => (PARTS as readonly string[]).includes(part));
    const source = from ? await findSite(from) : null;
    if (from && !source) throw new JobStop(t('Nie ma już witryny, z której brać ustawienia.'));
    state.files = shareable(
      source
        ? await ask(source, 'config-get', { parts: wanted })
        : ((await (await import('@/core/hub')).answerHub('config-get', { parts: wanted })) as Record<string, any>),
    );
    state.at = 0;
    state.bad = [];
  }
  for (; state.at < ids.length; state.at++) {
    await report(state.at, ids.length);
    if (Date.now() > until - 10_000) return MORE;
    const site = await findSite(ids[state.at]);
    if (!site || site.id === from) continue;
    try {
      await ask(site, 'config-set', { files: state.files }, 2 * 6e4);
    } catch (error) {
      state.bad.push(`${site.name}: ${(error as Error).message}`);
    }
  }
  await report(ids.length, ids.length);
  return state.bad.length
    ? `${t('Nie udało się:')} ${state.bad.join('; ')}`.slice(0, 900)
    : t('Ustawienia są na wszystkich wybranych witrynach.');
};
export const backupRound: JobRun = async ({ data, state, until, report }) => {
  const ids: number[] = data.sites;
  state.at ??= 0;
  state.bad ??= [];
  for (; state.at < ids.length; state.at++) {
    await report(state.at, ids.length);
    if (Date.now() > until - 10_000) return MORE;
    const site = await findSite(ids[state.at]);
    if (site)
      try {
        await ask(site, 'backup', undefined, 5 * 6e4);
        await refresh(site);
      } catch (error) {
        state.bad.push(`${site.name}: ${(error as Error).message}`);
      }
  }
  return state.bad.length ? `${t('Nie udało się:')} ${state.bad.join('; ')}`.slice(0, 900) : t('Kopie są gotowe.');
};
