import { hookNames } from './hooks.ts';
import { labels, t } from './i18n.ts';
import { option, setOption } from './options.ts';
import { takeUses } from './permissions.ts';
import { findPlugin, isActive, overridden, plugins } from './plugins.ts';

/** When a plugin was last useful, and since when that is watched. */
interface Use {
  since: string;
  last?: string;
}
const NAME = 'plugin_use';
const DAY = 864e5;
/** A plugin that did nothing for so long is worth a question. */
const IDLE = 60;
const uses = (): Record<string, Use> => option(NAME, {});

/** Writes down which plugins did something lately. A day is exact enough, so the options change seldom. */
export async function keepUses(now = Date.now()): Promise<void> {
  const known = uses();
  const seen = takeUses();
  const next: Record<string, Use> = {};
  for (const slug of option('active_plugins')) {
    const before = known[slug] ?? { since: new Date(now).toISOString() };
    const at = seen.get(slug);
    next[slug] = at && at - Date.parse(before.last ?? '1970-01-01') > DAY ? { ...before, last: new Date(at).toISOString() } : before;
  }
  if (JSON.stringify(next) !== JSON.stringify(known)) await setOption(NAME, next);
}
/** Days for which an active plugin has done nothing, or 0 when it works or has not been watched long enough. */
export function idleDays(slug: string, now = Date.now()): number {
  const use = uses()[slug];
  if (!use || !isActive(slug)) return 0;
  const days = Math.floor((now - Date.parse(use.last ?? use.since)) / DAY);
  return days >= IDLE ? days : 0;
}

/** Events with room for one answer only: the last plugin wins and the others work for nothing. */
const SINGLE: Record<string, () => string> = {
  'f:mail.transport': () => t('obie wysyłają pocztę'),
  'f:template': () => t('obie wybierają szablon strony'),
};
/** Jobs most sites need once, by the names plugins give in `provides`. */
const JOBS: Record<string, string> = labels({
  backup: 'kopie zapasowe',
  consent: 'zgody odwiedzających',
  mail: 'wysyłanie poczty',
  login: 'ochrona logowania',
  seo: 'widoczność w wyszukiwarkach',
  cache: 'pamięć stron',
  analytics: 'statystyki',
});
export interface Clash {
  slugs: string[];
  reason: string;
}
/** Active plugins that do the same or take the same place. */
export function pluginClashes(): Clash[] {
  const found: Clash[] = [];
  const active = plugins().filter((plugin) => isActive(plugin.slug));
  const add = (slugs: string[], reason: string): void => {
    const list = [...new Set(slugs)].filter((slug) => findPlugin(slug));
    if (list.length > 1) found.push({ slugs: list, reason });
  };
  for (const [name, reason] of Object.entries(SINGLE)) add(hookNames(name), reason());
  for (const { kind, name, owners } of overridden())
    add(
      owners,
      kind === 'shortcode'
        ? t('obie mają skrót [{name}]', { name })
        : kind === 'block'
          ? t('obie mają blok „{name}”', { name })
          : t('obie mają widget „{name}”', { name }),
    );
  const jobs = new Map<string, string[]>();
  for (const plugin of active) for (const job of plugin.provides ?? []) jobs.set(job, [...(jobs.get(job) ?? []), plugin.slug]);
  for (const [job, slugs] of jobs) add(slugs, t('obie robią to samo: {job}', { job: JOBS[job] ?? job }));
  return found;
}
