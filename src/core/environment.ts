import { labels, t } from './i18n.ts';

/** Programs Pressa stands on, with the day their makers stop looking after them. From endoflife.date, 23 December 2026. */
const ENDS: Record<string, Record<string, string>> = {
  node: { 25: '2026-06-01', 24: '2028-04-30', 26: '2029-04-30' },
  php: {
    7.4: '2022-11-28',
    '8.0': '2023-11-26',
    8.1: '2025-12-31',
    8.2: '2026-12-31',
    8.3: '2027-12-31',
    8.4: '2028-12-31',
    8.5: '2029-12-31',
    8.6: '2030-12-31',
  },
  mariadb: { 10.6: '2026-07-06', 10.11: '2028-02-16', 11.4: '2029-05-29', 11.8: '2028-06-04', 12.3: '2029-06-12' },
  mysql: { '8.0': '2026-04-30', 8.4: '2032-04-30', 9.7: '2034-04-30' },
  postgres: { 14: '2026-11-12', 15: '2027-11-11', 16: '2028-11-09', 17: '2029-11-08', 18: '2030-11-14', 19: '2031-11-19' },
};
const NAMES: Record<string, string> = {
  node: 'Node.js',
  php: 'PHP',
  mariadb: 'MariaDB',
  mysql: 'MySQL',
  postgres: 'PostgreSQL',
  sqlite: 'SQLite',
};
export type Support = 'ok' | 'soon' | 'over' | 'unknown';
export interface Program {
  name: string;
  version: string;
  until: string;
  support: Support;
}
const SOON = 182 * 864e5;

export function supportOf(kind: string, version: string, at = Date.now()): Program {
  const [major = '', minor = '0'] = version.split('.');
  const list = ENDS[kind] ?? {};
  const until = list[`${major}.${minor}`] ?? list[major] ?? '';
  const left = until ? Date.parse(until) - at : 0;
  return {
    name: NAMES[kind] ?? kind,
    version,
    until,
    support: kind === 'sqlite' ? 'ok' : !until ? 'unknown' : left < 0 ? 'over' : left < SOON ? 'soon' : 'ok',
  };
}
export const SUPPORT: Record<Support, string> = labels({
  ok: 'wspierana',
  soon: 'wsparcie kończy się niedługo',
  over: 'bez wsparcia producenta',
  unknown: 'niesprawdzona z Pressą',
});
/** What the owner should hear about these programs, half a year before it becomes urgent. */
export const programWorries = (list: Program[], day: (value: string) => string): string[] =>
  list.flatMap((item) =>
    item.support === 'over'
      ? [
          t('{name} {version} nie dostaje już poprawek bezpieczeństwa. Zmień wersję w panelu hostingu albo poproś o to dostawcę.', {
            name: item.name,
            version: item.version,
          }),
        ]
      : item.support === 'soon'
        ? [
            t('{name} {version} dostaje poprawki bezpieczeństwa tylko do {date}. Zaplanuj zmianę wersji.', {
              name: item.name,
              version: item.version,
              date: day(item.until),
            }),
          ]
        : [],
  );
/** Reads a version as each database gives it. MariaDB may introduce itself with a number of MySQL in front. */
export function databaseVersion(kind: string, said: string): { kind: string; version: string } {
  const maria = /(\d+\.\d+)\.\d+-MariaDB/i.exec(said);
  return maria ? { kind: 'mariadb', version: maria[1] } : { kind, version: /\d+(\.\d+)?/.exec(said)?.[0] ?? '' };
}
/** The oldest Node.js the application runs on. */
export const OLDEST_NODE = 24;
/** First versions of each line where the known ways around the permission model of Node are closed. */
const TIGHT: Record<number, number> = { 24: 24, 26: 15 };
/** Whether a program closed in by this version of Node is known to be able to get out. */
export function isLeaky(version: string): boolean {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  return major > 26 ? false : !(minor >= (TIGHT[major] ?? Infinity));
}
