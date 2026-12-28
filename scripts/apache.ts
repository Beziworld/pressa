import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crc32, deflateSync, gunzipSync, gzipSync } from 'node:zlib';

/**
 * Puts the released package on Apache with PHP, the way an owner of a hosting account does, and
 * uses the site over HTTP. The second command needs Docker and nothing from `node_modules`:
 *
 *   node scripts/apache.ts --build            a package signed with a key made for this trial, and two updates of it
 *   node scripts/apache.ts --php 7.4,8.5      installs it on those versions of PHP
 *   node scripts/apache.ts --php 8.5 --online the same, and Node.js is fetched from nodejs.org once
 */
process.chdir(path.join(import.meta.dirname, '..'));
const flag = (name: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? '' : (process.argv[at + 1] ?? '');
};
const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const numbers = version.split('-')[0].split('.').map(Number);
/** The next fixes: one that works and one that does not start. */
const [GOOD, BROKEN] = [1, 2].map((step) => `${numbers[0]}.${numbers[1]}.${numbers[2] + step}`);
const TRIAL = 'release/trial';
const PACKAGE = `release/pressa-${version}`;
const WITH_NODE = `${PACKAGE}-with-node-linux-x64`;

async function build(): Promise<void> {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  execFileSync(process.execPath, ['--no-warnings', 'scripts/package.ts', '--offline', 'linux-x64'], {
    stdio: 'inherit',
    env: { ...process.env, RELEASE_KEY: key, RELEASE_PUBLIC: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') },
  });
  const { tarEntries, tarFile } = await import('../src/core/archive.ts');
  const { FILE_LIST, listFiles } = await import('../src/core/integrity.ts');
  mkdirSync(TRIAL, { recursive: true });
  const signature = (data: Buffer): Buffer => Buffer.from(sign(null, data, privateKey).toString('base64'));
  const keep = (name: string, files: { name: string; data: Buffer }[]): void => {
    const list = Buffer.from(listFiles(name, files));
    const archive = gzipSync(
      tarFile([...files, { name: `pressa-app/${FILE_LIST}`, data: list }, { name: `pressa-app/${FILE_LIST}.sig`, data: signature(list) }]),
      { level: 6 },
    );
    writeFileSync(`${TRIAL}/pressa-${name}.tar.gz`, archive);
    writeFileSync(`${TRIAL}/pressa-${name}.tar.gz.sig`, signature(archive));
  };
  const files = [...tarEntries(gunzipSync(readFileSync(`${PACKAGE}.tar.gz`)))]
    .filter(({ name }) => !name.endsWith('/') && !name.includes(FILE_LIST))
    .map(({ name, data }) => ({ name, data: Buffer.from(data) }));
  let renamed = 0;
  // The same application under a higher number, which it reads from its own code.
  keep(
    GOOD,
    files.map(({ name, data }) => {
      if (name === 'pressa-app/version.json') return { name, data: Buffer.from(JSON.stringify({ version: GOOD })) };
      if (!name.startsWith('pressa-app/app/dist/server/') || !data.includes(`"${version}"`)) return { name, data };
      renamed++;
      return { name, data: Buffer.from(data.toString().replaceAll(`"${version}"`, `"${GOOD}"`)) };
    }),
  );
  if (!renamed) throw new Error('The number of the version was not found in the code.');
  keep(BROKEN, [
    { name: 'index.php', data: files.find(({ name }) => name === 'index.php')!.data },
    { name: 'pressa-app/node.json', data: files.find(({ name }) => name === 'pressa-app/node.json')!.data },
    { name: 'pressa-app/version.json', data: Buffer.from(JSON.stringify({ version: BROKEN })) },
    { name: 'pressa-app/server.mjs', data: Buffer.from('throw new Error("A version that does not start");\n') },
    { name: 'pressa-app/app/empty.mjs', data: Buffer.from('\n') },
  ]);
}

let failed = 0;
const check = (name: string, good: boolean, more: unknown = ''): boolean => {
  if (!good) failed++;
  console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : String(more).slice(0, 600));
  return good;
};
const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
const docker = (args: string[], input?: string): string =>
  execFileSync('docker', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1048576 });
