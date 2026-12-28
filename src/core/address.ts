import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { all, now, run } from './db.ts';
import { instanceKey, loadOptions, option, setOption, siteAddress } from './options.ts';

/** Moving the site to another address: a new domain, or from http to https. */
export function readAddress(text: string): string {
  const given = text.trim().replace(/\/+$/, '');
  const whole = /^https?:\/\//i.test(given) ? given : `https://${given}`;
  if (!URL.canParse(whole)) throw new Error('Podaj pełny adres, na przykład https://example.com.');
  const url = new URL(whole);
  if (url.search || url.hash || url.username || !/^[a-z0-9.\-[\]:]+$/i.test(url.host))
    throw new Error('Podaj pełny adres, na przykład https://example.com.');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}
/** A question that only this installation can answer, so the new address is known to lead here and not to a copy on another server. */
export const helloAnswer = (word: string): string => createHmac('sha256', instanceKey()).update(`hello:${word}`).digest('base64url');
const isAnswer = (word: string, text: string): boolean => {
  const [given, real] = [Buffer.from(text), Buffer.from(helloAnswer(word))];
  return given.length === real.length && timingSafeEqual(given, real);
};
export interface Trial {
  name: boolean;
  answers: boolean;
  same: boolean;
  problem: string;
}
export async function tryAddress(address: string): Promise<Trial> {
  const { hostname } = new URL(address);
  const name = await lookup(hostname).then(
    () => true,
    () => false,
  );
  if (!name) return { name, answers: false, same: false, problem: '' };
  const word = randomBytes(12).toString('hex');
  try {
    const answer = await fetch(`${address}/pressa/hello?word=${word}`, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const text = (await answer.text()).slice(0, 200);
    return {
      name,
      answers: true,
      same: answer.status === 200 && isAnswer(word, text.trim()),
      problem: answer.status === 200 ? '' : `HTTP ${answer.status}`,
    };
  } catch (error) {
    const reason = (error as { cause?: { code?: string } }).cause?.code ?? (error as Error).message;
    return { name, answers: false, same: false, problem: String(reason) };
  }
}

/** Places where people or the site itself may have written a whole address. */
const PLACES: [table: string, columns: string[], where?: string][] = [
  ['posts', ['content', 'excerpt', 'working']],
  ['post_meta', ['value']],
  ['terms', ['description', 'seo']],
  ['menus', ['items']],
  ['media', ['caption', 'source_url']],
  ['redirects', ['target']],
  ['users', ['bio']],
  // Settings of the address itself and what the site remembers about servers are left alone.
  [
    'options',
    ['value'],
    "name NOT IN ('site_url', 'old_addresses', 'update_check', 'language_domains', 'sso_providers', 'expiry_last') AND name NOT LIKE 'update!_%' ESCAPE '!' AND name NOT LIKE 'twin!_%' ESCAPE '!'",
  ],
];
/** Forms in which one address stands in texts: with either protocol, and with or without www. */
export function formsOf(address: string): string[] {
  const { host, pathname } = new URL(address);
  const bare = host.replace(/^www\./, '');
  const path = pathname.replace(/\/+$/, '');
  return [...new Set([host, bare, `www.${bare}`])].flatMap((name) => [`https://${name}${path}`, `http://${name}${path}`]);
}
/** Puts the new address in place of the old one. A longer name that only begins the same way is another site. */
export function putAddress(text: string, from: string, to: string): string {
  const old = formsOf(from)
    .map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  return text.replace(new RegExp(`(?:${old})(?![\\w.:-]*[\\w])`, 'gi'), to);
}
export async function countAddress(from: string): Promise<number> {
  let found = 0;
  await eachText(from, async () => {
    found++;
  });
  return found;
}
async function eachText(
  from: string,
  work: (table: string, row: Record<string, any>, changed: Record<string, string>) => Promise<void>,
  to = 'https://pressa.invalid',
): Promise<void> {
  const name = new URL(from).host.replace(/^www\./, '');
  const like = `%://%${name.replace(/[%_!]/g, '!$&')}%`;
  for (const [table, columns, where] of PLACES) {
    const key = table === 'options' ? 'name' : 'id';
    const own = table === 'post_meta' ? ['post_id', 'name'] : [key];
    const rows = await all(
      `SELECT ${[...own, ...columns].join(', ')} FROM {${table}} WHERE (${columns.map((column) => `${column} LIKE ? ESCAPE '!'`).join(' OR ')})${where ? ` AND ${where}` : ''}`,
      ...columns.map(() => like),
    );
    for (const row of rows) {
      const changed = Object.fromEntries(
        columns.flatMap((column) => {
          const before = row[column];
          const after = typeof before === 'string' ? putAddress(before, from, to) : before;
          return after !== before ? [[column, after]] : [];
        }),
      );
      if (Object.keys(changed).length) await work(table, row, changed as Record<string, string>);
    }
  }
}
/** Makes the site answer under the new address. The old one leads there for as long as its domain points here. */
export async function moveAddress(to: string, from = siteAddress()): Promise<number> {
  let done = 0;
  if (from !== to)
    await eachText(
      from,
      async (table, row, changed) => {
        const own = table === 'post_meta' ? ['post_id', 'name'] : [table === 'options' ? 'name' : 'id'];
        await run(
          `UPDATE {${table}} SET ${Object.keys(changed)
            .map((column) => `${column} = ?`)
            .join(', ')} WHERE ${own.map((column) => `${column} = ?`).join(' AND ')}`,
          ...Object.values(changed),
          ...own.map((column) => row[column]),
        );
        done++;
      },
      to,
    );
  await loadOptions();
  await setOption(
    'old_addresses',
    [...new Set([...option<string[]>('old_addresses', []), new URL(from).origin])]
      .filter((origin) => origin !== new URL(to).origin)
      .slice(-10),
  );
  await setOption('site_url', to);
  await setOption('content_version', now());
  return done;
}
/** Where a request to an earlier address of the site should go, or an empty string. */
export function movedTo(request: Request, url: URL): string {
  const old = option<string[]>('old_addresses', []);
  if (!old.length || !['GET', 'HEAD'].includes(request.method)) return '';
  const now_ = new URL(siteAddress());
  const host = request.headers.get('host') ?? '';
  const known = old.find((origin) => new URL(origin).host === host);
  if (!known) return '';
  // From http to https on one domain: without a proxy that names the protocol nobody can tell them apart.
  if (
    host === now_.host &&
    !(process.env.TRUST_PROXY === '1' && request.headers.get('x-forwarded-proto') === 'http' && now_.protocol === 'https:')
  )
    return '';
  return `${siteAddress()}${url.pathname}${url.search}`;
}
