import { createHash } from 'node:crypto';
import { fits } from '../box/package.ts';
import { readBad } from './bad-versions.ts';
import { signedCatalog, type Catalog } from './catalog.ts';
import { language, t } from './i18n.ts';
import { option } from './options.ts';
import { installed } from './packages.ts';
import { installedThemes } from './theme-store.ts';

/**
 * A version taken over by somebody else is usually found out within days. A site may therefore
 * wait before it takes a new one. The age comes only from the catalogue signed by Pressa, never
 * from the author, and a version the catalogue does not know counts as published today.
 */
export interface Wait {
  /** The first day it may be taken without a question. */ until: Date;
  /** Set when nobody trustworthy knows how old the version is. */ unknown: boolean;
}
const DAY = 864e5;

/** What a version still has to wait for, or null when it may be installed right away. */
export function waitOf(
  { slug, version, hash }: { slug: string; version?: string; hash?: string },
  signed: Pick<Catalog, 'plugins' | 'themes' | 'bad'> | null,
  date = Date.now(),
): Wait | null {
  const days = option('package_wait');
  if (days <= 0) return null;
  const entry = [...(signed?.plugins ?? []), ...(signed?.themes ?? [])].find(
    (item) => item.slug === slug && item.version === version && !!hash && item.hash === hash,
  );
  const since = /^\d{4}-\d{2}-\d{2}$/.test(entry?.updated ?? '') ? Date.parse(entry!.updated!) : NaN;
  if (!entry || !Number.isFinite(since)) return { until: new Date(date + days * DAY), unknown: true };
  // A hole that is known is worse than a version that is young.
  const here = installed()[slug] ?? installedThemes()[slug];
  if (
    entry.security === true ||
    (here &&
      readBad(signed?.bad).some(
        (item) => item.slug === slug && (!item.key || item.key === here.key) && fits(here.manifest.version, item.versions),
      ))
  )
    return null;
  const until = new Date(Math.min(since, date) + days * DAY);
  return until.getTime() > date ? { until, unknown: false } : null;
}
/** The same for a file that is about to be installed, whatever way it came. */
export const waitOfFile = async (data: Buffer, slug: string, version: string): Promise<Wait | null> =>
  option('package_wait') > 0
    ? waitOf({ slug, version, hash: createHash('sha256').update(data).digest('hex') }, await signedCatalog())
    : null;
export const waitDay = ({ until }: Wait): string => until.toLocaleDateString(language(), { dateStyle: 'long', timeZone: 'UTC' });
export const waitText = (wait: Wait): string =>
  wait.unknown
    ? t('Nie wiemy, od kiedy ta wersja jest dostępna, więc traktujemy ją jak nową.')
    : t('To świeża wersja. Zgodnie z ustawieniami powinna poczekać do {date}.', { date: waitDay(wait) });
/** Stops an installation of a version that is too young, unless the person has said to go on. */
export async function demandAge(data: Buffer, slug: string, version: string, agreed: boolean): Promise<void> {
  if (!agreed && (await waitOfFile(data, slug, version)))
    throw new Error('Ta wersja jest jeszcze świeża. Potwierdź, że nie chcesz czekać.');
}
