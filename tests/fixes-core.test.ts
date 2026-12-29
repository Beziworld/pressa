import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { letters } from '../plugins/members/groups.ts';
import { deliver, planIssue, resume } from '../plugins/newsletter/issues.ts';
import { makeInbox } from '../plugins/webhooks/inbox.ts';
import { createBackup, openBackup, restoreBackup } from '../src/core/archive.ts';
import { all, count, get, insert, now, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { askToConfirm, createInvited, inviteLink } from '../src/core/invites.ts';
import { retryMail, type Message } from '../src/core/mail.ts';
import { tellMoved } from '../src/core/moved.ts';
import { pruneOptionLog, watchOptions } from '../src/core/option-log.ts';
import { option, setOption } from '../src/core/options.ts';
import { runOutbox } from '../src/core/outbox.ts';
import { syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost } from '../src/core/posts.ts';
import { alone } from '../src/core/updates.ts';
import { authenticate, createReset, resetOwner, saveUser } from '../src/core/users.ts';
import { account, freshSite, PASSWORD } from './setup.ts';

const sent: Message[] = [];
let broken = false;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  broken = false;
  await setOption('admin_email', 'office@example.com');
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        if (broken) throw Object.assign(new Error('Out of reach'), { code: 'ECONNREFUSED' });
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(async () => {
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
  vi.restoreAllMocks();
});
const to = (address: string): number => sent.filter((message) => message.to === address).length;
/** Moves the clock of waiting letters back, so the next attempt comes at once. */
const hurry = (): Promise<unknown> =>
  run("UPDATE {mail_log} SET next_at = ? WHERE status = 'retry'", new Date(Date.now() - 1000).toISOString());

describe('logins and addresses', () => {
  it('never let one person take the address of another as a login, or the other way round', async () => {
    const boss = await account('boss', 'administrator');
    const ola = await account('ola', 'author');
    const person = { name: '', role: 'author', password: PASSWORD };
    await expect(saveUser({ ...person, login: 'BOSS@example.com', email: 'x@example.com' })).rejects.toThrow('istnieje');
    await expect(saveUser({ ...person, login: ola.login, email: boss.email, password: undefined }, ola.id)).rejects.toThrow('istnieje');
    await expect(saveUser({ ...person, login: boss.email, email: ola.email, password: undefined }, ola.id)).rejects.toThrow('istnieje');
    await expect(createInvited({ ...person, login: boss.email, email: 'y@example.com' })).rejects.toThrow('istnieje');
    // One's own address is a fine login.
    expect(await saveUser({ ...person, login: 'ewa@example.com', email: 'ewa@example.com' })).toBeGreaterThan(0);
  });
  it('are refused in a registration in the same words whether the address is known or not', async () => {
    const boss = await account('boss', 'administrator');
    for (const login of [boss.email, 'nobody@example.com'])
      await expect(askToConfirm({ login, email: 'z@example.com', name: '', password: PASSWORD }, 'author')).rejects.toThrow('zajęty');
  });
  it('open the right account where a clash exists already', async () => {
    const boss = await account('boss', 'administrator');
    const other = await createInvited({ login: 'other', email: 'other@example.com', name: '', role: 'author' });
    await run('UPDATE {users} SET login = ? WHERE id = ?', boss.email, other);
    const link = await inviteLink((await get('SELECT * FROM {users} WHERE id = ?', other)) as never);
    expect((await resetOwner(new URL(link).searchParams.get('token')!))!.id).toBe(other);
    expect((await createReset(boss.email))!.user.id).toBe(boss.id);
    expect((await authenticate(boss.email, PASSWORD))!.id).toBe(boss.id);
    // The owner of the address can still change everything else.
    expect(await saveUser({ login: boss.login, email: boss.email, name: 'Changed', role: 'administrator' }, boss.id)).toBe(boss.id);
  });
  it('leave the person behind an older clash able to sign in when that account came first', async () => {
    const first = await account('first', 'author');
    const ola = await saveUser({ login: 'ola', email: 'ola@example.com', name: '', role: 'author', password: 'another-long-password' });
    await run('UPDATE {users} SET login = ? WHERE id = ?', 'ola@example.com', first.id);
    expect((await authenticate('ola@example.com', 'another-long-password'))!.id).toBe(ola);
    expect((await authenticate('ola@example.com', PASSWORD))!.id).toBe(first.id);
    expect(await authenticate('ola@example.com', 'wrong')).toBeNull();
  });
});

describe('a break of the mail server', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
  it('sends a letter to a group once to each person', async () => {
    await togglePlugin('members', true);
    await account('jan', 'subscriber');
    await account('ewa', 'subscriber');
    const id = await letters.start('Hi', 'Words', { what: 'any', state: 'all' } as never, ['jan@example.com', 'ewa@example.com']);
    expect(id).toBe(2);
    broken = true;
    await letters.send();
    await letters.send();
    broken = false;
    await letters.send();
    await hurry();
    await retryMail();
    await letters.send();
    expect([to('jan@example.com'), to('ewa@example.com')]).toEqual([1, 1]);
  });
  it('tells about a new address of the site once', async () => {
    await account('boss', 'administrator');
    broken = true;
    await tellMoved('https://old.example.com');
    await runOutbox();
    broken = false;
    await runOutbox(Date.now() + 120_000);
    await hurry();
    await retryMail();
    expect(to('boss@example.com')).toBe(1);
  });
});

