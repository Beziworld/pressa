import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { instanceKey, option, setOption, siteAddress } from './options.ts';
import { SELF_AGENT } from './self.ts';
import { isWithin } from './util.ts';

/**
 * The cache of a LiteSpeed server. Pages for visitors are kept by the web server itself, which
 * hands them out without starting PHP or the application. Each page is labelled with what it was
 * made of, so a change removes only the pages it concerns. The rules live in the .htaccess of the
 * site, between two marks, and nothing outside them is ever changed.
 */
export const CONTROL = 'X-LiteSpeed-Cache-Control';
export const LITESPEED_PATH = '/pressa/litespeed';
const TAG = 'X-LiteSpeed-Tag';
const PURGE = 'X-LiteSpeed-Purge';
const [BEGIN, END] = ['# BEGIN Pressa LiteSpeed', '# END Pressa LiteSpeed'];
/** Seconds a copy may live when nothing changes. */
const LIFE = 3600;
/** The server answers visitors with an error when the list of labels is a few kilobytes long, so a longer one becomes "depends on everything". */
const LONGEST = 2000;
/**
 * Milliseconds to wait after a change of the rules. Each process of the server goes by the file it
 * has read for five seconds, so before that some of them keep pages and take orders, and others do not.
 */
const SETTLE = 7000;
/** Beginning of the word in a trial of a network. */
const NETWORK = 'net';
/** Seconds for which a signed request is accepted. */
const WINDOW = 300;
/** Parameters of campaigns, which do not change the page and share one copy. */
const CAMPAIGNS = [
  'utm*',
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'dclid',
  'yclid',
  'twclid',
  'ttclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  'ref_src',
];

const store = globalThis as unknown as { __pressaLiteSpeed?: { at: number; rules: boolean } };
const rulesFile = (): string => (process.env.PRESSA_HOME ? path.join(process.env.PRESSA_HOME, '..', '.htaccess') : '');
/** Whether this installation stands on hosting whose rules the application can write. */
export const mayUseLiteSpeed = (): boolean => !!rulesFile() && existsSync(rulesFile());
/**
 * The rules are looked for as well as the setting, because a site moved to another server brings
 * the setting without them, and without them people who are signed in would get pages of visitors.
 */
export function hasLiteSpeed(): boolean {
  if (!option('litespeed')) return false;
  const known = store.__pressaLiteSpeed;
  if (known && isWithin(known.at, 30_000)) return known.rules;
  let rules = false;
  try {
    rules = !!rulesFile() && readFileSync(rulesFile(), 'utf8').includes(BEGIN);
  } catch {
    /* no rules to read */
  }
  store.__pressaLiteSpeed = { at: Date.now(), rules };
  return rules;
}
export const forgetRules = (): void => {
  store.__pressaLiteSpeed = undefined;
};

/** Label of everything this site has in the cache; one server may keep pages of many sites. */
const siteTag = (): string => `p${createHash('sha256').update(`litespeed:${instanceKey()}`).digest('hex').slice(0, 8)}`;
const tagOf = (mark: string): string => `${siteTag()}_${mark.replaceAll('*', 'all').replace(/[^\w]/g, '_')}`;
export function tagsOf(marks: Iterable<string>): string {
  const list = [siteTag(), ...new Set([...marks].map(tagOf))].join(',');
  return list.length > LONGEST ? `${siteTag()},${tagOf('*')}` : list;
}
/** What has to go after a change: pages that carry its marks, those that depend on all entries of a kind, and those that depend on everything. */
export function purgeOf(marks: readonly string[] | null): string {
  const list = orderTags(marks)
    .map((tag) => `tag=${tag}`)
    .join(',');
  return list.length > LONGEST ? `tag=${siteTag()}` : list;
}
export const orderTags = (marks: readonly string[] | null): string[] =>
  !marks || marks.includes('*')
    ? [siteTag()]
    : [...new Set(marks.flatMap((mark) => [tagOf(mark), tagOf(`${mark.split(':')[0]}:*`)]).concat(tagOf('*')))];
