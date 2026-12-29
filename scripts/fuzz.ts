import { execFileSync } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeZip } from '../src/core/zip.ts';
import { reach, startSite } from './site.ts';

/**
 * Sends random data to a built, running site: queries, addresses to return to, public forms,
 * the API, and files for import that are damaged or full of traps.
 *
 *   npm run build && node scripts/fuzz.ts --seed 7 --turns 1
 *
 * Nothing may end with an error of the server, lead to another site or put a sent tag into a page
 * as a tag, and the server has to live through all of it without its memory growing on and on.
 * Each request has a generator of its own, made of the seed and its number, so a run repeated
 * with the same seed sends the same things, whatever the order of the answers.
 */
const given = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : Number(process.argv[at + 1]) || fallback;
};
const SEED = given('seed', Math.floor(Math.random() * 1e9));
const TURNS = given('turns', 1);
console.log(`Seed ${SEED}. Repeat with: node scripts/fuzz.ts --seed ${SEED} --turns ${TURNS}`);

/** Small generator of numbers that gives the same row for the same seed. */
class Dice {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let value = this.state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }
  to(limit: number): number {
    return Math.floor(this.next() * limit);
  }
  of<T>(list: readonly T[]): T {
    return list[this.to(list.length)];
  }
  chance(part: number): boolean {
    return this.next() < part;
  }
}

const MARK = `zz${SEED.toString(36)}`;
const EVIL = 'zly.example';
const TAGS = [
  `<${MARK}>`,
  `"><${MARK} x="`,
  `'><${MARK} x='`,
  `<img src=x on${MARK}=1>`,
  `" on${MARK}="1`,
  `' on${MARK}='1`,
  `</script><${MARK}>`,
  `</title><${MARK}>`,
  `</textarea><${MARK}>`,
  `--><${MARK}>`,
  `]]><${MARK}>`,
  `<svg on${MARK}=1><${MARK}/></svg>`,
  `<a href="javascript:${MARK}">x</a>`,
  `[x](javascript:${MARK})`,
  `{{<${MARK}>}}`,
  `&lt;${MARK}&gt;`,
];
const ODD = [
  '',
  ' ',
  '0',
  '-1',
  '1',
  '2',
  '999999999999999999999',
  '1e308',
  '-1e309',
  'NaN',
  'Infinity',
  '0x10',
  '1.5',
  '9007199254740993',
  '9223372036854775807',
  '9223372036854775808',
  'null',
  'undefined',
  'true',
  '[]',
  '{}',
  '[object Object]',
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'hasOwnProperty',
  "' OR 1=1 --",
  '%',
  '_',
  '%00',
  '\0',
  '\r\nX-Evil: 1',
  '\uD800',
  '\uFFFF',
  '\u202Eabc',
  'e\u0301\u0301\u0301',
  '\u{1F600}'.repeat(40),
  '../../../../etc/passwd',
  '..\\..\\windows',
  'C:\\x',
  '/etc/passwd',
  '*',
  '"',
  "'",
  '`',
  '\\',
  '((((',
  '[a-',
  '(?=x)+',
  'a'.repeat(5000),
  '9'.repeat(400),
  '2026-13-45',
  '2026-02-30T25:61',
  '0000-00-00',
  '-271821-04-20',
  '+275760-09-14T00:00:00Z',
  '{"a":',
  'post',
  'page',
  'publish',
  'en',
  'pl',
  'zażółć gęślą jaźń',
] as const;
const AWAY = [
  `//${EVIL}`,
  `///${EVIL}`,
  `/\\${EVIL}`,
  `\\\\${EVIL}`,
  `/\t/${EVIL}`,
  `\t//${EVIL}`,
  `/\n/${EVIL}`,
  `https://${EVIL}`,
  `https:${EVIL}`,
  `hTTps:/${EVIL}`,
  `http://127.0.0.1@${EVIL}/`,
  `/%2f${EVIL}`,
  `/%5c${EVIL}`,
  `/.//${EVIL}`,
  `/x/..//${EVIL}`,
  `/admin/..//${EVIL}`,
  `/admin//..//${EVIL}`,
  `/admin/../..//${EVIL}`,
  `/admin\\..\\\\${EVIL}`,
  `javascript:${MARK}`,
  `data:text/html,<${MARK}>`,
  `/admin?x=//${EVIL}`,
  `//${EVIL}/admin`,
  `@${EVIL}`,
  `.${EVIL}`,
  `:80@${EVIL}`,
] as const;
/** Half of a pair of surrogates cannot be sent in an address, so it becomes the sign for a letter that cannot be read. */
const value = (dice: Dice): string => random(dice).toWellFormed();
const random = (dice: Dice): string => {
  const kind = dice.next();
  return kind < 0.4
    ? dice.of(TAGS)
    : kind < 0.85
      ? dice.of(ODD)
      : kind < 0.93
        ? dice.of(AWAY)
        : Array.from({ length: 1 + dice.to(60) }, () =>
            String.fromCodePoint(dice.of([dice.to(128), dice.to(0xd800), 0x10000 + dice.to(0xffff)])),
          ).join('');
};
/** Values as JSON knows them, nested when the dice say so. */
const json = (dice: Dice, depth = 0): unknown => {
  const kind = dice.next();
  return kind < 0.5 || depth > 3
    ? value(dice)
    : kind < 0.65
      ? dice.of([null, true, false, 0, -1, 1.5, 1e308, 2 ** 53, 12345678901234567890])
      : kind < 0.82
        ? Array.from({ length: dice.to(4) }, () => json(dice, depth + 1))
        : Object.fromEntries(Array.from({ length: dice.to(4) }, () => [value(dice), json(dice, depth + 1)]));
};

/* The site */

let failed = 0;
let sent = 0;
const seen = new Set<string>();
const fail = (what: string, more: unknown): void => {
  failed++;
  const kind = what.slice(0, 90);
  if (seen.has(kind)) return;
  seen.add(kind);
  console.log('FAIL', what, JSON.stringify(more)?.slice(0, 260) ?? '');
};
const site = await startSite('fuzz');
const B = site.base;
const BROWSER = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36',
  'Accept-Language': 'pl',
};
let cookie = '';
interface Sent {
  method?: string;
  headers?: Record<string, string>;
  body?: RequestInit['body'];
  as?: 'boss' | 'guest';
}
interface Answer {
  status: number;
  to: string;
  type: string;
  text: string;
}