describe('a restored copy', () => {
  it('does not send again what has gone out since it was made', async () => {
    await account('boss', 'administrator');
    await togglePlugin('newsletter', true);
    await togglePlugin('members', true);
    await setOption('plugin_newsletter', { hourly: 100_000, address: 'Firma' });
    const person = await insert('nl_people', {
      email: 'reader@example.com',
      name: '',
      status: 'active',
      track: 0,
      hour: null,
      language: 'pl',
      source: '',
      consent: '{}',
      misses: 0,
      asked_at: null,
      confirmed_at: now(),
      left_at: null,
      created_at: now(),
    });
    await insert('nl_links', { person_id: person, list_id: 1, joined_at: now() });
    const letter = await savePost({ type: 'newsletter', status: 'draft', title: 'News', content: '<p>Hello</p>' });
    await planIssue('a', letter, { lists: [1], best: false, share: 0, hours: 1, preview: '' }, now());
    await letters.start('Hi', 'Words', { what: 'any', state: 'all' } as never, ['jan@example.com']);
    await insert('mail_log', {
      recipient: 'late@example.com',
      subject: 'Late',
      status: 'retry',
      error: '',
      body: JSON.stringify({ to: 'late@example.com', subject: 'Late', html: '<p>x</p>' }),
      attempts: 1,
      next_at: now(),
      created_at: now(),
      updated_at: now(),
    });
    const copy = await createBackup();
    const all_ = async (): Promise<void> => {
      await deliver();
      await letters.send();
      await retryMail();
    };
    await all_();
    const counts = (): number[] => ['reader@example.com', 'jan@example.com', 'late@example.com'].map(to);
    expect(counts()).toEqual([1, 1, 1]);
    await restoreBackup(openBackup(copy));
    await all_();
    expect(counts()).toEqual([1, 1, 1]);
    const [issue] = await all("SELECT id, status, note FROM {nl_issues} WHERE kind NOT IN ('welcome', 'auto')");
    expect(issue.status).toBe('paused');
    expect(issue.note).not.toBe('');
    // A person who knows that it has not gone out can let it go.
    await resume(Number(issue.id));
    await deliver();
    expect(to('reader@example.com')).toBe(2);
    // What is written after the copy came back goes out as always.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await letters.start('New', 'Words', { what: 'any', state: 'all' } as never, ['jan@example.com']);
    await letters.send();
    expect(to('jan@example.com')).toBe(2);
  });
});

describe('the lock of updates', () => {
  it('is released after a process that is gone, and kept for one that works', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'pressa-lock-'));
    vi.stubEnv('PRESSA_HOME', home);
    const lock = path.join(home, 'updating');
    const held = (owner: object | null): void => {
      mkdirSync(lock, { recursive: true });
      if (owner) writeFileSync(path.join(lock, 'owner.json'), JSON.stringify(owner));
    };
    const work = async (): Promise<string> => 'done';
    try {
      held({ pid: 2 ** 30, host: hostname(), run: 'x' });
      expect(await alone(work)).toBe('done');
      expect(existsSync(lock)).toBe(false);
      held({ pid: process.pid, host: hostname(), run: 'an earlier run' });
      expect(await alone(work)).toBe('done');
      held({ pid: process.ppid, host: hostname(), run: 'x' });
      await expect(alone(work)).rejects.toThrow('już trwa');
      await alone(work).catch(() => undefined);
      expect(existsSync(lock)).toBe(true);
      const old = new Date(Date.now() - 3 * 36e5);
      utimesSync(lock, old, old);
      expect(await alone(work)).toBe('done');
      let inner: unknown;
      await alone(async () => {
        inner = await alone(work).catch((error) => error.message);
      });
      expect(inner).toContain('już trwa');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('data that comes from other programs', () => {
  it('stays out of the history of settings', async () => {
    watchOptions();
    const inbox = await makeInbox('Leads', 'post');
    await setOption('webhook_inboxes', [{ ...inbox, sample: { email: 'private@example.com' } }]);
    await setOption('site_title', 'Other title');
    expect(await count("SELECT COUNT(*) FROM {option_log} WHERE name = 'webhook_inboxes'")).toBe(0);
    await insert('option_log', { name: 'webhook_inboxes', before_value: null, after_value: '[]', user_id: null, created_at: now() });
    await pruneOptionLog();
    expect((await all('SELECT name FROM {option_log}')).map((row) => row.name)).toEqual(['site_title']);
    expect(option('site_title')).toBe('Other title');
  });
});
