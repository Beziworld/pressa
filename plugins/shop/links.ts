import { all, count, get, insert, now, run } from '@/core/db';
import { labels, t } from '@/core/i18n';

export type LinkStatus = 'waiting' | 'sending' | 'done' | 'failed';
export const LINK_STATUS: Record<LinkStatus, string> = labels({
  waiting: 'Czeka na wysłanie',
  sending: 'Wysyłane',
  done: 'Wysłane',
  failed: 'Nie udało się',
});
export interface Link {
  id: number;
  make_key: string;
  target: string;
  kind: string;
  ref: number;
  outside_id: string;
  status: LinkStatus;
  known: number | null;
  tries: number;
  note: string;
  next_at: string;
  created_at: string;
}
/** The other system has understood and said no, so sending the same again makes no sense. */
export class Refused extends Error {}
const TRIES = 9;
const DEAD = 10 * 6e4;
const later = (time: number): string => new Date(Date.now() + time).toISOString();

export const linkOf = (target: string, kind: string, ref: number): Promise<Link | undefined> =>
  get<Link>('SELECT * FROM {shop_links} WHERE target = ? AND kind = ? AND ref = ? ORDER BY id LIMIT 1', target, kind, ref);
export const linksOf = (target: string, kind: string): Promise<Link[]> =>
  all<Link>('SELECT * FROM {shop_links} WHERE target = ? AND kind = ? ORDER BY id', target, kind);
/** Notes something to be sent, once for each thing. */
export async function queue(target: string, kind: string, ref: number, more: Partial<Link> = {}): Promise<void> {
  const key = more.make_key ?? `${target}:${kind}:${ref}`;
  if (await get('SELECT 1 AS found FROM {shop_links} WHERE make_key = ?', key)) return;
  await insert('shop_links', {
    target,
    kind,
    ref,
    outside_id: '',
    status: 'waiting',
    known: null,
    note: '',
    next_at: now(),
    created_at: now(),
    ...more,
    make_key: key,
  }).catch(async (error) => {
    if (!(await get('SELECT 1 AS found FROM {shop_links} WHERE make_key = ?', key))) throw error;
  });
}
/**
 * Sends what waits. `again` tells that an earlier try has broken off, so the other system may have
 * the thing already and has to be asked first. Only one run takes a thing at a time.
 */
export async function workLinks(
  target: string,
  kind: string,
  send: (link: Link, again: boolean) => Promise<string>,
  most = 40,
): Promise<number> {
  let sent = 0;
  for (const link of await all<Link>(
    "SELECT * FROM {shop_links} WHERE target = ? AND kind = ? AND status IN ('waiting', 'sending') AND next_at <= ? ORDER BY id LIMIT ?",
    target,
    kind,
    now(),
    most,
  )) {
    if (
      !(
        await run(
          "UPDATE {shop_links} SET status = 'sending', tries = tries + 1, next_at = ? WHERE id = ? AND status = ? AND tries = ?",
          later(DEAD),
          link.id,
          link.status,
          link.tries,
        )
      ).changes
    )
      continue;
    try {
      const outside = await send(link, link.tries > 0);
      await run("UPDATE {shop_links} SET status = 'done', outside_id = ?, note = '' WHERE id = ?", outside, link.id);
      sent++;
    } catch (error) {
      const over = error instanceof Refused || link.tries + 1 >= TRIES;
      await run(
        'UPDATE {shop_links} SET status = ?, note = ?, next_at = ? WHERE id = ?',
        over ? 'failed' : 'waiting',
        t((error as Error).message).slice(0, 480),
        later(Math.min(6 * 36e5, 6e4 * 2 ** link.tries)),
        link.id,
      );
    }
  }
  return sent;
}
export const retryLinks = async (targets: string[]): Promise<number> =>
  (
    await run(
      `UPDATE {shop_links} SET status = 'waiting', tries = CASE WHEN tries > 0 THEN 1 ELSE 0 END, next_at = ? WHERE status = 'failed' AND target IN (${targets.map(() => '?').join(', ')})`,
      now(),
      ...targets,
    )
  ).changes;
