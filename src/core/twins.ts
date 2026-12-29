import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { dataDir, run, upsert } from './db.ts';
import { t } from './i18n.ts';
import { encryptionKey, instanceKey, optionMap, siteAddress } from './options.ts';

/**
 * Notices a second installation that works on the same database. Servers of one site share the key
 * and the folder of data, so they leave one mark; a copy of the site that was only pointed at the
 * database of another one leaves its own. Both would send the same mail, clean up after each
 * other and be unable to read each other's secrets.
 */
export interface Twin {
  at: string;
  host: string;
  folder: string;
  url: string;
}
const NAME = /^twin_\w+_seen$/;
const EVERY = 5 * 6e4;
/** An installation that has been silent for so long has been switched off. */
const ALIVE = 30 * 6e4;
const FORGET = 864e5;
const store = globalThis as unknown as { __pressaTwin?: { from: number; told: number; name?: string } };
const ownName = (): string =>
  `twin_${createHash('sha256').update('twin').update(encryptionKey()).update(instanceKey()).digest('hex').slice(0, 16)}_seen`;
const others = (): [string, Twin][] => {
  // Both keys lie in files, and the screens of the panel ask all the time. The name is made anew with every mark.
  const own = store.__pressaTwin?.name ?? ownName();
  return [...optionMap()].filter(([name, value]) => NAME.test(name) && name !== own && !!value && typeof value === 'object') as [
    string,
    Twin,
  ][];
};

/** Leaves the mark of this installation from time to time. Written past the list of settings, because no page depends on it. */
export async function leaveMark(date = Date.now()): Promise<void> {
  const mine = (store.__pressaTwin ??= { from: date, told: -Infinity });
  if (performance.now() - mine.told < EVERY) return;
  mine.told = performance.now();
  mine.name = ownName();
  await upsert('options', ['name'], {
    name: mine.name,
    value: JSON.stringify({ at: new Date(date).toISOString(), host: hostname(), folder: dataDir(), url: siteAddress() } satisfies Twin),
  });
  for (const [name, twin] of others())
    if (!(Math.abs(date - Date.parse(twin.at)) < FORGET)) await run('DELETE FROM {options} WHERE name = ?', name);
}
/** Other installations that have worked on this database since this process began. One that was moved elsewhere and stopped is not among them. */
export function twins(date = Date.now()): Twin[] {
  const from = store.__pressaTwin?.from ?? date;
  return others()
    .map(([, twin]) => twin)
    .filter(({ at }) => Date.parse(at) > from && date - Date.parse(at) < ALIVE);
}
export const twinWarnings = (date = Date.now()): string[] =>
  twins(date).map(({ host, folder, url }) =>
    t(
      'Z tej samej bazy korzysta druga instalacja: {url} na serwerze {host}, folder {folder}. Obie wysyłają te same wiadomości i nie odczytają nawzajem swoich haseł do usług. Zmień bazę albo prefiks tabel w jednej z nich. Jeśli to dwa serwery jednej strony, daj im ten sam klucz APP_KEY i wspólny folder danych.',
      { url: String(url), host: String(host), folder: String(folder) },
    ),
  );
