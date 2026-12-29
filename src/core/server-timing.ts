import type { Profile } from './profile.ts';

/**
 * The time of an answer in the form browsers show next to every request. It would tell a stranger
 * what the server is busy with, so the caller gives it only to an administrator and only on an
 * answer that nobody keeps.
 */
export function timingOf(profile: Profile, end = performance.now()): string {
  const queries = profile.list.filter((item) => item.kind === 'query');
  const spent = queries.reduce((sum, item) => sum + item.ms, 0);
  return `db;dur=${spent.toFixed(1)};desc="${queries.length} queries", total;dur=${(end - profile.start).toFixed(1)}`;
}
/** Whether an answer belongs to one person: kept neither by a browser, nor by a server in between. */
export const isPrivate = (response: Response): boolean => /\bno-store\b/.test(response.headers.get('cache-control') ?? '');
