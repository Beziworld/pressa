import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { codeOf, faultOf } from '../src/admin/advice.ts';
import { secretIn, writeWhole, writeWholeSync } from '../src/core/whole-file.ts';

let folder = '';
beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), 'pressa-files-')); });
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
it('says in plain words that the disk is full or only for reading', () => {
  expect(faultOf(codeOf({ code: 'ERR_SQLITE_ERROR', errcode: 13 }))?.text).toBe('Na serwerze skończyło się miejsce.');
  expect(faultOf(codeOf({ code: 'ENOSPC' }))?.text).toBe('Na serwerze skończyło się miejsce.');
  expect(faultOf(codeOf({ code: 'ERR_SQLITE_ERROR', errcode: 1032 }))?.text).toBe('Serwer nie pozwala zapisać pliku.');
  expect([codeOf(new Error('x')), codeOf(null), faultOf('')]).toEqual(['', '', null]);
});