/** Tags of a page as a browser would see them, with the names of their attributes. */
function planted(html: string): string | undefined {
  const page = html.replace(/<!--[\s\S]*?-->/g, '').replace(/(<(script|style)\b[^>]*>)[\s\S]*?<\/\2\s*>/gi, '$1');
  for (const [whole, name, more] of page.matchAll(
    /<([a-z][^\s/>]*)((?:\s+[^\s=>"'/][^\s=>/]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?|\s*\/|\s+)*)>?/gi,
  )) {
    if (name.toLowerCase().startsWith(MARK)) return whole;
    for (const [, attribute, , double, single, bare] of more.matchAll(
      /([^\s=>"'/][^\s=>/]*)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g,
    ))
      if (
        attribute.toLowerCase().includes(MARK) ||
        (/^(href|src|action|formaction)$/i.test(attribute) &&
          /^\s*(javascript|data:text)/i.test(double ?? single ?? bare ?? '') &&
          whole.includes(MARK))
      )
        return whole;
  }
  return undefined;
}
/** The answer that was waited for longest, for a look at what holds the server up. */
let slowest = { took: 0, what: '' };
for (const [tag, bad] of [
  ...TAGS.slice(0, 2).map((item) => [item, true] as const),
  [TAGS[3], true],
  [`<a title=" onclick" href="javascript:${MARK}">`, true],
  [`<a title="${TAGS[4].replaceAll('"', '&#34;')}">&lt;${MARK}&gt;</a>`, false],
  [`<script>"<${MARK}>"</script>`, false],
] as const)
  if (!!planted(`<p>${tag}</p>`) !== bad) throw new Error(`The search for tags is wrong about ${tag}`);
async function ask(address: string, { as = 'guest', ...init }: Sent = {}, what = address): Promise<Answer> {
  sent++;
  const begun = Date.now();
  const answer = await reach(B + address, {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
    ...init,
    headers: { ...BROWSER, Origin: B, ...(as === 'boss' ? { cookie } : {}), ...init.headers },
  }).catch((error) => {
    fail(`${init.method ?? 'GET'} ${what.split('?')[0]} got no answer: ${error.cause ?? error}`, { address, body: shown(init.body) });
    return null;
  });
  if (!answer) return { status: 0, to: '', type: '', text: '' };
  const [to, type, text] = [answer.headers.get('location') ?? '', answer.headers.get('content-type') ?? '', await answer.text()];
  const took = Date.now() - begun;
  if (took > slowest.took) slowest = { took, what: `${init.method ?? 'GET'} ${address.slice(0, 200)} ${shown(init.body).slice(0, 200)}` };
  const about = { address: address.slice(0, 300), body: shown(init.body) };
  const name = `${init.method ?? 'GET'} ${what.split('?')[0]}`;
  // Only a service outside that is missing here may be to blame.
  if (answer.status >= 500 && answer.status !== 502) fail(`${name} answers ${answer.status}`, about);
  if (to && (!URL.canParse(to, B) || new URL(to, B + address).origin !== B)) fail(`${name} leads to ${to}`, about);
  if (answer.headers.has('x-evil')) fail(`${name} lets a header in`, about);
  if (type.includes('text/html')) {
    const tag = planted(text);
    if (tag) fail(`${name} shows a sent tag`, { tag, ...about });
    if (new RegExp(`http-equiv="refresh"[^>]*${EVIL}`, 'i').test(text)) fail(`${name} sends the browser away`, about);
  }
  return { status: answer.status, to, type, text };
}
const shown = (body: unknown): string =>
  (typeof body === 'string'
    ? body
    : body instanceof URLSearchParams
      ? String(body)
      : body instanceof FormData
        ? [...body].map(([name, item]) => `${name}=${typeof item === 'string' ? item : item.name}`).join('&')
        : ''
  ).slice(0, 400);
const form = (pairs: [string, string][]): Sent => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(pairs).toString(),
});
/** Runs numbered pieces of work, each with dice of its own, a dozen at a time. */
let stream = 0;
async function many(name: string, count: number, work: (dice: Dice, index: number) => Promise<unknown>): Promise<void> {
  const base = (stream += 1_000_003);
  const total = Math.round(count * TURNS);
  const begun = Date.now();
  let index = 0;
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      while (index < total) {
        const mine = index++;
        await work(new Dice(Math.imul(SEED + base, 31) + mine * 7919), mine);
      }
    }),
  );
  console.log(
    `${name}: ${total}, ${((Date.now() - begun) / 1000).toFixed(1)} s, ${memory()} MB, ${failed} bad, slowest ${slowest.took} ms: ${slowest.what.slice(0, 160)}`,
  );
  slowest = { took: 0, what: '' };
}
/** Memory of the server in megabytes. */
function memory(): number {
  try {
    if (process.platform === 'win32')
      return Math.round(
        Number(
          /"([^"]+)"\s*$/
            .exec(execFileSync('tasklist', ['/FI', `PID eq ${site.pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).trim())![1]
            .replace(/\D/g, ''),
        ) / 1024,
      );
    return Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(site.pid)], { encoding: 'utf8' })) / 1024);
  } catch {
    return 0;
  }
}
const login = await ask(
  '/admin/login',
  form([
    ['_action', 'login'],
    ['login', site.login],
    ['password', site.password],
  ]),
);
{
  const answer = await fetch(`${B}/admin/login`, {
    redirect: 'manual',
    ...form([
      ['_action', 'login'],
      ['login', site.login],
      ['password', site.password],
    ]),
    headers: { ...BROWSER, Origin: B, 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  cookie = answer.headers
    .getSetCookie()
    .map((item) => item.split(';')[0])
    .join('; ');
}
if (login.status !== 303) throw new Error('The administrator was not let in.');
const plugins = globSync('plugins/*/plugin.ts')
  .map((name) => name.replaceAll('\\', '/').split('/')[1])
  .sort();
for (const slug of plugins)
  await ask('/admin/plugins', {
    as: 'boss',
    ...form([
      ['_action', 'on'],
      ['slug', slug],
    ]),
  });
await ask('/admin/settings/languages', {
  as: 'boss',
  ...form([
    ['_action', 'save'],
    ['language', 'pl'],
    ['languages[]', 'en'],
  ]),
});
await ask('/admin/content/post/new', {
  as: 'boss',
  ...form([
    ['_action', 'publish'],
    ['title', 'Jawny wpis'],
    ['slug', 'jawny'],
    ['content', '<p>Tekst</p>'],
    ['comments_open', '1'],
  ]),
});
const key =
  /pressa_[\w-]{20,}/.exec(
    (
      await ask('/admin/security', {
        as: 'boss',
        ...form([
          ['_action', 'add-token'],
          ['password', site.password],
          ['token_name', 'Próba'],
          ['writes', '1'],
          ['days', '30'],
        ]),
      })
    ).text,
  )?.[0] ?? '';
if (!key) throw new Error('There is no key for the API.');

/* Names of parameters and fields, read from the code, so a new one is tried by itself */

const slashed = (pattern: string): string[] =>
  globSync(pattern)
    .map((name) => name.replaceAll('\\', '/'))
    .sort();
const read = (names: string[]): string => names.map((name) => readFileSync(name, 'utf8')).join('\n');
const unique = (list: string[]): string[] => [...new Set(list)].sort();
const code = read([...slashed('src/**/*.{ts,astro}'), ...slashed('plugins/*/*.ts'), ...slashed('themes/**/*.astro')]);
const PARAMS = unique([...code.matchAll(/(?:searchParams|query|params)\.(?:get|getAll|has)\('([^']+)'/g)].map((item) => item[1]));
const RETURNS = ['next', 'back', 'to', 'url', 'return', 'returnTo', 'return_to', 'redirect', 'redirect_to', 'RelayState', 'path', 'from'];
const fieldsOf = (text: string): string[] =>
  unique(
    [
      ...text.matchAll(/(?:\.(?:get|getAll|has)|\bread|\btext|\bfield)\('([\w\[\]-]+)'/g),
      ...text.matchAll(/name="([\w\[\]-]+)"/g),
      ...text.matchAll(/\binput\.(\w+)/g),
    ].map((item) => item[1]),
  );
const screens = slashed('src/pages/admin/**/*.astro')
  .map((name) => name.slice(16, -6))
  .filter((name) => !['install', 'logout'].includes(name))
  .map((name) =>
    `/admin/${name
      .replace('[type]', 'post')
      .replace('users/[id]', 'users/1')
      .replace('media/[id]', 'media/1')
      .replace('[role]', 'editor')
      .replace('[plugin]/[screen]', 'forms/forms')
      .replace(/\[[^\]]+\]/g, '1')
      .replace(/\/?index$/, '')}`.replace(/\/$/, ''),
  );
const added = unique([...(await ask('/admin', { as: 'boss' })).text.matchAll(/href="(\/admin\/x\/[\w/-]+)"/g)].map((item) => item[1]));
const routes = plugins.flatMap((slug) =>
  unique([...read(slashed(`plugins/${slug}/*.ts`)).matchAll(/addRoute\(\s*'([^']+)'/g)].map((item) => item[1])).map((name) => ({
    slug,
    address: `/pressa/${slug}/${name.replace('*', '1')}`,
  })),
);
const own = slashed('src/pages/pressa/**/*.ts')
  .map((name) => name.slice(10, -3))
  .filter((name) => !/^pressa\/(deploy|copy|move|config|hub|schedule|hello|litespeed)$/.test(name))
  .map((name) => `/${name.replace(/\[[^\]]+\]/g, '1')}`);
const PUBLIC = [
  '/',
  '/jawny/',
  '/blog/',
  '/kategoria/poradnik/',
  '/tag/x/',
  '/autor/boss/',
  '/en/',
  '/szukaj/',
  '/feed',
  '/sitemap.xml',
  '/robots.txt',
  '/llms.txt',
  '/jawny.md',
  '/uploads/x.jpg',
  '/2026/12/',
  '/nie-ma-tego/',
];
const query = (dice: Dice, names: string[]): string =>
  `?${new URLSearchParams(Array.from({ length: 1 + dice.to(4) }, () => [dice.of(names), value(dice)] as [string, string]))}`;
console.log(`${PARAMS.length} parameters, ${screens.length + added.length} screens, ${routes.length + own.length} addresses`);

/* Queries and addresses to return to */

await many('Public pages', 1500, (dice) =>
  ask(
    `${dice.of([...PUBLIC, ...own, ...routes.map((item) => item.address)])}${dice.chance(0.1) ? encodeURIComponent(value(dice)).slice(0, 2000) : ''}${query(dice, PARAMS)}`,
  ),
);
await many('Screens of the panel', 600, (dice) => ask(`${dice.of([...screens, ...added])}${query(dice, PARAMS)}`, { as: 'boss' }));
await many('Numbers of things', 300, (dice) =>
  ask(
    dice.of([
      '/admin/content/post/',
      '/admin/versions/',
      '/admin/media/',
      '/admin/users/',
      '/admin/open/',
      '/admin/doc/',
      '/admin/ask/',
      '/admin/beside/',
      '/admin/look/',
      '/admin/content/',
      '/admin/api/',
      '/admin/x/',
      '/api/v1/',
      '/api/v1/content/',
      '/api/v1/content/post/',
      '/api/v1/media/',
      '/pressa/share/',
      '/uploads/',
      '/admin/roles/',
    ]) + encodeURIComponent(value(dice)).slice(0, 3000),
    dice.chance(0.8) ? { as: 'boss' } : {},
    'a random number',
  ),
);
const LOGIN = [
  ['_action', 'login'],
  ['login', site.login],
  ['password', site.password],
] as [string, string][];
let returned = 0;
await many('Addresses to return to', (AWAY.length * 6) / TURNS, async (_, index) => {
  const away = AWAY[index % AWAY.length];
  const turn = Math.floor(index / AWAY.length);
  if (turn === 0) {
    for (const name of RETURNS)
      for (const address of ['/jawny/', '/admin/login', '/pressa/comment'])
        await ask(`${address}?${new URLSearchParams({ [name]: away })}`, { as: name.length % 2 ? 'boss' : 'guest' });
  }
  if (turn === 1) await ask(`/admin/login?next=${encodeURIComponent(away)}`, { as: 'boss' });
  if (turn === 2) {
    const answer = await ask(`/admin/sure?next=${encodeURIComponent(away)}`, {
      as: 'boss',
      ...form([
        ['_action', 'sure'],
        ['password', site.password],
        ['next', away],
      ]),
    });
    if (answer.to) returned++;
  }
  if (turn === 3 && index % 4 === 0) {
    const answer = await ask(`/admin/login?next=${encodeURIComponent(away)}`, form([...LOGIN, ['next', away]]));
    if (answer.to) returned++;
  }
  if (turn === 4)
    for (const address of ['/pressa/comment', '/pressa/reaction', '/pressa/poll', ...routes.map((item) => item.address)])
      await ask(address, form(RETURNS.map((name) => [name, away])));
  if (turn === 5)
    for (const name of ['', '/admin', '/jawny'])
      await ask(`${name}${encodeURI(away).replaceAll('%5C', '\\')}`.replace(/^(?!\/)/, '/'), { as: 'boss' });
});
if (!returned) fail('Nobody was sent back after signing in, so nothing has been checked', '');

/* Forms, and bodies that are not what they say they are */

const garbage = (dice: Dice): Sent => {
  const [type, body] = dice.of<[string, string]>([
    ['application/json', '{"a":'],
    ['application/json', 'null'],
    ['application/json', '[]'],
    ['application/json', '"x"'],
    ['application/json', JSON.stringify(json(dice))],
    ['application/x-www-form-urlencoded', '%%%=%E0%A4%A'],
    ['multipart/form-data', 'x'],
    ['multipart/form-data; boundary=x', '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nb'],
    ['multipart/form-data; boundary=x', '--x\r\n\r\n--x--'],
    ['text/plain', 'x'],
    ['', 'x'],
    ['application/octet-stream', '\0\x01'],
    ['text/xml', '<a>'],
    ['application/json; charset=x', '{}'],
  ]);
  return { method: dice.of(['POST', 'POST', 'POST', 'PUT', 'PATCH', 'DELETE']), headers: { 'Content-Type': type || 'x' }, body };
};
const comment = fieldsOf(read(['src/components/Comments.astro', 'src/pages/[...path].astro']));
const filled = (dice: Dice, names: string[]): Sent => {
  const pairs = names.filter(() => dice.chance(0.7)).map((name): [string, string] => [name, value(dice)]);
  if (dice.chance(0.8)) return form(pairs);
  const body = new FormData();
  for (const [name, text] of pairs)
    if (dice.chance(0.15))
      body.append(
        name,
        new File([text], dice.of(['x.png', 'x.svg', '../../x.php', `${MARK}<b>.txt`, 'a'.repeat(300)]), {
          type: dice.of(['', 'image/png', 'image/svg+xml', 'text/html']),
        }),
      );
    else body.append(name, text);
  return { method: 'POST', body };
};
const hidden = async (address: string): Promise<[string, string][]> =>
  [...(await ask(address)).text.matchAll(/<input[^>]*type="hidden"[^>]*name="(stamp|check|work)"[^>]*value="([^"]*)"/g)].map((item) => [
    item[1],
    item[2],
  ]);
const stamps = await hidden('/jawny/');
await new Promise((resolve) => {
  setTimeout(resolve, 1600);
});
await many('Comments', 250, (dice) =>
  ask(
    '/jawny/',
    form([
      ['comment', `${value(dice)} ${value(dice)}`],
      ['author', value(dice) || 'Ola'],
      ['email', dice.chance(0.8) ? `x${dice.to(1e6)}@example.com` : value(dice)],
      ...(dice.chance(0.5) ? [['url', value(dice)] as [string, string]] : []),
      ...(dice.chance(0.2) ? [[dice.of(comment), value(dice)] as [string, string]] : []),
      ...stamps,
    ]),
    '/jawny/ (comment)',
  ),
);
const names = Object.fromEntries(plugins.map((slug) => [slug, fieldsOf(read(slashed(`plugins/${slug}/*.ts`)))]));
await many('Forms of plugins', 1500, (dice) => {
  const { slug, address } = dice.of(routes);
  return ask(address + (dice.chance(0.2) ? query(dice, PARAMS) : ''), {
    ...(dice.chance(0.3) ? garbage(dice) : filled(dice, names[slug])),
    as: dice.chance(0.5) ? 'boss' : 'guest',
  });
});
const ownNames = fieldsOf(read(slashed('src/pages/pressa/**/*.ts')));
await many('Forms of the site', 500, (dice) =>
  ask(
    dice.of([...own, '/', '/jawny/', '/admin/login', '/admin/reset', '/admin/register']),
    dice.chance(0.4) ? garbage(dice) : filled(dice, [...ownNames, ...comment]),
  ),
);

/* The panel: the editor, small questions of scripts, and every screen with an unreadable body */

const api = readFileSync('src/pages/admin/api/[name].ts', 'utf8');
const asked = unique([...api.matchAll(/params\.name === '([\w-]+)'/g)].map((item) => item[1])).filter((name) => name !== 'push');
const askedFields = fieldsOf(api);
await many('Questions of scripts', 900, (dice) =>
  ask(dice.chance(0.8) ? `/admin/api/${dice.of(asked)}${query(dice, PARAMS)}` : dice.of(['/admin/api/live', '/admin/command']), {
    as: 'boss',
    ...(dice.chance(0.3) ? garbage(dice) : filled(dice, askedFields)),
  }),
);
await many('Unreadable bodies', 350, (dice) => ask(dice.of([...screens, ...added]), { as: 'boss', ...garbage(dice) }));
await many('Unknown actions', 250, (dice) =>
  ask(dice.of([...screens, ...added]), {
    as: 'boss',
    ...form([
      ['_action', dice.of(['constructor', '__proto__', 'toString', value(dice)])],
      ...Array.from({ length: 5 }, (): [string, string] => [
        dice.of(['ids[]', 'id', 'a[b][c]', '__proto__[x]', 'constructor[prototype][x]', 'fields[x]', 'terms[category][]', value(dice)]),
        value(dice),
      ]),
    ]),
  }),
);
const editor = [
  'title',
  'slug',
  'content',
  'excerpt',
  'status',
  'published_at',
  'expires_at',
  'parent_id',
  'position',
  'featured_id',
  'author_id',
  'template',
  'password',
  'language',
  'fields[seo_title]',
  'fields[seo_description]',
  'fields[x][]',
  'terms[category][]',
  'terms[tag]',
  'closed[]',
  'coauthors[]',
  'version',
  'sticky',
  'comments_open',
];
await many('The editor', 160, (dice) =>
  ask(`/admin/content/${dice.of(['post', 'page', 'product', 'plan'])}/new`, {
    as: 'boss',
    ...form([
      ['_action', dice.of(['save', 'publish', 'plan'])],
      ['title', value(dice) || 'x'],
      ...editor
        .slice(1)
        .filter(() => dice.chance(0.4))
        .map((name): [string, string] => [name, value(dice)]),
    ]),
  }),
);
await many('Lists', 200, (dice) =>
  ask(dice.of(['/admin/content/post', '/admin/comments', '/admin/media', '/admin/docs']), {
    as: 'boss',
    ...form([
      [
        '_action',
        dice.of(['bulk', 'place', 'save', 'keep', 'forget', 'reply', 'move', 'folder-add', 'folder-save', 'folder', 'put', 'star']),
      ],
      ...['operation', 'ids[]', 'id', 'target', 'name', 'folder', 'to', 'what', 'view', 'row', 'content', 'parent'].map(
        (name): [string, string] => [name, value(dice)],
      ),
    ]),
  }),
);

/* The API */

const bearer = { Authorization: `Bearer ${key}` };
const entry = [
  ...editor.filter((name) => !name.includes('[')),
  'terms',
  'fields',
  'meta',
  'image',
  'author',
  'parent',
  'date',
  'blocks',
  'format',
];
const body = (dice: Dice): string =>
  dice.chance(0.1)
    ? dice.of(['{', 'null', '[]', '""', '1', '{"title":{}}', `${'['.repeat(20_000)}${']'.repeat(20_000)}`])
    : JSON.stringify(Object.fromEntries(entry.filter(() => dice.chance(0.4)).map((name) => [name, json(dice)])));
await many('REST', 1000, (dice) => {
  const address = `/api/v1/${dice.of(['content/post', 'content/page', 'content/product', 'content/post/1', 'content/post/2', 'terms/category', 'terms/tag', 'terms/category/1', 'media', 'media/1', 'folders', 'authors', 'events', 'preview', `content/${encodeURIComponent(value(dice)).slice(0, 500)}`, `terms/${encodeURIComponent(value(dice)).slice(0, 500)}`])}`;
  const headers = dice.chance(0.85) ? bearer : ({} as Record<string, string>);
  return dice.chance(0.4)
    ? ask(
        address +
          query(dice, [
            'page',
            'per_page',
            'search',
            'status',
            'order',
            'orderby',
            'sort',
            'fields',
            'include',
            'language',
            'category',
            'tag',
            'author',
            'after',
            'before',
            'cursor',
            'slug',
            'folder',
            'kind',
          ]),
        { headers },
        '/api/v1',
      )
    : ask(
        address,
        {
          method: dice.of(['POST', 'PATCH', 'PUT', 'DELETE']),
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: body(dice),
        },
        address,
      );
});
const word = (dice: Dice): string => JSON.stringify(value(dice)).replace(/\\u([dD][89abAB])/g, '\\\\u$1');
await many('GraphQL', 350, (dice) =>
  ask('/api/graphql', {
    method: 'POST',
    headers: { ...bearer, 'Content-Type': 'application/json' },
    body: dice.chance(0.2)
      ? body(dice)
      : JSON.stringify({
          query: dice.of([
            `{ entry(type: ${word(dice)}, id: ${word(dice)}) { title } }`,
            `{ entries(type: "post", search: ${word(dice)}, page: ${dice.of([0, -1, 1, 2147483647])}, per_page: ${dice.of([0, -1, 1e6, 2147483647])}) { items { title } } }`,
            `mutation { createEntry(type: "post", input: { title: ${word(dice)}, content: ${word(dice)}, slug: ${word(dice)} }) { id } }`,
            `mutation { updateEntry(type: "post", id: ${dice.of([-1, 0, 1, 2147483647])}, input: { title: ${word(dice)}, date: ${word(dice)} }) { id } }`,
            `{ ${'a{'.repeat(dice.to(3000))}`,
            value(dice),
          ]),
          variables: json(dice),
        }),
  }),
);
const TOOLS = [
  'site_info',
  'list_entries',
  'get_entry',
  'list_terms',
  'search_media',
  'list_media_folders',
  'create_entry',
  'update_entry',
  'suggest_change',
  'trash_entry',
  'list_comments',
  'moderate_comment',
  'constructor',
];
await many('MCP', 350, (dice) =>
  ask('/api/mcp', {
    method: 'POST',
    headers: { ...bearer, 'Content-Type': 'application/json' },
    body: dice.chance(0.2)
      ? body(dice)
      : JSON.stringify({
          jsonrpc: '2.0',
          id: json(dice),
          method: dice.of(['tools/call', 'tools/call', 'tools/call', 'initialize', 'resources/read', 'prompts/get', value(dice)]),
          params: dice.chance(0.1)
            ? json(dice)
            : {
                name: dice.of(TOOLS),
                arguments: Object.fromEntries(
                  ['type', 'id', 'title', 'content', 'status', 'search', 'page', 'version', 'folder', 'taxonomy', 'note']
                    .filter(() => dice.chance(0.6))
                    .map((name) => [name, dice.chance(0.4) ? dice.of([1, 2, 'post', 'draft', 'category']) : json(dice)]),
                ),
              },
        }),
  }),
);

/* Files for import: good ones with random words inside, then cut, mixed and damaged */

const xml = (text: string): string => text.replace(/[&<>"]/g, (letter) => `&#${letter.codePointAt(0)};`);
/** Damages bytes: a piece is cut off, repeated, overwritten or put in another place. */
function damaged(dice: Dice, bytes: Buffer): Buffer {
  let out = Buffer.from(bytes);
  for (let count = dice.chance(0.35) ? 0 : 1 + dice.to(4); count > 0; count--) {
    const [at, size] = [dice.to(out.length + 1), dice.to(200)];
    const kind = dice.to(5);
    if (kind === 0) out = out.subarray(0, at);
    if (kind === 1) out = Buffer.concat([out.subarray(0, at), out.subarray(at + size)]);
    if (kind === 2)
      out = Buffer.concat([out.subarray(0, at), out.subarray(Math.max(0, at - size), at), out.subarray(Math.max(0, at - size))]);
    if (kind === 3 && out.length) for (let times = 0; times < 8; times++) out[dice.to(out.length)] = dice.to(256);
    if (kind === 4) out = Buffer.concat([out.subarray(0, at), Buffer.from(value(dice)), out.subarray(at)]);
  }
  return out;
}
const wxr = (dice: Dice): Buffer => {
  const safe = (): string =>
    dice.chance(0.5) ? `<![CDATA[${value(dice)}]]>` : xml(value(dice)).replace(/[\0-\x08\uD800-\uDFFF\uFFFF]/g, '');
  const items = Array.from(
    { length: 1 + dice.to(5) },
    (_, index) =>
      `<item><title>${safe()}</title><link>${safe()}</link><dc:creator>${safe()}</dc:creator><content:encoded><![CDATA[<p>${value(dice)}</p>${dice.of(TAGS)}<!-- wp:${dice.of(['paragraph', 'image', 'gallery', 'embed', 'x'])} ${dice.of(['{"id":1}', '{', 'null', JSON.stringify(json(dice))])} -->${value(dice)}<!-- /wp:paragraph -->[${dice.of(['gallery ids="1,2"', 'caption', 'x'])}]]]></content:encoded><excerpt:encoded>${safe()}</excerpt:encoded><wp:post_id>${dice.chance(0.6) ? index + 1 : safe()}</wp:post_id><wp:post_date>${safe()}</wp:post_date><wp:post_date_gmt>${safe()}</wp:post_date_gmt><wp:post_name>${safe()}</wp:post_name><wp:status>${dice.of(['publish', 'draft', 'private', 'trash', 'constructor', value(dice).replace(/[<&\0]/g, '')])}</wp:status><wp:post_parent>${dice.of(['0', '1', '2', '-1', 'x'])}</wp:post_parent><wp:menu_order>${safe()}</wp:menu_order><wp:post_type>${dice.of(['post', 'page', 'nav_menu_item', 'attachment', 'constructor', 'book', 'product'])}</wp:post_type><category domain="${dice.of(['category', 'post_tag', '__proto__', 'x'])}" nicename="${xml(value(dice)).replace(/[\0-\x08]/g, '')}">${safe()}</category><wp:postmeta><wp:meta_key>${safe()}</wp:meta_key><wp:meta_value>${dice.of(['a:1:{', 'a:1:{i:0;s:1:"x";}', 'O:8:"stdClass":0:{}', safe()])}</wp:meta_value></wp:postmeta><wp:comment><wp:comment_id>1</wp:comment_id><wp:comment_author>${safe()}</wp:comment_author><wp:comment_content>${safe()}</wp:comment_content><wp:comment_approved>1</wp:comment_approved><wp:comment_date_gmt>${safe()}</wp:comment_date_gmt></wp:comment></item>`,
  ).join('');
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wp="http://wordpress.org/export/1.2/"><channel><title>${safe()}</title><link>https://example.invalid</link><wp:wxr_version>1.2</wp:wxr_version><wp:base_site_url>https://example.invalid</wp:base_site_url><wp:author><wp:author_id>1</wp:author_id><wp:author_login>${safe()}</wp:author_login><wp:author_email>${safe()}</wp:author_email></wp:author><wp:category><wp:term_id>1</wp:term_id><wp:category_nicename>${safe()}</wp:category_nicename><wp:category_parent>${safe()}</wp:category_parent><wp:cat_name>${safe()}</wp:cat_name></wp:category>${items}</channel></rss>`,
  );
};
const docx = (dice: Dice): Buffer => {
  const text = (): string => xml(value(dice)).replace(/[\0-\x08\uD800-\uDFFF\uFFFF]/g, '');
  const NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
  const run = (): string =>
    `<w:r><w:rPr>${dice.of(['', '<w:b/>', '<w:i/>', '<w:vertAlign w:val="superscript"/>'])}</w:rPr><w:t>${text()}</w:t></w:r>`;
  const piece = (depth = 0): string =>
    dice.of([
      () =>
        `<w:p><w:pPr><w:pStyle w:val="${dice.of(['Heading1', 'Quote', text()])}"/><w:outlineLvl w:val="${dice.of(['0', '8', '-1', 'x'])}"/></w:pPr>${run()}${run()}</w:p>`,
      () =>
        `<w:p><w:pPr><w:numPr><w:ilvl w:val="${dice.of(['0', '1', '9', '99999', '-1', 'x'])}"/><w:numId w:val="1"/></w:numPr></w:pPr>${run()}</w:p>`,
      () =>
        `<w:p><w:hyperlink r:id="${dice.of(['r1', 'r2', 'r9'])}">${run()}</w:hyperlink><w:commentRangeStart w:id="0"/>${run()}<w:commentRangeEnd w:id="0"/></w:p>`,
      () => `<w:p><w:r><w:drawing><wp:docPr descr="${text()}"/><a:blip r:embed="${dice.of(['r3', 'r4', 'r9'])}"/></w:drawing></w:r></w:p>`,
      () =>
        depth > 4
          ? run()
          : `<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="${dice.of(['2', '99999999', '-1', 'x'])}"/><w:vMerge/></w:tcPr>${piece(depth + 1)}</w:tc><w:tc>${piece(depth + 1)}</w:tc></w:tr></w:tbl>`,
    ])();
  return makeZip([
    [
      'word/document.xml',
      `<w:document ${NS}><w:body>${Array.from({ length: 1 + dice.to(8) }, () => piece()).join('')}</w:body></w:document>`,
    ],
    [
      'word/_rels/document.xml.rels',
      `<Relationships><Relationship Id="r1" Target="${xml(dice.of([...TAGS, ...AWAY])).replace(/[\t\n]/g, '')}" TargetMode="External"/><Relationship Id="r2" Target="javascript:${MARK}" TargetMode="External"/><Relationship Id="r3" Target="media/a.png"/><Relationship Id="r4" Target="../../../../etc/passwd"/></Relationships>`,
    ],
    [
      'word/styles.xml',
      `<w:styles ${NS}><w:style w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Heading1"/></w:style></w:styles>`,
    ],
    [
      'word/numbering.xml',
      `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    ],
    [
      'word/comments.xml',
      `<w:comments ${NS}><w:comment w:id="0" w:author="${text()}" w:date="${text()}"><w:p w14:paraId="1">${run()}</w:p></w:comment></w:comments>`,
    ],
    ['word/media/a.png', Buffer.from(value(dice))],
  ]);
};
const csv = (dice: Dice): Buffer => {
  const mark = dice.of([',', ';', '\t']);
  const cell = (): string => {
    const text = value(dice);
    return dice.chance(0.7) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const lines = [
    ['title', 'content', 'slug', 'status', 'published_at', 'category', 'id', 'author', 'image'].join(mark),
    ...Array.from({ length: 1 + dice.to(8) }, () => Array.from({ length: 9 }, cell).join(mark)),
  ];
  const text = lines.join(dice.of(['\n', '\r\n', '\r']));
  return dice.chance(0.2) ? Buffer.from(text, 'utf16le') : dice.chance(0.2) ? Buffer.from(text, 'latin1') : Buffer.from(text);
};
const zip = (dice: Dice): Buffer => {
  const names = [
    'manifest.json',
    'content.json',
    'posts.json',
    'settings.json',
    'pressa.json',
    '../../evil.txt',
    '/etc/evil',
    'C:\\evil',
    'uploads/x.png',
    'a/'.repeat(300),
    value(dice),
  ];
  const bytes = makeZip(
    Array.from(
      { length: 1 + dice.to(6) },
      () => [dice.of(names), dice.chance(0.5) ? JSON.stringify(json(dice)) : value(dice)] as [string, string],
    ),
  );
  if (dice.chance(0.2) && bytes.length > 60) bytes.writeUInt32LE(0xffffffff, bytes.length - 22 + dice.of([12, 16]));
  if (dice.chance(0.2)) bytes.writeUInt16LE(0xffff, bytes.length - 12);
  return bytes;
};
const xliff = (dice: Dice): Buffer =>
  Buffer.from(
    `<?xml version="1.0"?><xliff version="1.2"><file original="${dice.of(['post/1', '1', 'x', xml(value(dice)).replace(/[\0-\x08]/g, '')])}" source-language="pl" target-language="${dice.of(['en', 'constructor', 'x'])}"><body><trans-unit id="${dice.of(['title', 'content', '__proto__'])}"><source>${xml(value(dice))}</source><target>${dice.of([value(dice), xml(value(dice))])}</target></trans-unit></body></file></xliff>`,
  );
const loose = (dice: Dice): Buffer => Buffer.from(dice.chance(0.8) ? JSON.stringify(json(dice)) : value(dice));
const picture = (dice: Dice): Buffer =>
  Buffer.concat([
    dice.of([
      Buffer.from('89504e470d0a1a0a0000000d4948445200ffffff00ffffff08060000001f15c489', 'hex'),
      Buffer.from('ffd8ffe000104a46494600010100000100010000ffdb', 'hex'),
      Buffer.from('GIF89a\xff\xff\xff\xff', 'latin1'),
      Buffer.from('RIFF\xff\xff\xff\xffWEBPVP8 ', 'latin1'),
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" on${MARK}="1"><script>1</script><${MARK}/></svg>`),
      Buffer.from('%PDF-1.7\n'),
      Buffer.from('PK\x03\x04', 'latin1'),
    ]),
    Buffer.from(value(dice)),
  ]);
const FILES: [address: string, field: string, name: string[], make: (dice: Dice) => Buffer, fields?: Record<string, string>][] = [
  ['/admin/content/post/import', 'file', ['a.csv'], csv, { _action: 'file' }],
  ['/admin/content/product/import', 'file', ['a.csv'], csv, { _action: 'file' }],
  ['/admin/docs', 'file', ['a.docx'], docx, { _action: 'bring' }],
  ['/admin/docs', 'file', ['a.docx', 'a.md', 'a.html', 'a.txt', 'a.constructor'], zip, { _action: 'bring' }],
  [
    '/admin/docs',
    'file',
    ['a.md', 'a.html', 'a.txt'],
    (dice) => Buffer.from(`${value(dice)}\n\n# ${value(dice)}\n\n${value(dice)}`),
    { _action: 'bring' },
  ],
  ['/admin/x/import-wordpress/import', 'file', ['a.xml'], wxr, { _action: 'check', origin: 'file' }],
  ['/admin/x/import-wordpress/import', 'file', ['a.json'], loose, { _action: 'check', origin: 'ghost' }],
  ['/admin/transfer', 'files', ['a.zip', 'a.json'], zip, { _action: 'content-plan' }],
  ['/admin/transfer', 'files', ['a.zip', 'a.json'], zip, { _action: 'config-compare' }],
  ['/admin/transfer', 'files', ['a.json', 'settings.json'], loose, { _action: 'config-compare' }],
  ['/admin/multilingual', 'file', ['a.xliff'], xliff, { _action: 'import' }],
  ['/admin/translations', 'file', ['a.json'], loose, { _action: 'import' }],
  ['/admin/plugins/install', 'file', ['a.pressa'], zip, { _action: 'file' }],
  ['/admin/themes/install', 'file', ['a.pressa'], zip, { _action: 'file' }],
  ['/admin/figma', 'file', ['a.json'], loose, { _action: 'read' }],
  [
    '/admin/media',
    'files[]',
    ['a.png', 'a.jpg', 'a.gif', 'a.webp', 'a.svg', 'a.pdf', 'a.zip', 'a.php', '../../a.png', `<${MARK}>.png`],
    picture,
    { _action: 'upload' },
  ],
  ['/admin/fonts', 'files', ['a.woff2', 'a.ttf'], picture, { _action: 'save', name: `<${MARK}>`, family: `<${MARK}>` }],
  ['/admin/x/newsletter/newsletter', 'file', ['a.csv'], csv, { _action: 'import' }],
];
const idle = async (): Promise<void> => {
  for (let turn = 0; turn < 60; turn++) {
    if (!/"(running|waiting)"|data-job-status="(running|waiting)"/.test((await ask('/admin/tasks', { as: 'boss' })).text)) return;
    await new Promise((resolve) => {
      setTimeout(resolve, 250);
    });
  }
};
await many('Files', 480, async (dice, index) => {
  const [address, field, called, make, fields] = FILES[index % FILES.length];
  const body = new FormData();
  for (const [name, text] of Object.entries(fields ?? {})) body.append(name, text);
  body.append(field, new File([new Uint8Array(damaged(dice, make(dice)))], dice.of(called)));
  const answer = await ask(address, { method: 'POST', as: 'boss', body }, `${address} (${fields?._action})`);
  if (!answer.to.includes('?file=')) return;
  const file = new URL(answer.to, B).searchParams.get('file')!;
  await ask(answer.to, { as: 'boss' }, `${address} (sheet)`);
  await ask(
    address,
    {
      as: 'boss',
      ...form([
        ['_action', dice.of(['try', 'start'])],
        ['file', file],
        ['mode', 'both'],
        ['status', 'publish'],
        ['map[title]', 'title'],
        ['map[content]', 'content'],
        ['map[slug]', 'slug'],
        ['map[published_at]', 'published_at'],
        ['map[status]', 'status'],
        ['map[author]', 'author'],
      ]),
    },
    `${address} (rows)`,
  );
});
// One job at a time may import, so whole files go through one after another.
const DRAW = new Dice(SEED);
for (let turn = 0; turn < 4 * TURNS; turn++) {
  const body = new FormData();
  body.append('_action', 'check');
  body.append('origin', 'file');
  body.append('file', new File([new Uint8Array(wxr(DRAW))], 'a.xml'));
  await ask('/admin/x/import-wordpress/import', { method: 'POST', as: 'boss', body });
  await ask('/admin/x/import-wordpress/import', {
    as: 'boss',
    ...form([
      ['_action', 'start'],
      ['types', '1'],
      ['authors', '1'],
    ]),
  });
  await idle();
}

/* What has come of it: everything saved is shown on some page */

const maps = (await ask('/sitemap.xml')).text;
const parts = [
  maps,
  ...(await Promise.all([...maps.matchAll(/<loc>[^<]*?(\/sitemap-[^<]+)<\/loc>/g)].map((item) => ask(item[1])))).map((item) => item.text),
];
const saved = unique(
  parts.flatMap((text) =>
    [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((item) => {
      const address = new URL(item[1].replaceAll('&amp;', '&'));
      return address.origin === B ? address.pathname : '';
    }),
  ),
).filter(Boolean);
const lists = [
  '/admin',
  '/admin/content/post',
  '/admin/content/page',
  '/admin/content/product',
  '/admin/comments',
  '/admin/comments?status=spam',
  '/admin/comments?status=pending',
  '/admin/docs',
  '/admin/docs?shelf=all',
  '/admin/media',
  '/admin/activity',
  '/admin/tasks',
  '/admin/users',
  '/admin/undo',
  '/admin/faults',
  '/admin/calendar',
  '/admin/search',
  '/admin/missing',
  '/admin/terms/category',
  '/admin/terms/tag',
  '/feed',
  '/',
  ...added,
  ...screens,
];
const numbers = unique(
  (
    await Promise.all(
      [
        '/admin/content/post',
        '/admin/content/page',
        '/admin/content/post?page=2',
        '/admin/content/post?page=3',
        '/admin/docs?shelf=all',
      ].map((address) => ask(address, { as: 'boss' })),
    )
  ).flatMap((answer) => [...answer.text.matchAll(/\/admin\/(?:content\/\w+|doc)\/\d+/g)].map((item) => item[0])),
);
const visits = [
  ...lists,
  ...saved,
  ...numbers,
  ...numbers.filter((item) => item.includes('/content/')).map((item) => item.replace(/content\/\w+/, 'versions')),
];
await many('Pages after all this', visits.length / TURNS, (_, index) =>
  ask(
    visits[index],
    index < visits.length && (visits[index].startsWith('/admin') || index % 2) ? { as: 'boss' } : {},
    visits[index].replace(/\d+/g, '1'),
  ),
);
if (saved.length < 20) fail('Too little was saved to say anything', saved);

{
  const db = new DatabaseSync(path.join(site.folder, 'pressa.db'), { readOnly: true });
  const kinds = (table: string): string[] =>
    db
      .prepare(`SELECT DISTINCT status FROM ${table}`)
      .all()
      .map((item) => String(item.status));
  const odd = [
    ...kinds('pr_posts').filter((item) => !['publish', 'future', 'draft', 'pending', 'revise', 'private', 'trash'].includes(item)),
    ...kinds('pr_comments').filter((item) => !['approved', 'pending', 'spam', 'trash'].includes(item)),
  ];
  if (odd.length) fail('Things were saved with a state that does not exist', odd);
  db.close();
}
const health = await ask('/pressa/health');
if (health.status !== 200) fail('The server is not well', health);
if (process.env.LOG) writeFileSync(process.env.LOG, site.said());
const lines = unique(
  site
    .said()
    .split('\n')
    .filter((line) => /^\[50\d\]|^\[admin\]|ERR_|heap out of memory/.test(line)),
);
if (lines.length) fail('The server has written of errors', lines.slice(0, 20));
const used = memory();
if (used > 1200) fail(`The server takes ${used} MB of memory`, '');
site.stop();
console.log(failed ? `${failed} faults in ${sent} requests, seed ${SEED}` : `${sent} requests went well, seed ${SEED}, ${used} MB`);
process.exit(failed ? 1 : 0);
