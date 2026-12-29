import { isIP } from 'node:net';
import { all, insert, now, run } from './db.ts';
import { bare, isDoorOpen, isListed } from './door.ts';
import { directionOf, labels, language, mainLanguage, t, withLanguage } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { sign, signedEquals, siteUrl } from './render.ts';
import { SELF_AGENT } from './self.ts';
import { escapeHtml, isWithin } from './util.ts';

/**
 * Turns away addresses that look for holes or ask for pages without a pause, before the
 * application does anything costly for them. Every decision is made from memory. Each block says
 * why it was made and when it ends, and a new rule can first only take notes.
 */
export type Rule = 'banned' | 'probe' | 'flood';
export type Mode = 'off' | 'trial' | 'block';
export const RULES: Record<Rule, string> = labels({
  banned: 'Lista właściciela',
  probe: 'Szukanie dziur',
  flood: 'Zbyt wiele stron naraz',
});
export interface Block {
  id: number;
  address: string;
  rule: Rule;
  trial: number;
  detail: string;
  hits: number;
  /** Somebody with an account has come from this address, so the block may be a mistake. */ known: number;
  first_at: string;
  until_at: string;
  lifted_at: string | null;
}
interface Held {
  id: number;
  rule: Rule;
  until: number;
  detail: string;
  hits: number;
}
interface State {
  blocks: Map<string, Held>;
  read: number;
  probes: Map<string, { count: number; from: number; paths: string[] }>;
  pages: Map<string, number>;
  minute: number;
  noted: Map<string, number>;
  spent: number;
  asked: number;
}
const store = globalThis as unknown as { __pressaShield?: State };
const state = (): State =>
  (store.__pressaShield ??= {
    blocks: new Map(),
    read: 0,
    probes: new Map(),
    pages: new Map(),
    minute: 0,
    noted: new Map(),
    spent: 0,
    asked: 0,
  });
export const forgetShield = (): void => {
  store.__pressaShield = undefined;
};
/** Memory for this many addresses is enough for any real attack, and an endless one must not fill it. */
const MOST = 20_000;
const FRESH = 20_000;

