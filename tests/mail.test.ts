import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDomain } from '../src/core/deliverability.ts';
import { get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { findMail, listMail, nextAttempt, resendMail, retryMail, sendMail, type Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { exportPerson, erasePerson } from '../src/core/privacy.ts';
import { account, freshSite } from './setup.ts';

const send = vi.fn<(message: Message) => Promise<void>>();
const fault = (code: string, responseCode?: number) => Object.assign(new Error(code), { code, responseCode });
const last = async () => (await listMail({})).items[0];
beforeEach(async () => {
  await freshSite();
  removeOwner('test');
  send.mockReset().mockResolvedValue();
  addFilter('mail.transport', () => ({ name: 'test', send }), 10, 'test');
});
const message = { to: 'ola@example.com', subject: 'Hello', html: '<p>Text</p>' };

describe('mail log', () => {
  it('remembers what was sent, but not the text of private messages', async () => {
    await sendMail(message);
    expect(await last()).toMatchObject({ recipient: 'ola@example.com', status: 'sent', attempts: 1 });
    await sendMail({ ...message, html: '<p>token-123</p>', private: true });
    expect(JSON.stringify(await last())).not.toContain('token-123');
    expect(send.mock.calls[1][0]).not.toHaveProperty('private');
    await expect(resendMail((await last()).id)).rejects.toThrow();
  });
  it('repeats after a passing problem and gives up after a lasting one', async () => {
    send.mockRejectedValue(fault('ECONNECTION'));
    await expect(sendMail(message)).rejects.toThrow();
    const { id } = await last();
    expect(await findMail(id)).toMatchObject({ status: 'retry', attempts: 1 });
    expect(await retryMail()).toBe('');
    await run("UPDATE {mail_log} SET next_at = '2000-01-01T00:00:00.000Z'");
    await retryMail();
    expect(await findMail(id)).toMatchObject({ status: 'retry', attempts: 2 });
    await run("UPDATE {mail_log} SET next_at = '2000-01-01T00:00:00.000Z'");
    send.mockResolvedValue();
    await Promise.all([retryMail(), retryMail()]);
    expect(await findMail(id)).toMatchObject({ status: 'sent', attempts: 3 });
    expect(send).toHaveBeenCalledTimes(3);

    send.mockRejectedValue(fault('EAUTH', 535));
    await expect(sendMail(message)).rejects.toThrow();
    expect(await last()).toMatchObject({ status: 'failed', next_at: null });
    expect(nextAttempt(5)).toBeNull();
  });
  it('writes only to accounts from a test copy', async () => {
    await account('admin', 'administrator');
    await setOption('environment', 'test');
    await sendMail(message);
    expect(await last()).toMatchObject({ status: 'held' });
    await sendMail({ ...message, to: 'admin@example.com' });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('is a part of the data of a person', async () => {
    await sendMail(message);
    await sendMail({ ...message, to: 'boss@example.com', html: '<p>ola@example.com asked</p>' });
    expect((await exportPerson('ola@example.com')).mail).toHaveLength(1);
    await erasePerson('ola@example.com');
    expect(await get('SELECT id FROM {mail_log}')).toBeUndefined();
  });
});

describe('records of a domain', () => {
  const dns = (records: Record<string, string[]>) => async (name: string) => { if (!records[name]) throw fault('ENOTFOUND'); return records[name].map((record) => [record]); };
  const states = async (records: Record<string, string[]>, domain = 'example.com', selector = '') => Object.fromEntries((await checkDomain(domain, selector, dns(records))).map((item) => [item.name, item.state]));
  it('tells good records from missing and careless ones', async () => {
    expect(await states({})).toEqual({ SPF: 'bad', DKIM: 'pending', DMARC: 'bad' });
    expect(await states({ 'example.com': ['v=spf1 mx ~all'], 'google._domainkey.example.com': ['v=DKIM1; p=abc'], '_dmarc.example.com': ['v=DMARC1; p=quarantine'] })).toEqual({ SPF: 'ok', DKIM: 'ok', DMARC: 'ok' });
    expect((await states({ 'example.com': ['v=spf1 +all'] })).SPF).toBe('bad');
    expect((await states({ 'example.com': ['v=spf1 mx -all', 'v=spf1 a -all'] })).SPF).toBe('bad');
    expect((await states({ 'own._domainkey.example.com': ['p='] }, 'example.com', 'own')).DKIM).toBe('bad');
  });
  it('takes the policy of the domain above', async () => expect((await states({ '_dmarc.example.com': ['v=DMARC1; p=none'] }, 'news.example.com')).DMARC).toBe('pending'));
  it('refuses what is not a domain', async () => { for (const bad of ['', 'a b', 'localhost', '../x']) await expect(checkDomain(bad)).rejects.toThrow(); });
});