const plain = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ')
    .replace(/&#0?39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
const PASSWORD = 'apache-password-long';
const BROWSER = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36',
  'Accept-Language': 'en',
  Accept: 'text/html,*/*',
};
const form = (values: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values),
});

/** A picture that cannot be made smaller, so its form is as large as it looks. */
function picture(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), randomBytes(width * 3)])));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A browser of one person: keeps cookies and never follows a redirect by itself. */
class Visitor {
  jar = new Map<string, string>();
  base: string;
  constructor(base: string) {
    this.base = base;
  }
  async ask(address: string, init: RequestInit = {}): Promise<Response> {
    const cookie = [...this.jar].map((pair) => pair.join('=')).join('; ');
    const answer = await fetch(this.base + address, {
      redirect: 'manual',
      signal: AbortSignal.timeout(120_000),
      ...init,
      headers: {
        ...BROWSER,
        Origin: new URL(this.base).origin,
        Connection: 'close',
        ...(cookie ? { cookie } : {}),
        ...(init.headers as Record<string, string>),
      },
    });
    for (const line of answer.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.jar.set(name, value);
      else this.jar.delete(name);
    }
    return answer;
  }
  /** Opens a page the way a browser does it: a page that asks to be refreshed is asked for again. */
  async open(address: string, seconds = 90): Promise<{ status: number; text: string; headers: Headers }> {
    let last = { status: 0, text: '', headers: new Headers() };
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) {
      try {
        const answer = await this.ask(address);
        last = { status: answer.status, text: await answer.text(), headers: answer.headers };
        if (answer.status !== 503 || !answer.headers.has('refresh')) return last;
      } catch (error) {
        last.text = String((error as Error).cause ?? error);
      }
    }
    return last;
  }
}

/** Answers in place of GitHub inside of the container, so an update needs no connection and no published release. */
const GITHUB = `
import { existsSync, readdirSync, readFileSync } from 'node:fs';
const real = globalThis.fetch;
const folder = '/home/github';
globalThis.fetch = async (input, init) => {
  const { hostname, pathname } = new URL(typeof input === 'string' ? input : input.url ?? input);
  if (!/(^|\\.)(github|githubusercontent)\\.com$/.test(hostname)) return real(input, init);
  if (pathname.endsWith('/releases')) return Response.json(readdirSync(folder).filter((name) => name.endsWith('.tar.gz')).map((name) => name.slice(7, -7)).map((version) => ({ tag_name: 'v' + version, body: 'Trial', html_url: 'https://github.com/x', published_at: '2026-01-01T00:00:00Z', assets: ['', '.sig'].map((end) => ({ name: 'pressa-' + version + '.tar.gz' + end, browser_download_url: 'https://github.com/x/pressa-' + version + '.tar.gz' + end })) })));
  const file = folder + '/' + pathname.split('/').pop();
  return existsSync(file) ? new Response(readFileSync(file)) : pathname.includes('advisories') ? Response.json([]) : Response.json({});
};
`;

