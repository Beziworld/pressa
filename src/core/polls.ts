import { createHash } from 'node:crypto';
import { visitorKey } from './antispam.ts';
import { all, count, insert, now, run } from './db.ts';
import { option } from './options.ts';

/** Votes in polls. Only the answer is kept for good; who has voted is a mark made of the address, and it goes away after a month. */
export const pollId = (question: string, answers: string[]): string =>
  createHash('sha256')
    .update(JSON.stringify([question.trim(), answers]))
    .digest('base64url')
    .slice(0, 20);
/** Whether the last day for votes, written as `2026-05-31`, is over where the site is. A poll without a day never ends. */
export const isOver = (until: string, at = new Date()): boolean =>
  /^\d{4}-\d\d-\d\d$/.test(until) && new Intl.DateTimeFormat('en-CA', { timeZone: option('timezone') }).format(at) > until;
const MEMORY = 30 * 864e5;
export async function votes(poll: string): Promise<Map<string, number>> {
  return new Map(
    (
      await all(
        "SELECT data, COUNT(*) AS total FROM {plugin_records} WHERE plugin = 'core' AND kind = 'vote' AND ref = ? GROUP BY data",
        poll,
      )
    ).map((row) => [JSON.parse(row.data) as string, Number(row.total)]),
  );
}
export const hasVoted = async (poll: string, address: string): Promise<boolean> =>
  (await count(
    "SELECT COUNT(*) FROM {plugin_records} WHERE plugin = 'core' AND kind = 'voter' AND ref = ?",
    `${poll}:${visitorKey('poll', address)}`,
  )) > 0;
export async function vote(poll: string, answer: string, address: string): Promise<boolean> {
  if (await hasVoted(poll, address)) return false;
  await insert('plugin_records', {
    plugin: 'core',
    kind: 'voter',
    ref: `${poll}:${visitorKey('poll', address)}`,
    data: 'null',
    created_at: now(),
  });
  await insert('plugin_records', { plugin: 'core', kind: 'vote', ref: poll, data: JSON.stringify(answer), created_at: now() });
  return true;
}
export const pruneVoters = async (): Promise<number> =>
  (
    await run(
      "DELETE FROM {plugin_records} WHERE plugin = 'core' AND kind = 'voter' AND created_at < ?",
      new Date(Date.now() - MEMORY).toISOString(),
    )
  ).changes;