export const failedLinks = (targets: string[]): Promise<number> =>
  count(`SELECT COUNT(*) FROM {shop_links} WHERE status = 'failed' AND target IN (${targets.map(() => '?').join(', ')})`, ...targets);

/** Asks a service and gives its answer. A refusal differs from a service that is down or busy. */
export async function askService(name: string, url: string, init: RequestInit = {}): Promise<{ status: number; data: any }> {
  let response: Response;
  try {
    response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000), ...init });
  } catch (error) {
    throw new Error(t('{name} nie odpowiada.', { name }), { cause: error });
  }
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* Pages of errors come as HTML. */
  }
  if (response.ok) return { status: response.status, data };
  const said =
    [
      data?.message,
      data?.error_description,
      data?.errors?.[0]?.userMessage,
      data?.errors?.[0]?.message,
      typeof data?.error === 'string' ? data.error : '',
    ].find((part) => typeof part === 'string' && part) ?? (data?.message ? JSON.stringify(data.message) : '');
  const reason = t('{name} odpowiada: {reason}', { name, reason: `${response.status} ${said}`.trim().slice(0, 300) });
  throw response.status >= 400 && response.status < 500 && ![401, 403, 408, 425, 429].includes(response.status)
    ? new Refused(reason)
    : new Error(reason);
}
/** Items with a code the other system can know them by. A code used twice points to nothing. */
export async function itemsByCode(codes: string[]): Promise<Map<string, { id: number; stock: number | null }>> {
  const found = new Map<string, { id: number; stock: number | null }>();
  const twice = new Set<string>();
  const wanted = [...new Set(codes.map((code) => code.trim().toLowerCase()).filter(Boolean))];
  for (let at = 0; at < wanted.length; at += 300) {
    const part = wanted.slice(at, at + 300);
    for (const row of await all<{ id: number; sku: string; stock: number | null }>(
      `SELECT id, sku, stock FROM {shop_items} WHERE active = 1 AND LOWER(sku) IN (${part.map(() => '?').join(', ')})`,
      ...part,
    )) {
      const code = String(row.sku).toLowerCase();
      if (found.has(code)) twice.add(code);
      found.set(code, { id: Number(row.id), stock: row.stock === null ? null : Number(row.stock) });
    }
  }
  for (const code of twice) found.delete(code);
  return found;
}
/** Tells another place about stock that differs from what it was told last. Things without counted stock are left alone. */
export async function pushStock(
  target: string,
  kind: string,
  reserve: number,
  send: (links: (Link & { stock: number })[]) => Promise<number[]>,
  size = 1,
  most = 500,
): Promise<number> {
  const rows = (
    await all<Link & { stock: number }>(
      `SELECT * FROM (SELECT l.*, CASE WHEN i.active = 0 OR i.stock - ? < 0 THEN 0 ELSE i.stock - ? END AS stock FROM {shop_links} l JOIN {shop_items} i ON i.id = l.ref WHERE l.target = ? AND l.kind = ? AND i.stock IS NOT NULL AND l.next_at <= ?) x WHERE known IS NULL OR known <> stock ORDER BY id LIMIT ?`,
      reserve,
      reserve,
      target,
      kind,
      now(),
      most,
    )
  ).map((row) => ({ ...row, stock: Number(row.stock) }));
  let done = 0;
  for (let at = 0; at < rows.length; at += size) {
    const part = rows.slice(at, at + size);
    try {
      const told = new Set(await send(part));
      for (const row of part)
        if (told.has(row.id)) {
          await run("UPDATE {shop_links} SET known = ?, note = '', tries = 0 WHERE id = ?", row.stock, row.id);
          done++;
        }
    } catch (error) {
      for (const row of part)
        await run(
          'UPDATE {shop_links} SET note = ?, tries = tries + 1, next_at = ? WHERE id = ?',
          t((error as Error).message).slice(0, 480),
          later(Math.min(36e5, 6e4 * 2 ** Math.min(row.tries, 6))),
          row.id,
        );
      if (!(error instanceof Refused)) break;
    }
  }
  return done;
}