/** One connection usually owns a whole /64 network of IPv6 addresses, so it counts as one address. */
export function wide(address: string): string {
  const own = bare(address);
  if (isIP(own) !== 6) return own;
  const [head, tail] = own.split('::').map((part) => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return `${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}::/64`;
}
/** Addresses nobody opens by mistake: files of other systems and secrets left on servers. */
const HOLES =
  /^\/(?:wp-(?:login|config|admin|content|includes)|xmlrpc\.php|\.(?:env|git|aws|ssh|svn|htpasswd|DS_Store)|phpmyadmin|pma\/|adminer|vendor\/phpunit|cgi-bin|boaform|HNAP1|actuator|solr\/|_ignition|owa\/|autodiscover|shell|config\.json|backup\.(?:sql|zip|tar)|dump\.sql|server-status|telescope\/|\?XDEBUG)|\.(?:php\d?|asp|aspx|jsp|cgi|bak|sql)$|\/\.(?:env|git)\b|\.\.%2f|%00/i;
export const isHole = (path: string): boolean => HOLES.test(path);
/** What takes little to give, or is asked for in dozens by one page. */
const LIGHT =
  /^\/(_astro|_image|uploads|api|pressa\/(?!forms|support)|admin|favicon|robots\.txt|ads\.txt|security\.txt|\.well-known|sitemap)/;
const PROBES = 4;
const SPAN = 10 * 6e4;
const modeOf = (rule: Rule): Mode => (rule === 'banned' ? 'block' : option(`shield_${rule}` as 'shield_probe'));
/** Behind a proxy nobody has announced everybody has one address, and a block of it would close the whole site. */
const isHidden = (headers: Headers): boolean =>
  process.env.TRUST_PROXY !== '1' && ['x-forwarded-for', 'cf-connecting-ip', 'x-real-ip', 'forwarded'].some((name) => headers.has(name));
const isTrusted = (address: string): boolean => {
  const own = bare(address);
  return !own || own === '127.0.0.1' || own === '::1' || (!!option('shield_trusted').trim() && isListed(own, option('shield_trusted')));
};

/** Other processes of the site block as well, so their blocks are read from time to time. Nobody waits for that. */
async function refresh(): Promise<void> {
  const current = state();
  current.read = Date.now();
  const rows = await all<Block>(
    'SELECT * FROM {blocks} WHERE trial = 0 AND lifted_at IS NULL AND until_at > ? ORDER BY id LIMIT 20000',
    now(),
  );
  current.blocks = new Map(
    rows.map((row) => [row.address, { id: row.id, rule: row.rule, until: Date.parse(row.until_at), detail: row.detail, hits: 0 }]),
  );
}
export interface Stop {
  rule: Rule;
  until: number;
  detail: string;
}
/** Whether this address is turned away now. */
export function stopFor(address: string): Stop | null {
  const current = state();
  if (!isWithin(current.read, FRESH)) void refresh().catch((error) => console.error('[shield]', error.message));
  if (isTrusted(address)) return null;
  if (option('shield_banned').trim() && isListed(address, option('shield_banned')))
    return isDoorOpen() ? null : { rule: 'banned', until: 0, detail: '' };
  if (!current.blocks.size) return null;
  const held = current.blocks.get(wide(address));
  if (!held) return null;
  if (held.until < Date.now()) {
    current.blocks.delete(wide(address));
    return null;
  }
  held.hits++;
  // The disk is asked only about those who would be turned away.
  return isDoorOpen() ? null : held;
}
/** Reads blocks before the first request is judged, so a restart opens nothing. */
export const wakeShield = async (): Promise<void> => {
  if (!state().read)
    await refresh().catch((error) => {
      console.error('[shield]', error.message);
    });
};

async function hold(address: string, rule: Rule, detail: string, minutes: number): Promise<void> {
  const mode = modeOf(rule);
  if (mode === 'off') return;
  const trial = mode === 'trial';
  const place = wide(address);
  const current = state();
  const key = `${rule}|${place}`;
  // One entry for one visit of an address, also while a rule is on trial.
  if ((current.noted.get(key) ?? 0) > Date.now()) return;
  const until = Date.now() + minutes * 6e4;
  if (current.noted.size > MOST) current.noted.clear();
  current.noted.set(key, until);
  const held: Held = { id: 0, rule, until, detail, hits: 0 };
  if (!trial) {
    if (current.blocks.size > MOST) current.blocks.clear();
    current.blocks.set(place, held);
  }
  held.id = await insert('blocks', {
    address: place,
    rule,
    trial: Number(trial),
    detail: detail.slice(0, 480),
    hits: 0,
    known: 0,
    first_at: now(),
    until_at: new Date(until).toISOString(),
    lifted_at: null,
  });
}
/** Takes note of a finished request. The answer has left already, so this costs the visitor nothing. */
export async function noteRequest(request: Request, path: string, address: string, status: number): Promise<void> {
  if (isTrusted(address) || isHidden(request.headers) || request.headers.get('user-agent') === SELF_AGENT) return;
  const current = state();
  const place = wide(address);
  const minutes = Math.max(5, option('shield_minutes'));
  if ((status === 404 || status === 403) && isHole(path) && modeOf('probe') !== 'off') {
    const known = current.probes.get(place);
    const one = known && isWithin(known.from, SPAN) ? known : { count: 0, from: Date.now(), paths: [] };
    one.count++;
    if (one.paths.length < 5 && !one.paths.includes(path)) one.paths.push(path.slice(0, 80));
    if (current.probes.size > MOST) current.probes.clear();
    current.probes.set(place, one);
    // Asking for one such file may be a curious person, and for several different ones it is a program.
    if (one.count >= PROBES && one.paths.length > 1) {
      current.probes.delete(place);
      await hold(address, 'probe', one.paths.join(', '), minutes);
    }
    return;
  }
  if (modeOf('flood') === 'off' || LIGHT.test(path) || !['GET', 'HEAD', 'POST'].includes(request.method)) return;
  const minute = Math.floor(Date.now() / 6e4);
  if (current.minute !== minute) {
    current.minute = minute;
    current.pages.clear();
  }
  const seen = (current.pages.get(place) ?? 0) + 1;
  if (current.pages.size < MOST || current.pages.has(place)) current.pages.set(place, seen);
  if (seen > Math.max(30, option('shield_limit'))) await hold(address, 'flood', String(seen), Math.min(minutes, 15));
}
/** Somebody with an account works from this address, which says that a rule on trial would have been wrong about it. */
export async function noteKnown(address: string): Promise<void> {
  const place = wide(address);
  if (![...state().noted.keys()].some((key) => key.endsWith(`|${place}`))) return;
  await run('UPDATE {blocks} SET known = 1 WHERE address = ? AND known = 0', place);
}
/** Time the protection itself has taken, for the speed screen. */
export const noteCost = (ms: number): void => {
  const current = state();
  current.spent += ms;
  current.asked++;
};
export const shieldCost = (): { requests: number; average: number } => {
  const { spent, asked } = state();
  return { requests: asked, average: asked ? spent / asked : 0 };
};

export async function listBlocks(trial: boolean, limit = 200): Promise<Block[]> {
  for (const held of state().blocks.values())
    if (held.hits && held.id) {
      const { hits } = held;
      held.hits = 0;
      await run('UPDATE {blocks} SET hits = hits + ? WHERE id = ?', hits, held.id);
    }
  return all<Block>(
    'SELECT * FROM {blocks} WHERE trial = ? ORDER BY CASE WHEN lifted_at IS NULL AND until_at > ? THEN 0 ELSE 1 END, id DESC LIMIT ?',
    Number(trial),
    now(),
    limit,
  );
}
export async function lift(address: string): Promise<void> {
  const place = address.includes('/') ? address : wide(address);
  await run('UPDATE {blocks} SET lifted_at = ? WHERE address = ? AND lifted_at IS NULL AND until_at > ?', now(), place, now());
  const current = state();
  current.blocks.delete(place);
  for (const key of current.noted.keys()) if (key.endsWith(`|${place}`)) current.noted.delete(key);
}
export async function liftAll(): Promise<number> {
  const { changes } = await run('UPDATE {blocks} SET lifted_at = ? WHERE lifted_at IS NULL AND until_at > ?', now(), now());
  const current = state();
  current.blocks.clear();
  current.noted.clear();
  return changes;
}
export const pruneBlocks = async (): Promise<number> =>
  (await run('DELETE FROM {blocks} WHERE until_at < ?', new Date(Date.now() - 60 * 864e5).toISOString())).changes;
export async function setMode(rule: 'probe' | 'flood', mode: Mode): Promise<void> {
  await setOption(`shield_${rule}`, mode);
  await setOption('shield_since', { ...option('shield_since'), [rule]: now() });
  // What was only noted does not turn into a block by itself; the rule begins anew.
  const current = state();
  for (const key of current.noted.keys()) if (key.startsWith(`${rule}|`)) current.noted.delete(key);
}
/** Why somebody is stopped, in words for a person. */
export const reasonOf = ({ rule, detail }: Pick<Stop, 'rule' | 'detail'>): string =>
  rule === 'probe'
    ? t('Z tego adresu ktoś szukał plików, które pokazują słabe punkty stron: {list}.', { list: detail })
    : rule === 'flood'
      ? t('Z tego adresu przyszło {count} żądań w minutę.', { count: detail })
      : t('Właściciel witryny zablokował ten adres.');

/* The way back for an owner who has locked the door behind them */
const LIFE = 30 * 6e4;
const markFor = (place: string, until: number): string => `${until}.${sign(`shield:${place}:${until}`)}`;
const told = new Map<string, number>();
/** Sends a link that lifts the block to the address of the owner, whoever has asked for it. */
export async function sendWay(address: string): Promise<void> {
  const place = wide(address);
  for (const [one, at] of told) if (at < Date.now() - 36e5) told.delete(one);
  // One letter for an address in five minutes, and a few in an hour for all of them, so the page cannot be used to fill a mailbox.
  if (!option('admin_email') || (told.get(place) ?? 0) > Date.now() - 5 * 6e4 || told.size >= 10) return;
  told.set(place, Date.now());
  const url = siteUrl(`/pressa/unblock?at=${encodeURIComponent(place)}&key=${markFor(place, Date.now() + LIFE)}`);
  await sendMail({
    to: option('admin_email'),
    private: true,
    subject: t('Odblokowanie adresu {address}', { address: place }),
    html: `<p>${escapeHtml(t('Ktoś z zablokowanego adresu {address} poprosił o wpuszczenie. Jeśli to Ty, otwórz ten link w ciągu 30 minut.', { address: place }))}</p><p><a href="${escapeHtml(url)}">${escapeHtml(t('Wpuść ten adres'))}</a></p><p>${escapeHtml(t('Jeśli to nie Ty, nic nie rób.'))}</p>`,
  });
}
/** Lifts a block and trusts the address from then on. Returns false for a link that is broken or too old. */
export async function comeBack(place: string, key: string): Promise<boolean> {
  const [until, mark = ''] = key.split('.');
  if (!(Number(until) > Date.now()) || !signedEquals(`shield:${place}:${until}`, mark)) return false;
  await lift(place);
  const trusted = option('shield_trusted')
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (!trusted.includes(place)) await setOption('shield_trusted', [...trusted, place].slice(-200).join('\n'));
  const banned = option('shield_banned')
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (banned.includes(place)) await setOption('shield_banned', banned.filter((line) => line !== place).join('\n'));
  return true;
}
/** The page for a blocked address. It is short, because it may be shown thousands of times. */
export const stopPage = (request: Request, stop: Stop, address: string, asked: boolean): Response =>
  withLanguage(mainLanguage(), true, () => drawStop(request, stop, address, asked));
function drawStop(request: Request, stop: Stop, address: string, asked: boolean): Response {
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(stop.until ? { 'Retry-After': String(Math.max(1, Math.ceil((stop.until - Date.now()) / 1000))) } : {}),
  };
  const reason = reasonOf(stop);
  if (!request.headers.get('accept')?.includes('text/html'))
    return new Response(`${reason}\n`, { status: 403, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
  const ends = stop.until
    ? t('Blokada skończy się o {time}.', {
        time: new Date(stop.until).toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit', timeZone: option('timezone') }),
      })
    : '';
  return new Response(
    `<!doctype html><html lang="${language()}" dir="${directionOf(language())}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(t('Ten adres jest zablokowany'))}</title><style>:root{color-scheme:light dark}body{display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;font:400 17px/1.55 system-ui,sans-serif}main{max-width:560px}h1{margin:0 0 12px;font-size:30px;line-height:1.2}button{padding:11px 18px;border:1px solid;border-radius:7px;background:none;color:inherit;font:600 16px system-ui,sans-serif;cursor:pointer}p{margin:0 0 14px;overflow-wrap:anywhere}</style></head><body><main><h1>${escapeHtml(t('Ten adres jest zablokowany'))}</h1><p>${escapeHtml(reason)} ${escapeHtml(ends)}</p><p>${escapeHtml(t('Twój adres: {address}', { address: wide(address) }))}</p>${asked ? `<p role="status"><strong>${escapeHtml(t('Jeśli to Twoja strona, sprawdź pocztę administratora. Jest tam link.'))}</strong></p>` : `<p>${escapeHtml(t('To Twoja strona? Wyślemy link na adres e-mail administratora.'))}</p><form method="post" action="/pressa/unblock"><button>${escapeHtml(t('Wyślij link'))}</button></form>`}</main></body></html>`,
    {
      status: 403,
      headers: {
        ...headers,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
      },
    },
  );
}
