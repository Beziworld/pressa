import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

const PHP = process.env.TEST_PHP ?? 'php';
const args = (process.env.TEST_PHP_ARGS ?? '').split(' ').filter(Boolean);
const modules = String(spawnSync(PHP, [...args, '-m'], { encoding: 'utf8' }).stdout ?? '');
const hasPhp = /^curl$/m.test(modules);
/** The way without proc_open exists only outside Windows, and it needs PHP with curl. */
const isReady = process.platform === 'linux' && hasPhp;
const text = (value: string): string => `'${value.replace(/[\\']/g, '\\$&')}'`;
const VALUE = `it's "a" $HOME \`id\` \\ and\na new line ż`;

/** Stands in for the application: notes what it was given and what the list of processes shows at that moment. */
const SERVER = `
import { createServer } from 'node:http';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const { DATA_DIR, PRESSA_LISTEN, PRESSA_SECRET, TRICKY } = process.env;
const commands = readdirSync('/proc').filter((name) => /^\\d+$/.test(name)).map((name) => { try { return readFileSync('/proc/' + name + '/cmdline', 'utf8'); } catch { return ''; } });
writeFileSync(DATA_DIR + '/seen.json', JSON.stringify({ pid: process.pid, TRICKY, secret: PRESSA_SECRET, shown: commands.filter((line) => line.includes(PRESSA_SECRET)), files: readdirSync(DATA_DIR) }));
createServer((request, response) => response.writeHead(request.headers['x-pressa-secret'] === PRESSA_SECRET ? 204 : 403).end()).listen(PRESSA_LISTEN);
`;

/** What the file can do without. The function for quoting also drops letters such as "ż" from paths. */
const SPARE = 'escapeshellarg,getmypid,header_remove,ini_set,opcache_invalidate,php_uname,set_time_limit,sys_get_temp_dir';
it.runIf(isReady).each([
  ['proc_open', ''],
  ['popen', 'proc_open'],
  ['exec', 'proc_open,popen'],
  ['shell_exec', 'proc_open,popen,exec'],
  ['proc_open kept in the folder of the site', '', true],
  ['proc_open and few other functions', SPARE],
])(
  'starts the application with %s and shows its secrets to nobody',
  (name, disabled, kept = false) => {
    const root = mkdtempSync(path.join(tmpdir(), 'pressa żółw-'));
    const [home, data] = [path.join(root, 'pressa-app'), path.join(root, 'data')];
    const secret = 'secret-of-this-test';
    let pid = 0;
    try {
      for (const folder of [home, data]) mkdirSync(folder, { mode: 0o700 });
      copyFileSync('hosting/index.php', path.join(root, 'index.php'));
      writeFileSync(path.join(home, 'server.mjs'), SERVER);
      writeFileSync(path.join(data, 'start-0123456789abcdef.env'), 'left behind');
      writeFileSync(path.join(data, 'start-mine.env'), 'of the owner');
      writeFileSync(
        path.join(home, 'config.php'),
        `<?php return array('data' => ${text(data)}, 'node' => ${text(process.execPath)}, 'secret' => '${secret}', 'port' => 0, 'memory' => 128, 'env' => array('TRICKY' => ${text(VALUE)}));`,
      );
      const run = spawnSync(
        PHP,
        [
          ...args,
          '-d',
          `disable_functions=${disabled}`,
          ...(kept ? ['-d', `open_basedir=${root}`] : []),
          path.join(root, 'index.php'),
          'keep-alive',
        ],
        { encoding: 'utf8', timeout: 30_000 },
      );
      expect(existsSync(path.join(data, 'seen.json')), run.stdout + run.stderr).toBe(true);
      const seen = JSON.parse(readFileSync(path.join(data, 'seen.json'), 'utf8'));
      pid = seen.pid;
      expect(seen).toMatchObject({ TRICKY: VALUE, secret, shown: [] });
      if (!name.startsWith('proc_open')) expect(seen.files.filter((name: string) => name.endsWith('.env'))).toEqual(['start-mine.env']);
      expect(readdirSync(data)).not.toContain('ended');
      expect(statSync(path.join(home, 'config.php')).mode & 0o077).toBe(0);
    } finally {
      if (pid) process.kill(pid);
      rmSync(root, { recursive: true, force: true });
    }
  },
  40_000,
);

it.runIf(hasPhp).each(['curl_exec', 'flock'])(
  'explains to the owner that the hosting blocks %s',
  (name) => {
    const root = mkdtempSync(path.join(tmpdir(), 'pressa-'));
    const [home, data] = [path.join(root, 'pressa-app'), path.join(root, 'data')];
    try {
      for (const folder of [home, data]) mkdirSync(folder);
      copyFileSync('hosting/index.php', path.join(root, 'index.php'));
      writeFileSync(
        path.join(home, 'config.php'),
        `<?php return array('data' => ${text(data)}, 'node' => 'node', 'secret' => 'secret', 'port' => 0, 'memory' => 128, 'env' => array());`,
      );
      const run = spawnSync(PHP, [...args, '-d', `disable_functions=${name}`, path.join(root, 'index.php'), 'keep-alive'], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      expect(run.stdout).toContain('The hosting blocks a required function');
      expect(run.stdout).toContain(name);
      expect(existsSync(path.join(data, 'pressa.log'))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  40_000,
);

it.runIf(/^zlib$/m.test(modules))(
  'unpacks a package in little memory',
  () => {
    const root = mkdtempSync(path.join(tmpdir(), 'pressa-'));
    try {
      const long = `${'folder-with-a-long-name/'.repeat(5)}file.txt`;
      const files: Record<string, Buffer> = {
        'large.bin': Buffer.alloc(60_000_000, 'Pressa '),
        'odd.txt': Buffer.from('ąę'),
        'empty.txt': Buffer.alloc(0),
        'exact.txt': Buffer.alloc(512, 'x'),
        [long]: Buffer.from('deep'),
      };
      mkdirSync(path.join(root, 'to'));
      for (const [name, data] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, 'from', name)), { recursive: true });
        writeFileSync(path.join(root, 'from', name), data);
      }
      expect(
        spawnSync('tar', ['--format=ustar', '-czf', '../package.tar.gz', ...Object.keys(files)], { cwd: path.join(root, 'from') }).status,
      ).toBe(0);
      const unpack = /function unpack_to[\s\S]*?\n\}\n/.exec(readFileSync('hosting/pressa-setup.php', 'utf8'))![0];
      writeFileSync(
        path.join(root, 'unpack.php'),
        `<?php ${unpack} unpack_to(${text(path.join(root, 'package.tar.gz'))}, ${text(path.join(root, 'to'))}); echo 'done';`,
      );
      const run = spawnSync(PHP, [...args, '-d', 'memory_limit=16M', path.join(root, 'unpack.php')], { encoding: 'utf8', timeout: 60_000 });
      expect(run.stdout, run.stderr).toBe('done');
      for (const [name, data] of Object.entries(files)) expect(readFileSync(path.join(root, 'to', name)).equals(data), name).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  90_000,
);

it('gives the module of PHP 7 and the one of PHP 8 the same settings', () => {
  const [eight, seven] = ['mod_php.c', 'mod_php7.c'].map(
    (name) => readFileSync('hosting/.htaccess', 'utf8').split(`<IfModule ${name}>`)[1]?.split('</IfModule>')[0],
  );
  expect(eight).toContain('enable_post_data_reading off');
  expect(seven).toBe(eight);
});