/** Headers of a page that the server may keep. Domains of single languages are left out, because the orders to clear go to the main address. */
export function sharedHeaders(key: string, marks: Iterable<string>, made: number): [string, string][] {
  if (!hasLiteSpeed() || !key.startsWith(`${new URL(siteAddress()).host}/`)) return [];
  return [
    [CONTROL, `public,max-age=${Math.max(60, LIFE - Math.round((Date.now() - made) / 1000))}`],
    [TAG, tagsOf(marks)],
  ];
}
export const isShared = (response: Response): boolean => (response.headers.get(CONTROL) ?? '').startsWith('public');
/** Every other answer says plainly that it is not to be kept, whatever the hosting has set for the whole server. */
export function closed(response: Response): Response {
  if (!hasLiteSpeed() || response.headers.has(CONTROL)) return response;
  const open = new Response(response.body, response);
  open.headers.set(CONTROL, 'no-cache');
  return open;
}

const seal = (text: string): string => createHmac('sha256', instanceKey()).update(`litespeed:${text}`).digest('base64url');
const isSeal = (text: string, given: string): boolean => {
  const [a, b] = [Buffer.from(seal(text)), Buffer.from(given)];
  return a.length === b.length && timingSafeEqual(a, b);
};
const outside = (address: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`${siteAddress()}${address}`, {
    ...init,
    headers: { 'User-Agent': SELF_AGENT, ...init.headers },
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
/** Sends an order through the web server, which reads it from the answer of the application. */
async function order(purge: string): Promise<void> {
  const body = JSON.stringify({ purge, at: Math.round(Date.now() / 1000) });
  const response = await outside(LITESPEED_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Pressa-Seal': seal(body) },
    body,
  });
  if ((await response.text()) !== 'cleared') throw new Error(`Serwer nie przyjął prośby o usunięcie kopii (${response.status}).`);
}
export const clearLiteSpeed = (marks: readonly string[] | null): Promise<void> => order(purgeOf(marks));

/** Answers the orders above and the questions of the trial below. Nobody else gets anything. */
export async function answerLiteSpeed(request: Request, url: URL): Promise<Response> {
  const no = new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (request.method === 'POST') {
    const text = (await request.text()).slice(0, 10_000);
    if (!isSeal(text, request.headers.get('x-pressa-seal') ?? '')) return no;
    const { purge, at } = JSON.parse(text) as { purge: string; at: number };
    return Math.abs(Date.now() / 1000 - at) > WINDOW
      ? no
      : new Response('cleared', { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', [PURGE]: purge } });
  }
  const word = url.searchParams.get('word') ?? '';
  if (request.method !== 'GET' || !isSeal(word, url.searchParams.get('seal') ?? '')) return no;
  const own = /(?:^|;\s*)pressa_/.test(request.headers.get('cookie') ?? '');
  // A word for a network is kept by the network alone, so each trial tells about one cache.
  if (word.startsWith(NETWORK))
    return new Response(randomBytes(12).toString('hex'), {
      headers: {
        'Content-Type': 'text/plain',
        [CONTROL]: 'no-cache',
        ...(own
          ? { 'Cache-Control': 'private, no-store' }
          : { 'Cache-Control': 'public, max-age=0, s-maxage=120', 'Cache-Tag': tagOf(word) }),
      },
    });
  return new Response(randomBytes(12).toString('hex'), {
    headers: { 'Content-Type': 'text/plain', [CONTROL]: own ? 'no-cache' : 'public,max-age=120', ...(own ? {} : { [TAG]: tagOf(word) }) },
  });
}

/** Names of cookies come from the settings, and only plain letters of them may reach the rules of the server. */
const pattern = (rule: string): string =>
  [...rule].map((letter) => (/[\w-]/.test(letter) ? letter : letter === '*' ? '[^=;]*' : '.')).join('');
export function rulesText(cookies: string): string {
  const names = [
    'pressa_',
    ...cookies
      .split(/[\n,]/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((rule) => `${pattern(rule)}=`),
  ];
  return [
    BEGIN,
    '<IfModule LiteSpeed>',
    'RewriteEngine On',
    'CacheLookup public on',
    ...CAMPAIGNS.map((name) => `CacheKeyModify -qs:${name}`),
    `RewriteCond %{HTTP_COOKIE} "(^|;\\s*)(${names.join('|')})" [NC]`,
    'RewriteRule .* - [E=Cache-Control:no-cache]',
    '</IfModule>',
    END,
    '',
  ].join('\n');
}
export const withoutRules = (text: string): string => {
  const [from, to] = [text.indexOf(BEGIN), text.indexOf(END)];
  return from < 0 || to < from ? text : text.slice(0, from) + text.slice(to + END.length).replace(/^\r?\n/, '');
};
function writeRules(change: (text: string) => string): void {
  const file = rulesFile();
  const text = readFileSync(file, 'utf8');
  const next = change(text);
  forgetRules();
  if (next === text) return;
  // Written next to it and moved into place, because a half of this file would close the whole site.
  const draft = `${file}.${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(draft, next, { mode: statSync(file).mode & 0o777 });
    renameSync(draft, file);
  } finally {
    rmSync(draft, { force: true });
  }
}
/** Brings the rules up to date with the cookies from the settings. */
export function refreshRules(): void {
  if (hasLiteSpeed()) writeRules((text) => rulesText(option('cache_skip_cookies')) + withoutRules(text));
}

const wait = (time: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, time);
  });
export interface Trial {
  /** Tries a network such as Cloudflare instead of the web server. */
  network?: boolean;
  clear: (tag: string) => Promise<unknown>;
  /** Looks at each answer and throws when something is wrong with the way it came. */
  check?: (answer: Response) => void;
  /** Thrown when nothing is kept. */
  idle: Error;
}
/** Tries on the living site whether a page is kept, people who are signed in are left alone, and the copy goes away when it is told to. */
export async function tryCopies({ network = false, clear, check, idle }: Trial): Promise<void> {
  // A network has many machines, and a rule needs a few seconds to reach them.
  const [turns, pause] = network ? [10, 1000] : [5, 300];
  const home = await outside('/').catch(() => null);
  if (!home || home.status >= 500) throw new Error('Po dopisaniu reguł strona główna przestała odpowiadać.');
  const word = `${network ? NETWORK : ''}${randomBytes(9).toString('hex')}`;
  const ask = async (cookie = ''): Promise<string> => {
    const response = await outside(
      `${LITESPEED_PATH}?word=${word}&seal=${encodeURIComponent(seal(word))}`,
      cookie ? { headers: { Cookie: cookie } } : {},
    );
    const text = await response.text();
    if (!/^[0-9a-f]{24}$/.test(text)) throw new Error('Serwer nie może otworzyć publicznego adresu witryny. Sprawdź adres w ustawieniach.');
    check?.(response);
    return text;
  };
  let kept = '';
  for (let turn = 0, last = await ask(); turn < turns && !kept; turn++) {
    await wait(pause);
    const next = await ask();
    if (next === last) kept = next;
    last = next;
  }
  if (!kept) throw idle;
  if ((await ask('pressa_trial=1')) === kept)
    throw new Error('Serwer oddaje kopię także osobom zalogowanym, więc nie można jej bezpiecznie używać.');
  await clear(tagOf(word));
  for (let turn = 0; turn < turns; turn++) {
    await wait(pause);
    if ((await ask()) !== kept) return;
  }
  throw new Error('Serwer nie usuwa kopii na prośbę, więc zmiany nie byłyby widoczne od razu.');
}
/** Tries the cache of the web server on the living site. */
export const tryLiteSpeed = (): Promise<void> =>
  tryCopies({
    clear: (tag) => order(`tag=${tag}`),
    idle: new Error('Ten serwer nie trzyma kopii stron. Hosting nie używa LiteSpeed albo wyłączył jego pamięć.'),
  });
/** Writes the rules, tries them, and takes them back when anything is wrong. */
export async function startLiteSpeed(settle = SETTLE): Promise<void> {
  if (!mayUseLiteSpeed()) throw new Error('Ta instalacja nie działa z pliku .htaccess, więc nie ma gdzie wpisać reguł.');
  const before = readFileSync(rulesFile(), 'utf8');
  try {
    writeRules((text) => rulesText(option('cache_skip_cookies')) + withoutRules(text));
    await wait(settle);
    await tryLiteSpeed();
    // Copies made while the rules were being taken away last time would come back now.
    await clearLiteSpeed(null);
    await setOption('litespeed', true);
  } catch (error) {
    writeRules(() => before);
    throw error;
  }
}
export async function stopLiteSpeed(): Promise<void> {
  // Copies already made would otherwise come back with the next start.
  if (hasLiteSpeed()) await clearLiteSpeed(null).catch((error) => console.error('[litespeed]', error.message));
  if (mayUseLiteSpeed()) writeRules(withoutRules);
  await setOption('litespeed', false);
}
