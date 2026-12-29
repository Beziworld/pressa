import { BIGGEST_ID, all, count, insert, now, run } from './db.ts';
import { createHmac } from 'node:crypto';
import { decrypt, instanceKey, option, setOption } from './options.ts';
import { inTurn } from './users.ts';

export interface Activity {
  id: number;
  user_id: number | null;
  name: string;
  text: string;
  path: string;
  address: string;
  created_at: string;
  seal: string | null;
}

/** Adds an entry to the log of what happened in the panel. A failure to write never stops the operation itself. */
export async function record(who: { id: number | null; name: string }, text: string, path: string, address: string): Promise<void> {
  try {
    await insert('activity', {
      user_id: who.id,
      name: who.name.slice(0, 190),
      text: text.slice(0, 480),
      path: path.slice(0, 480),
      address: address.slice(0, 60),
      created_at: now(),
    });
  } catch (error) {
    console.error('[activity]', error);
  }
}
export async function listActivity(
  filter: {
    user?: number;
    search?: string;
    page?: number;
    /** Moments in ISO, both included. */ from?: string | null;
    until?: string | null;
  },
  perPage = 50,
): Promise<{ items: Activity[]; pages: number }> {
  const where = ['1 = 1'];
  const params: (string | number)[] = [];
  if (filter.user) {
    where.push('user_id = ?');
    params.push(filter.user);
  }
  if (filter.search) {
    const like = `%${filter.search.replace(/[%_!]/g, '!$&')}%`;
    where.push("(text LIKE ? ESCAPE '!' OR path LIKE ? ESCAPE '!' OR name LIKE ? ESCAPE '!')");
    params.push(like, like, like);
  }
  for (const [moment, sign] of [
    [filter.from, '>='],
    [filter.until, '<='],
  ] as const)
    if (moment) {
      where.push(`created_at ${sign} ?`);
      params.push(moment);
    }
  const total = await count(`SELECT COUNT(*) FROM {activity} WHERE ${where.join(' AND ')}`, ...params);
  const items = await all<Activity>(
    `SELECT * FROM {activity} WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ? OFFSET ?`,
    ...params,
    perPage,
    ((filter.page ?? 1) - 1) * perPage,
  );
  return { items, pages: Math.ceil(total / perPage) };
}

/* Seals: every entry is joined with the one before it by a mark that only this installation can make */
interface Chain {
  id: number;
  seal: string;
}
const START: Chain = { id: 0, seal: '' };
const sealOf = (before: string, row: Activity): string =>
  createHmac('sha256', instanceKey())
    .update(JSON.stringify([before, row.id, row.user_id, row.name, row.text, row.path, row.address, row.created_at]))
    .digest('base64url');
/** Seals entries added since the last time. It works in the background every minute and before every check. */
export const sealActivity = (): Promise<number> =>
  inTurn('activity-seal', async () => {
    let last = option<Chain>('activity_last', START);
    let sealed = 0;
    for (;;) {
      const rows = await all<Activity>('SELECT * FROM {activity} WHERE id > ? ORDER BY id LIMIT 500', last.id);
      if (!rows.length) break;
      for (const row of rows) {
        const seal = sealOf(last.seal, row);
        await run('UPDATE {activity} SET seal = ? WHERE id = ?', seal, row.id);
        last = { id: row.id, seal };
        sealed++;
      }
      await setOption('activity_last', last);
    }
    return sealed;
  });
export interface Verdict {
  ok: boolean;
  checked: number;
  /** The first entry that does not fit; 0 when entries are missing at the end. */ broken: number | null;
}
/** Reads the whole log and tells whether anything in it was changed, added or taken out. */
export async function checkActivity(): Promise<Verdict> {
  await sealActivity();
  const first = option<Chain>('activity_first', START);
  const last = option<Chain>('activity_last', START);
  let [at, before, checked] = [first.id, first.seal, 0];
  for (;;) {
    const rows = await all<Activity>('SELECT * FROM {activity} WHERE id > ? AND id <= ? ORDER BY id LIMIT 1000', at, last.id);
    if (!rows.length) break;
    for (const row of rows) {
      if (row.seal !== sealOf(before, row)) return { ok: false, checked, broken: row.id };
      before = row.seal!;
      at = row.id;
      checked++;
    }
  }
  return before === last.seal ? { ok: true, checked, broken: null } : { ok: false, checked, broken: 0 };
}
/** Removes old entries. The seal of the last one stays, so the rest can still be checked. */
export async function pruneActivity(): Promise<number> {
  await sealActivity();
  const until = new Date(Date.now() - option('activity_days') * 864e5).toISOString();
  // Entries go from the beginning, without holes, or the chain would break.
  const [keep] = await all<Activity>('SELECT id FROM {activity} WHERE created_at >= ? ORDER BY id LIMIT 1', until);
  const [end] = await all<Activity>(
    `SELECT id, seal FROM {activity} WHERE id < ? AND id <= ? ORDER BY id DESC LIMIT 1`,
    keep?.id ?? BIGGEST_ID,
    option<Chain>('activity_last', START).id,
  );
  if (!end) return 0;
  await setOption('activity_first', { id: end.id, seal: end.seal ?? '' });
  return (await run('DELETE FROM {activity} WHERE id <= ?', end.id)).changes;
}
/** The log as lines of JSON, one entry in each, for a program or an archive. */
export async function* exportActivity(): AsyncGenerator<string> {
  await sealActivity();
  for (let at = 0; ;) {
    const rows = await all<Activity>('SELECT * FROM {activity} WHERE id > ? ORDER BY id LIMIT 1000', at);
    if (!rows.length) return;
    yield `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
    at = rows.at(-1)!.id;
  }
}
/** Sends new entries to a system that collects logs. What did not get through waits for the next minute. */
export async function sendActivity(): Promise<number> {
  await sealActivity();
  let sent = option('activity_sent', 0);
  let done = 0;
  for (let turn = 0; turn < 20; turn++) {
    const rows = await all<Activity>(
      'SELECT * FROM {activity} WHERE id > ? AND id <= ? ORDER BY id LIMIT 200',
      sent,
      option<Chain>('activity_last', START).id,
    );
    if (!rows.length) return done;
    const body = JSON.stringify({ site: option('site_title'), entries: rows });
    const secret = decrypt(option('activity_secret'));
    const answer = await fetch(option('activity_url'), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        ...(secret ? { 'X-Pressa-Signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` } : {}),
      },
      body,
    });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    sent = rows.at(-1)!.id;
    done += rows.length;
    await setOption('activity_sent', sent);
  }
  return done;
}
