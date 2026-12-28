import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { codeOf, faultOf } from '../src/admin/advice.ts';
import { secretIn, writeWhole, writeWholeSync } from '../src/core/whole-file.ts';

let folder = '';
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'pressa-files-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

it('puts a file in its place whole, and leaves nothing behind when it cannot', async () => {
  const file = path.join(folder, 'a.txt');
  await writeWhole(file, 'first');
  writeWholeSync(file, Buffer.from('second'));
  expect(readFileSync(file, 'utf8')).toBe('second');
  await expect(writeWhole(path.join(folder, 'missing', 'b.txt'), 'x')).rejects.toThrow();
  expect(() => writeWholeSync(path.join(folder, 'missing', 'b.txt'), 'x')).toThrow();
  expect(readdirSync(folder)).toEqual(['a.txt']);
});
it('makes one secret for everybody and never takes an empty file for one', () => {
  const file = path.join(folder, '.key');
  const secret = secretIn(file);
  expect(secret).toMatch(/^[0-9a-f]{64}$/);
  expect([secretIn(file), secretIn(file)]).toEqual([secret, secret]);
  writeFileSync(file, '');
  const next = secretIn(file);
  expect([next.length, next === secret, secretIn(file)]).toEqual([64, false, next]);
  writeFileSync(file, 'my-own-words\n');
  expect(secretIn(file)).toBe('my-own-words');
  expect(readdirSync(folder)).toEqual(['.key']);
});
it('gives processes that start together one secret', async () => {
  const code = `import { secretIn } from ${JSON.stringify(new URL('../src/core/whole-file.ts', import.meta.url).href)}; process.stdin.once('data', (data) => { const out = []; for (let index = 0; index < 150; index++) { const start = Number(String(data)) + index * 4; while (Date.now() < start); try { out.push(secretIn(process.argv[1] + index)); } catch (error) { out.push(error.message); } } console.log(out.join()); process.exit(0); }); console.log('ready');`;
  const crowd = Array.from({ length: 4 }, () =>
    spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', '--input-type=module', '-e', code, path.join(folder, 'key-')], {
      stdio: ['pipe', 'pipe', 'inherit'],
    }),
  );
  const said = crowd.map(() => '');
  crowd.forEach((child, index) =>
    child.stdout.on('data', (data) => {
      said[index] += data;
    }),
  );
  await expect.poll(() => said.every((text) => text.includes('ready')), { timeout: 20_000 }).toBe(true);
  const ends = crowd.map(
    (child) =>
      new Promise((resolve) => {
        child.once('close', resolve);
      }),
  );
  for (const child of crowd) child.stdin.write(String(Date.now() + 300));
  await Promise.all(ends);
  expect(new Set(said.map((text) => text.replace('ready', '').trim())).size).toBe(1);
  expect(said[0]).not.toContain('could not');
});
it('says in plain words that the disk is full or only for reading', () => {
  expect(faultOf(codeOf({ code: 'ERR_SQLITE_ERROR', errcode: 13 }))?.text).toBe('Na serwerze skończyło się miejsce.');
  expect(faultOf(codeOf({ code: 'ENOSPC' }))?.text).toBe('Na serwerze skończyło się miejsce.');
  expect(faultOf(codeOf({ code: 'ERR_SQLITE_ERROR', errcode: 1032 }))?.text).toBe('Serwer nie pozwala zapisać pliku.');
  expect([codeOf(new Error('x')), codeOf(null), faultOf('')]).toEqual(['', '', null]);
});