async function trial(php: string, online: boolean): Promise<void> {
  const name = `pressa-apache-${php.replace('.', '')}-${randomBytes(4).toString('hex')}`;
  const image = `php:${php}-apache`;
  const [first, second, third] = [await freePort(), await freePort(), await freePort()];
  const inside = (command: string, { user = 'www-data', env = [] as string[] } = {}): string =>
    docker(['exec', '-u', user, ...env.flatMap((item) => ['-e', item]), name, 'sh', '-c', command]);
  const run = (code: string): string => docker(['exec', '-i', '-u', 'root', name, 'php'], `<?php ${code}`);
  /** Processes of the application that belong to one site. */
  const nodes = (root: string): number[] =>
    JSON.parse(
      run(
        `$found = []; foreach (glob('/proc/[0-9]*/cmdline') as $file) { $words = explode("\\0", (string) @file_get_contents($file)); if (basename($words[0]) === 'node' && in_array('${root}/pressa-app/server.mjs', $words, true)) { $found[] = (int) explode('/', $file)[2]; } } echo json_encode($found);`,
      ),
    );
  const put = (text: string, file: string): void => {
    docker(['exec', '-i', '-u', 'root', name, 'sh', '-c', `cat > '${file}' && chmod 644 '${file}'`], text);
  };
  /** Blocks functions the way a hosting does, in the main settings of PHP. The start of the server that follows ends every process, as a hosting does with idle ones. */
  const limit = async (functions: string): Promise<void> => {
    put(`disable_functions=${functions}\n`, '/usr/local/etc/php/conf.d/zz-limits.ini');
    docker(['restart', '-t', '3', name]);
    for (let turn = 0; turn < 60; turn++) {
      if (
        await fetch(`http://127.0.0.1:${third}/server-is-up.txt`).then(
          (answer) => answer.ok,
          () => false,
        )
      )
        return;
      await wait(250);
    }
    throw new Error('Apache has not started.');
  };

  console.log(`\n== PHP ${php}`);
  // Folders as hosting accounts have them: a data folder fits above the first one, the second may not leave its web folder, and the path of the third is too long for a socket.
  const main = '/home/site/public_html';
  const [walled, blog] = ['/home/konto żółw/public_html', '/home/konto żółw/public_html/blog'];
  const deep = `/home/${'a-long-name-of-an-account-'.repeat(3)}x/public_html`;
  const host = (port: number, root: string, more = ''): string =>
    `Listen ${port}\n<VirtualHost *:${port}>\nDocumentRoot "${root}"\n<Directory "${root}">\nAllowOverride All\nRequire all granted\n</Directory>\n${more}</VirtualHost>\n`;
  const sites =
    host(8001, main) + host(8002, walled, `php_admin_value open_basedir "${walled}"\n`) + host(8003, deep) + host(8004, '/var/www/up');
  docker([
    'create',
    '--name',
    name,
    '-p',
    `127.0.0.1:${first}:8001`,
    '-p',
    `127.0.0.1:${second}:8002`,
    '-p',
    `127.0.0.1:${third}:8004`,
    '-p',
    '127.0.0.1::8003',
    image,
    'sh',
    '-c',
    'a2enmod -q rewrite headers deflate; exec apache2-foreground',
  ]);
  try {
    const draft = mkdtempSync(path.join(tmpdir(), 'pressa-apache-'));
    try {
      writeFileSync(path.join(draft, 'sites.conf'), sites);
      writeFileSync(path.join(draft, 'log.ini'), 'log_errors=On\nerror_log=/var/log/php.log\n');
      docker(['cp', path.join(draft, 'sites.conf'), `${name}:/etc/apache2/sites-enabled/pressa.conf`]);
      docker(['cp', path.join(draft, 'log.ini'), `${name}:/usr/local/etc/php/conf.d/zz-log.ini`]);
    } finally {
      rmSync(draft, { recursive: true, force: true });
    }
    docker(['start', name]);
    inside(
      `mkdir -p '${main}' '${blog}' '${deep}' /home/github /var/www/up && echo up > /var/www/up/server-is-up.txt && touch /var/log/php.log && chmod 666 /var/log/php.log && chown -R www-data:www-data /home`,
      { user: 'root' },
    );
    const copy = (file: string, to: string): void => {
      docker(['cp', file, `${name}:${to}`]);
      inside(`chown -R www-data:www-data '${to}'`, { user: 'root' });
    };
    await limit('');
    console.log(inside('php -v').split('\n')[0]);

    // The way of the owner who copies one file and presses the button. The package lies beside it, as on a server without the internet.
    const boss = new Visitor(`http://127.0.0.1:${first}`);
    copy('release/pressa-setup.php', `${main}/pressa-setup.php`);
    for (const ending of ['.tar.gz', '.tar.gz.sig']) copy(WITH_NODE + ending, `${main}/${path.basename(WITH_NODE)}${ending}`);
    put('SECRET=of-the-owner\n', `${main}/.env`);
    const setup = await boss.open('/pressa-setup.php');
    check(
      'the check of the hosting finds nothing that stops it',
      setup.status === 200 && !/class="bad"/.test(setup.text) && /name="token"/.test(setup.text),
      plain(setup.text),
    );
    const pressed = await boss.ask('/pressa-setup.php', form({ token: /name="token" value="(\w+)"/.exec(setup.text)?.[1] ?? '' }));
    check(
      'the button installs the signed package and cleans up',
      pressed.status === 302 && !/pressa-setup|tar\.gz/.test(inside(`ls -A ${main}`)),
      `${pressed.status} ${plain(await pressed.text())} ${inside(`ls -A ${main}`)}`,
    );

    let page = await boss.open('/');
    check(
      'the first visit leads to the installer',
      page.status === 302 && page.headers.get('location') === '/admin/install',
      `${page.status} ${page.headers.get('location')} ${plain(page.text)}`,
    );
    check(
      'two first visitors start one process',
      (await Promise.all([boss.open('/admin/install'), new Visitor(boss.base).open('/admin/install')])).every(
        ({ status }) => status === 200,
      ) && nodes(main).length === 1,
      nodes(main),
    );
    const based = await boss.ask('/admin/install', form({ _action: 'database', driver: 'sqlite' }));
    check('the installer makes the database', based.status === 303, `${based.status} ${plain(await based.text())}`);
    const made = await boss.ask(
      '/admin/install',
      form({
        _action: 'site',
        language: 'en',
        site_title: 'Site on Apache',
        login: 'boss',
        email: 'boss@example.com',
        account_password: PASSWORD,
        samples: '1',
      }),
    );
    check(
      'the installer makes the site and signs in',
      made.status === 303 && boss.jar.has('pressa_session') && /HttpOnly/i.test(made.headers.getSetCookie().join()),
      `${made.status} ${plain(await made.text())}`,
    );
    const data = run(`echo (include '${main}/pressa-app/config.php')['data'];`);
    check(
      'data lies above the web folder and is closed to other accounts',
      data.startsWith('/home/site/pressa-data-') && inside(`stat -c %a ${data} ${main}/pressa-app/config.php`).trim() === '700\n600',
      data,
    );

    const guest = new Visitor(boss.base);
    page = await guest.open('/');
    check(
      'the front page opens, compressed and without a trace of PHP',
      page.status === 200 &&
        page.text.includes('Site on Apache') &&
        /br|gzip|zstd/.test(page.headers.get('content-encoding') ?? '') &&
        !page.headers.has('x-powered-by'),
      `${page.status} ${JSON.stringify([...page.headers])}`,
    );
    check(
      'the head of a page has no body',
      await guest.ask('/', { method: 'HEAD' }).then(async (answer) => answer.status === 200 && (await answer.text()) === ''),
    );
    const style = /(?:href|src)="(\/_astro\/[^"]+\.(?:css|js))"/.exec(page.text)?.[1] ?? '';
    const asset = await guest.ask(style, { headers: { 'Accept-Encoding': 'gzip' } });
    check(
      'styles are kept for a year, typed and compressed',
      asset.status === 200 &&
        /immutable/.test(asset.headers.get('cache-control') ?? '') &&
        asset.headers.get('x-content-type-options') === 'nosniff' &&
        asset.headers.get('content-encoding') === 'gzip' &&
        /css|javascript/.test(asset.headers.get('content-type') ?? ''),
      `${style} ${asset.status} ${JSON.stringify([...asset.headers])}`,
    );
    const missing = await guest.ask('/there-is-no-such-page/');
    check('a missing page is a page with 404', missing.status === 404 && (await missing.text()).includes('Site on Apache'), missing.status);
    const door = await guest.ask('/admin');
    check(
      'a redirect stays on the site',
      [302, 303].includes(door.status) &&
        /^\/admin\/login|^http:\/\/127\.0\.0\.1:\d+\/admin\/login/.test(door.headers.get('location') ?? ''),
      `${door.status} ${door.headers.get('location')}`,
    );
    const wrong = await guest.ask('/admin/login', form({ _action: 'login', login: 'boss', password: 'not-this-one' }));
    check('a wrong password opens nothing', !guest.jar.has('pressa_session') && wrong.status !== 303, wrong.status);
    boss.jar.clear();
    const signed = await boss.ask('/admin/login', form({ _action: 'login', login: 'boss', password: PASSWORD }));
    check(
      'signing in works',
      signed.status === 303 && (await boss.ask('/admin')).status === 200,
      `${signed.status} ${plain(await signed.text())}`,
    );
    const denied = await guest.ask('/api/v1/me', { headers: { Authorization: 'Bearer not-a-key' } });
    check('the Authorization header reaches the application', denied.status === 401, denied.status);

    const save = async (visitor: Visitor, values: Record<string, string>): Promise<Response> =>
      visitor.ask('/admin/content/post/new', form({ _action: 'publish', ...values }));
    const entry = await save(boss, { title: 'Żółw & "Apache"', slug: 'turtle', content: '<p>Text of the turtle: ąęł 🐢</p>' });
    page = await guest.open('/turtle/');
    check(
      'an entry is saved with every letter',
      entry.status === 303 && page.status === 200 && page.text.includes('ąęł 🐢'),
      `${entry.status} ${page.status}`,
    );
    const long = `${'A long text. '.repeat(400_000)}the end of it`;
    const large = await save(boss, { title: 'Large', slug: 'large', content: `<p>${long}</p>` });
    page = await guest.open('/large/');
    check(
      'a form of five megabytes arrives whole',
      large.status === 303 && page.text.includes('the end of it'),
      `${large.status} ${plain(await large.text())} ${page.status}`,
    );
    const image_ = picture(1100, 900);
    const body = new FormData();
    for (const [key, value] of Object.entries({ id: 'ab'.repeat(16), start: '0', total: String(image_.length), name: 'noise "ż".png' }))
      body.set(key, value);
    body.set('part', new Blob([new Uint8Array(image_)], { type: 'image/png' }), 'part');
    const sent = await boss.ask('/admin/api/part', { method: 'POST', body });
    const upload = await sent.text();
    const address = (/"url":"([^"]+)"/.exec(upload)?.[1] ?? '').replace(/\?.*$/, '');
    const got = await guest.ask(address || '/none');
    const bytes = Buffer.from(await got.arrayBuffer());
    check(
      'a picture of three megabytes is uploaded and comes back unchanged',
      image_.length > 2_900_000 &&
        sent.status === 200 &&
        got.status === 200 &&
        got.headers.get('content-type') === 'image/png' &&
        createHash('sha256').update(bytes).digest('hex') === createHash('sha256').update(image_).digest('hex'),
      `${sent.status} ${upload.slice(0, 200)} ${got.status} ${bytes.length}/${image_.length}`,
    );
    const small = await guest.ask(`${address}?size=thumbnail`);
    check(
      'a smaller picture is made',
      small.status === 200 &&
        /^image\//.test(small.headers.get('content-type') ?? '') &&
        (await small.arrayBuffer()).byteLength < image_.length / 4,
      small.status,
    );
    const part = await guest.ask(address, { headers: { Range: 'bytes=0-7' } });
    check('a part of a file can be asked for', part.status === 206 && (await part.arrayBuffer()).byteLength === 8, part.status);

    let heard = '';
    try {
      const live = await guest.ask('/api/v1/events', { headers: { Accept: 'text/event-stream' }, signal: AbortSignal.timeout(20_000) });
      for await (const piece of live.body!) {
        // The entry is written only after the connection has proved to be open.
        if (!heard) void save(boss, { title: 'News', slug: 'news', content: '<p>News</p>' });
        heard += Buffer.from(piece).toString();
        if (heard.includes('event: content.published')) break;
      }
    } catch (error) {
      heard += String(error);
    }
    check('events come while the connection stays open', heard.startsWith('retry:') && heard.includes('event: content.published'), heard);

    const base = path.posix.basename(data);
    const PRIVATE = [
      'config.php',
      'server.mjs',
      'version.json',
      'node.json',
      'files.json',
      'node/bin/node',
      '.htaccess',
      'app/sbom.cdx.json',
      'app/package.json',
      'app/dist/server/entry.mjs',
      'app/dist/client/',
      'app/dist/client/_astro/../../server/entry.mjs',
      'app/dist/client/_astro/%2e%2e/%2e%2e/server/entry.mjs',
      'app/dist/client/_astro/..%2f..%2fserver/entry.mjs',
      '',
    ].map((file) => `/pressa-app/${file}`);
    const closed = async (visitor: Visitor, places: string[], what: string): Promise<void> => {
      const open: string[] = [];
      // Addresses go out as written, because `fetch` would take the dots away before the server sees them. Apache itself answers 400 to those that lead above the web folder.
      for (const place of places) {
        const code = raw(visitor.base, place);
        if (![400, 403, 404].includes(code)) open.push(`${place} ${code}`);
      }
      check(what, !open.length, open.join(', '));
    };
    await closed(
      guest,
      [
        ...PRIVATE,
        '/.env',
        '/.htaccess',
        '/.user.ini',
        `/${base}/pressa.db`,
        `/../${base}/pressa.db`,
        `/%2e%2e/${base}/.key`,
        '/_astro/',
        '/_astro/../server/entry.mjs',
        '/index.php/../pressa-app/config.php',
      ],
      'nobody opens files of the application, settings or data',
    );

    // What a hosting does to a process: ends it at once, or asks it to go.
    for (const signal of ['KILL', 'TERM']) {
      const [pid] = nodes(main);
      inside(`kill -${signal} ${pid}`);
      for (let turn = 0; turn < 60 && nodes(main).length; turn++) await wait(200);
      const still = await guest.ask(style);
      check(`after ${signal} styles come from Apache alone`, still.status === 200 && nodes(main).length === 0, still.status);
      const crowd = await Promise.all(
        Array.from({ length: 8 }, () =>
          guest
            .ask('/turtle/')
            .then(async (answer) => ({ status: answer.status, again: answer.headers.has('refresh'), text: await answer.text() })),
        ),
      );
      check(
        `after ${signal} everybody sees the page or a word that it is starting`,
        crowd.some(({ status }) => status === 200) &&
          crowd.every(
            ({ status, again, text }) => (status === 200 && text.includes('🐢')) || (status === 503 && again && text.includes('<h1>')),
          ),
        crowd.map(({ status }) => status),
      );
      check(
        `after ${signal} one process is back and people stay signed in`,
        nodes(main).length === 1 && (await boss.ask('/admin')).status === 200,
        nodes(main),
      );
    }

    // Every way of starting programs, with the ones before it blocked.
    const runners = ['proc_open', 'popen', 'exec', 'shell_exec', 'system', 'passthru'];
    for (const [at, way] of runners.entries()) {
      if (!at) continue;
      await limit(runners.slice(0, at).join());
      page = await guest.open('/turtle/');
      check(
        `the application starts through ${way}`,
        page.status === 200 && page.text.includes('🐢') && nodes(main).length === 1,
        `${page.status} ${plain(page.text)}`,
      );
    }
    await limit(runners.join());
    const cron = await guest.ask('/turtle/');
    const told = await cron.text();
    const order = plain(/<pre>([\s\S]*?)<\/pre>/.exec(told)?.[1] ?? '').replace(/^(\* ){5}/, '');
    check(
      'without any of them the owner gets a cron line',
      cron.status === 503 && cron.headers.has('refresh') && order.endsWith('keep-alive > /dev/null 2>&1'),
      `${cron.status} ${plain(told)}`,
    );
    // The command line of a hosting has settings of its own, without these limits.
    for (let turn = 0; turn < 2; turn++) inside(order || 'false', { env: ['PHP_INI_SCAN_DIR='] });
    page = await guest.open('/turtle/', 20);
    check(
      'that line starts the site, once however often it runs',
      page.status === 200 && page.text.includes('🐢') && nodes(main).length === 1,
      `${page.status} ${plain(page.text)} ${nodes(main)}`,
    );
    // Lists of dangerous functions that circulate among administrators.
    for (const blocked of ['curl_exec,curl_multi_exec,parse_ini_file,show_source', 'curl_init', 'fopen,flock']) {
      await limit(blocked);
      const answer = await guest.ask('/turtle/');
      const text = await answer.text();
      check(
        `a hosting without ${blocked} gets an explanation`,
        answer.status === 503 && text.includes('<h1>') && plain(text).includes(blocked.split(',')[0]),
        `${answer.status} ${plain(text)}`,
      );
    }
    await limit(
      'ini_set,set_time_limit,php_uname,getmypid,escapeshellarg,escapeshellcmd,chmod,umask,glob,opcache_invalidate,header_remove,disk_free_space,error_log,sys_get_temp_dir',
    );
    page = await guest.open('/turtle/');
    check(
      'functions it can do without are not missed',
      page.status === 200 && page.text.includes('🐢'),
      `${page.status} ${plain(page.text)}`,
    );
    await limit('');

    // A site in a subfolder of an account closed in its web folder, from the zip unpacked in the panel.
    const unpack = (archive: string, root: string): void => {
      copy(archive, '/home/package.zip');
      inside(`php -r '(new PharData("/home/package.zip"))->extractTo($argv[1], null, true);' '${root}'`);
    };
    unpack(`${WITH_NODE}.zip`, blog);
    const other = new Visitor(`http://127.0.0.1:${second}/blog`);
    const slash = await fetch(other.base, { redirect: 'manual', headers: BROWSER });
    check(
      'the address of a folder gets its slash',
      slash.status === 301 && slash.headers.get('location') === `${other.base}/`,
      `${slash.status} ${slash.headers.get('location')}`,
    );
    page = await other.open('/');
    check(
      'a site in a subfolder starts under open_basedir',
      page.status === 302 && page.headers.get('location') === '/blog/admin/install',
      `${page.status} ${page.headers.get('location')} ${plain(page.text)}`,
    );
    await other.ask('/admin/install', form({ _action: 'database', driver: 'sqlite' }));
    const ready = await other.ask(
      '/admin/install',
      form({
        _action: 'site',
        language: 'en',
        site_title: 'Blog on Apache',
        login: 'boss',
        email: 'boss@example.com',
        account_password: PASSWORD,
        samples: '1',
      }),
    );
    check(
      'redirects and cookies keep to the subfolder',
      ready.status === 303 &&
        ready.headers.get('location') === '/blog/admin' &&
        /pressa_session=[^;]+;.*Path=\/blog(;|$)/i.test(ready.headers.getSetCookie().join('\n')),
      `${ready.status} ${ready.headers.get('location')} ${ready.headers.getSetCookie()}`,
    );
    const wide = await save(other, { title: 'Large', slug: 'large', content: `<p>${long}</p>` });
    page = await other.open('/large/');
    check(
      'a large form arrives there as well',
      wide.status === 303 && page.text.includes('the end of it'),
      `${wide.status} ${page.status}`,
    );
    const own = run(`echo basename((include '${blog}/pressa-app/config.php')['data']);`);
    inside(`mkdir -p '${blog}/pressa-app/${own}/backups' && echo x > '${blog}/pressa-app/${own}/backups/copy.tar.gz'`);
    check('data had to stay in the web folder', inside(`ls -A '${blog}/pressa-app/${own}'`).includes('pressa.db'));
    await closed(
      other,
      [
        ...PRIVATE,
        ...['pressa.db', '.key', 'pressa.log', 'backups/copy.tar.gz', 'pressa.sock', ''].map((file) => `/pressa-app/${own}/${file}`),
      ],
      'and nobody opens it there',
    );

    // The socket of this one lies in the temporary folder.
    unpack(`${online ? PACKAGE : WITH_NODE}.zip`, deep);
    const far = new Visitor(`http://${docker(['port', name, '8003']).split('\n')[0].trim()}`);
    page = await far.open('/', 240);
    check(
      `a site in a long path starts${online ? ' with Node.js it has fetched' : ''}`,
      page.status === 302 &&
        nodes(deep).length === 1 &&
        (!online || /\/node\/bin\/node$/.test(run(`echo (include '${deep}/pressa-app/config.php')['node'];`))),
      `${page.status} ${plain(page.text)}`,
    );

    // Updates, with the list of releases and the packages given by a file in place of GitHub.
    put(GITHUB, '/home/github.mjs');
    for (const file of readdirSync(TRIAL)) copy(`${TRIAL}/${file}`, `/home/github/${file}`);
    inside(`mv /home/github/pressa-${BROKEN}.tar.gz /home/later.tar.gz`, { user: 'root' });
    run(
      `$file = '${main}/pressa-app/config.php'; $config = include $file; $config['env']['NODE_OPTIONS'] = '--import=/home/github.mjs'; file_put_contents($file, '<?php return ' . var_export($config, true) . ';');`,
    );
    await limit('');
    await guest.open('/');
    const present = (): string => (JSON.parse(inside(`cat ${main}/pressa-app/version.json`)) as { version: string }).version;
    const press = (screen: string, values: Record<string, string>): Promise<{ status: number; text: string }> =>
      boss.ask(screen, form(values)).then(async (answer) => ({ status: answer.status, text: plain(await answer.text()) }));
    /** Waits until the version that steps aside has ended, and opens the site again. */
    const renewed = async (old: number): Promise<Awaited<ReturnType<Visitor['open']>>> => {
      for (let turn = 0; turn < 60 && nodes(main).includes(old); turn++) await wait(250);
      return guest.open('/turtle/');
    };
    const intact = async (what: string): Promise<void> => {
      const answer = await press('/admin/tools', { _action: 'files' });
      check(what, answer.status === 303, `${answer.status} ${answer.text}`);
    };
    await intact('the files are those of the signed package');
    let [pid] = nodes(main);
    const asked = await press('/admin/updates', { _action: 'check' });
    const installed = await press('/admin/updates', { _action: 'install' });
    page = await renewed(pid);
    check(
      'an update installs itself and the site goes on',
      asked.status === 303 &&
        installed.status === 303 &&
        present() === GOOD &&
        page.status === 200 &&
        page.text.includes('🐢') &&
        (await boss.open('/admin/updates')).text.includes(GOOD),
      `${asked.status} ${installed.status} ${present()} ${page.status} ${asked.text} ${installed.text}`,
    );
    await intact('the files are those of the new package');
    inside(`mv /home/later.tar.gz /home/github/pressa-${BROKEN}.tar.gz`, { user: 'root' });
    [pid] = nodes(main);
    await press('/admin/updates', { _action: 'check' });
    const bad = await press('/admin/updates', { _action: 'install' });
    page = await renewed(pid);
    check(
      'a version that does not start gives way to the one before it',
      bad.status === 303 &&
        page.status === 200 &&
        page.text.includes('🐢') &&
        present() === GOOD &&
        inside(`cat ${main}/pressa-app/refused.json`).includes(BROKEN),
      `${bad.status} ${bad.text} ${page.status} ${present()}`,
    );
    await intact('and its files are whole again');

    const log = inside('cat /var/log/php.log')
      .split('\n')
      .filter((line) => /PHP |Uncaught/.test(line));
    check(
      'PHP has nothing to complain about',
      !log.length,
      [...new Set(log.map((line) => line.replace(/^\[[^\]]*\] /, '')))].slice(0, 6).join('\n'),
    );
    if (failed) console.log(inside(`tail -n 30 ${data}/pressa.log`));
  } catch (error) {
    check('the trial came to its end', false, (error as Error).stack);
    console.log(spawnSync('docker', ['logs', '--tail', '40', name], { encoding: 'utf8' }).stderr);
  } finally {
    docker(['rm', '-f', '-v', name]);
  }
}
/** The status of an address sent exactly as it is written. */
function raw(base: string, place: string): number {
  const { origin, pathname } = new URL(base);
  const answer = spawnSync(
    'curl',
    [
      '-s',
      '-o',
      process.platform === 'win32' ? 'NUL' : '/dev/null',
      '-w',
      '%{http_code}',
      '--path-as-is',
      '-m',
      '60',
      `${origin}${pathname.replace(/\/$/, '')}${place}`,
    ],
    { encoding: 'utf8' },
  );
  return Number(answer.stdout);
}

if (process.argv.includes('--build')) await build();
const versions = flag('php').split(',').filter(Boolean);
if (versions.length && !existsSync(`${WITH_NODE}.tar.gz.sig`))
  throw new Error('There is no package for the trial. Run node scripts/apache.ts --build first.');
for (const php of versions) await trial(php, process.argv.includes('--online'));
if (versions.length) console.log(failed ? `FAILED ${failed}` : 'all passed');
process.exit(failed ? 1 : 0);
