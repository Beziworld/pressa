import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

const PHP = process.env.TEST_PHP ?? 'php';
const args = (process.env.TEST_PHP_ARGS ?? '').split(' ').filter(Boolean);
/** The way without proc_open exists only outside Windows, and it needs PHP with curl. */
const isReady = process.platform === 'linux' && /^curl$/m.test(String(spawnSync(PHP, [...args, '-m'], { encoding: 'utf8' }).stdout ?? ''));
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

it.runIf(isReady).each([['proc_open', ''], ['popen', 'proc_open'], ['exec', 'proc_open,popen'], ['shell_exec', 'proc_open,popen,exec']])('starts the application with %s and shows its secrets to nobody', (_name, disabled) => {
  const root = mkdtempSync(path.join(tmpdir(), 'pressa-'));
  const [home, data] = [path.join(root, 'pressa-app'), path.join(root, 'data')];
  const secret = 'secret-of-this-test';
  let pid = 0;
  try {
    for (const folder of [home, data]) mkdirSync(folder, { mode: 0o700 });
    copyFileSync('hosting/index.php', path.join(root, 'index.php'));
    writeFileSync(path.join(home, 'server.mjs'), SERVER);
    writeFileSync(path.join(data, 'start-0123456789abcdef.env'), 'left behind');
    writeFileSync(path.join(data, 'start-mine.env'), 'of the owner');
    const text = (value: string): string => `'${value.replace(/[\\']/g, '\\$&')}'`;
    writeFileSync(path.join(home, 'config.php'), `<?php return array('data' => ${text(data)}, 'node' => ${text(process.execPath)}, 'secret' => '${secret}', 'port' => 0, 'memory' => 128, 'env' => array('TRICKY' => ${text(VALUE)}));`);
    const run = spawnSync(PHP, [...args, '-d', `disable_functions=${disabled}`, path.join(root, 'index.php'), 'keep-alive'], { encoding: 'utf8', timeout: 30_000 });
    expect(existsSync(path.join(data, 'seen.json')), run.stdout + run.stderr).toBe(true);
    const seen = JSON.parse(readFileSync(path.join(data, 'seen.json'), 'utf8'));
    pid = seen.pid;
    expect(seen).toMatchObject({ TRICKY: VALUE, secret, shown: [] });
    if (disabled) expect(seen.files.filter((name: string) => name.endsWith('.env'))).toEqual(['start-mine.env']);
    expect(readdirSync(data)).not.toContain('ended');
    expect(statSync(path.join(home, 'config.php')).mode & 0o077).toBe(0);
  } finally {
    if (pid) process.kill(pid);
    rmSync(root, { recursive: true, force: true });
  }
}, 40_000);
