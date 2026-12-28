import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { all, run, upsert } from '../src/core/db.ts';
import { saying, sayOnce } from '../src/core/faults.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { listMail, missingMailer, sendMail } from '../src/core/mail.ts';
import { loadOptions } from '../src/core/options.ts';
import { leaveMark, twins, twinWarnings } from '../src/core/twins.ts';
import { freshSite } from './setup.ts';

// Whether the machine that runs the tests can send mail must not matter here.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, existsSync: (place: string) => (place === '/usr/sbin/sendmail' ? false : fs.existsSync(place)) };
});
const store = globalThis as unknown as { __pressaTwin?: { from: number; told: number } };
beforeEach(async () => {
  await freshSite();
  store.__pressaTwin = undefined;
});
afterEach(() => {
  removeOwner('test');
  vi.useRealTimers();
  vi.unstubAllEnvs();
  store.__pressaTwin = undefined;
});

it('says once and in plain words that the server has no program for mail', async () => {
  const letter = { to: 'ola@example.com', subject: 'Hello', html: '<p>Text</p>' };
  const lines: unknown[][] = [];
  for (let turn = 0; turn < 3; turn++) {
    const error = await sendMail(letter).then(
      () => null,
      (reason: Error) => reason,
    );
    expect(error!.message).toMatch(/nie ma programu do wysyłania poczty/);
    const line = saying(['[mail]', error]);
    if (line) lines.push(line);
  }
  expect(lines).toEqual([[expect.stringMatching(/^\[mail\] Serwer nie ma programu[^\n]*$/)]]);
  expect((await listMail({})).items.map((item) => item.status)).toEqual(['failed', 'failed', 'failed']);
  expect(await missingMailer()).toMatch(/SMTP/);
  addFilter('mail.transport', () => ({ name: 'test', send: async () => undefined }), 10, 'test');
  expect(await missingMailer()).toBe('');
});
it('lets every other report through', () => {
  sayOnce('Words said once');
  const error = new Error('Something else');
  expect(saying(['[mail]', error])).toEqual(['[mail]', error]);
  expect([saying(['a', 'Words said once']), saying(['b', 'Words said once'])]).toEqual([['a Words said once'], null]);
});
it('notices a second installation on the same database, and not a second server of the same one', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-05-04T10:00:00.000Z'), toFake: ['Date'] });
  const later = (time: number): void => {
    vi.setSystemTime(Date.now() + time);
  };
  /** Another process beginning its work on this database. */
  const begin = async (): Promise<void> => {
    store.__pressaTwin = undefined;
    await leaveMark();
    await loadOptions();
  };
  await begin();
  later(6e4);
  await begin();
  expect([twins(), (await all("SELECT name FROM {options} WHERE name LIKE 'twin!_%' ESCAPE '!'")).length]).toEqual([[], 1]);

  // Started with another key: at first the mark found here may be old, and the next one is not.
  vi.stubEnv('APP_KEY', 'another-key');
  later(6e4);
  await begin();
  expect(twins()).toEqual([]);
  const mine = store.__pressaTwin;
  vi.stubEnv('APP_KEY', 'test-key');
  later(6e4);
  await begin();
  vi.stubEnv('APP_KEY', 'another-key');
  store.__pressaTwin = mine;
  expect(twins()).toHaveLength(1);
  expect(twinWarnings()[0]).toContain(twins()[0].folder);

  // Once the other one is switched off the warning goes away, and so does its mark.
  later(31 * 6e4);
  expect(twins()).toEqual([]);
  later(864e5);
  await begin();
  expect(await all("SELECT name FROM {options} WHERE name LIKE 'twin!_%' ESCAPE '!'")).toHaveLength(1);
});
it('does not fall over a damaged mark', async () => {
  await leaveMark();
  await upsert('options', ['name'], { name: 'twin_x_seen', value: '{"at":"nonsense"}' });
  await run("UPDATE {options} SET value = 'broken' WHERE name = 'nothing'");
  await loadOptions();
  expect(twins()).toEqual([]);
});
