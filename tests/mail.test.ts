import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { isFault, lineOf, sendBy, wake } from '../plugins/smtp/lines.ts';
import { PRESETS, sendByApi } from '../plugins/smtp/services.ts';
import { checkDomain } from '../src/core/deliverability.ts';
import { get, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { dress, readable } from '../src/core/mail-look.ts';
import { findMail, listMail, nextAttempt, resendMail, retryMail, sendMail, type Message } from '../src/core/mail.ts';
import { encrypt, setOption } from '../src/core/options.ts';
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
  const dns = (records: Record<string, string[]>) => async (name: string) => {
    if (!records[name]) throw fault('ENOTFOUND');
    return records[name].map((record) => [record]);
  };
  const states = async (records: Record<string, string[]>, domain = 'example.com', selector = '') =>
    Object.fromEntries((await checkDomain(domain, selector, dns(records))).map((item) => [item.name, item.state]));
  it('tells good records from missing and careless ones', async () => {
    expect(await states({})).toEqual({ SPF: 'bad', DKIM: 'pending', DMARC: 'bad' });
    expect(
      await states({
        'example.com': ['v=spf1 mx ~all'],
        'google._domainkey.example.com': ['v=DKIM1; p=abc'],
        '_dmarc.example.com': ['v=DMARC1; p=quarantine'],
      }),
    ).toEqual({ SPF: 'ok', DKIM: 'ok', DMARC: 'ok' });
    expect((await states({ 'example.com': ['v=spf1 +all'] })).SPF).toBe('bad');
    expect((await states({ 'example.com': ['v=spf1 mx -all', 'v=spf1 a -all'] })).SPF).toBe('bad');
    expect((await states({ 'own._domainkey.example.com': ['p='] }, 'example.com', 'own')).DKIM).toBe('bad');
  });
  it('takes the policy of the domain above', async () =>
    expect((await states({ '_dmarc.example.com': ['v=DMARC1; p=none'] }, 'news.example.com')).DMARC).toBe('pending'));
  it('refuses what is not a domain', async () => {
    for (const bad of ['', 'a b', 'localhost', '../x']) await expect(checkDomain(bad)).rejects.toThrow();
  });
});

describe('look of messages', () => {
  it('is added while sending, so the log keeps the bare text', async () => {
    await setOption('site_title', 'Ogród & Dom');
    await setOption('mail_footer', 'Main St 1\n<b>x</b>');
    await sendMail({ ...message, html: '<p>See <a href="https://a.example">this</a></p>' });
    const { html, text } = send.mock.calls[0][0];
    expect(html).toContain('Ogród &amp; Dom');
    expect(html).toContain('Main St 1<br>&lt;b&gt;x&lt;/b&gt;');
    expect(html).toMatch(/<a style="color:#[0-9a-f]{6}" href="https:\/\/a\.example">/);
    expect(text).toBe('See this: https://a.example');
    expect((await last()).body).not.toContain('doctype');
    expect(await dress('<!doctype html><p>own</p>')).toBe('<!doctype html><p>own</p>');
  });
  it('never uses a colour nobody can read on white', () => {
    expect(readable('#2145d6')).toBe('#2145d6');
    expect(readable('#ff0')).not.toBe('#ffff00');
    expect(readable('red')).toBe('#2145d6');
  });
});

describe('mail services', () => {
  const letter = { ...message, text: 'Text', from: '"Shop" <shop@example.com>', replyTo: 'ann@example.com' };
  const access = { key: 'k', domain: '', region: 'eu' };
  const answer = (status: number, body = '{}') => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status }));
    vi.stubGlobal('fetch', fetched);
    return fetched;
  };
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('get the sender, the recipient and the address for answers', async () => {
    const hosts: Record<string, string> = {
      brevo: 'api.brevo.com',
      mailgun: 'api.eu.mailgun.net',
      postmark: 'api.postmarkapp.com',
      resend: 'api.resend.com',
      sendgrid: 'api.eu.sendgrid.com',
    };
    for (const [name, host] of Object.entries(hosts)) {
      const fetched = answer(202);
      await sendByApi(name, letter, access);
      const [url, init] = fetched.mock.calls[0];
      expect(new URL(url).host).toBe(host);
      const body = decodeURIComponent(String(init.body));
      for (const part of ['shop@example.com', 'Shop', 'ola@example.com', 'ann@example.com', 'Hello']) expect(body).toContain(part);
      expect(JSON.stringify(init.headers)).toMatch(/k"|YXBpOms=/);
    }
    expect(PRESETS.ses.host({ ...access, region: 'evil.example/' })).toBe('email-smtp.eu-central-1.amazonaws.com');
  });
  it('are asked again only after a passing problem', async () => {
    addFilter('mail.transport', () => ({ name: 'api', send: (item: Message) => sendByApi('resend', item, access) }), 20, 'test');
    await setOption('admin_email', 'shop@example.com');
    answer(503);
    await expect(sendMail(message)).rejects.toThrow('503');
    expect(await last()).toMatchObject({ status: 'retry' });
    answer(403, '{"message":"Domain is not verified"}');
    await expect(sendMail(message)).rejects.toThrow('Domain is not verified');
    expect(await last()).toMatchObject({ status: 'failed' });
  });
});

describe('ways out for letters', () => {
  /** A mail server that only counts: connections, letters and what it was told to refuse. */
  async function post(refuse: { login?: boolean; letter?: string } = {}) {
    const seen = { connections: 0, letters: 0 };
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
      seen.connections++;
      sockets.add(socket);
      socket.on('error', () => undefined);
      let data = false;
      let rest = '';
      socket.write('220 test\r\n');
      socket.on('data', (part) => {
        rest += part.toString();
        for (let at = rest.indexOf('\r\n'); at >= 0; at = rest.indexOf('\r\n')) {
          const line = rest.slice(0, at);
          rest = rest.slice(at + 2);
          if (data) {
            if (line !== '.') continue;
            data = false;
            seen.letters++;
            socket.write('250 ok\r\n');
          } else if (/^EHLO/i.test(line)) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
          else if (/^AUTH/i.test(line)) socket.write(refuse.login ? '535 no\r\n' : '235 ok\r\n');
          else if (/^RCPT/i.test(line) && refuse.letter) socket.write(`${refuse.letter}\r\n`);
          else if (/^DATA/i.test(line)) {
            data = true;
            socket.write('354 go\r\n');
          } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((done) => void server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    return {
      seen,
      settings: (prefix = '') => ({
        [`${prefix}service`]: 'smtp',
        [`${prefix}host`]: '127.0.0.1',
        [`${prefix}port`]: port,
        [`${prefix}security`]: 'none',
        [`${prefix}user`]: 'u',
        [`${prefix}password`]: encrypt('p'),
      }),
      stop: () =>
        new Promise<void>((done) => {
          for (const socket of sockets) socket.destroy();
          server.close(() => done());
        }),
    };
  }
  const letter = { ...message, from: '"Shop" <shop@example.com>' };
  it('carry many letters over one connection', async () => {
    const server = await post();
    const line = lineOf(server.settings());
    for (let count = 0; count < 5; count++) await line.send(letter);
    expect(server.seen).toEqual({ connections: 1, letters: 5 });
    await server.stop();
  });
  it('are changed when the first one is out of order, and only then', async () => {
    const [broken, spare] = [await post({ login: true }), await post()];
    const told: string[] = [];
    const settings = { ...broken.settings(), ...spare.settings('b_') };
    const [first, second] = [lineOf(settings), lineOf(settings, 'b_')];
    wake();
    await sendBy(first, second, letter, (fault) => void told.push(fault));
    const { connections } = broken.seen;
    await sendBy(first, second, letter, (fault) => void told.push(fault));
    // The one that failed rests, so the second letter does not wait for it.
    expect([spare.seen.letters, broken.seen.connections, told.length]).toEqual([2, connections, 1]);
    await expect(sendBy(first, lineOf({}, 'b_'), letter, () => undefined)).rejects.toThrow();
    const strict = await post({ letter: '550 no such person' });
    wake();
    // An address that does not exist is refused by everybody, so the letter is not tried twice.
    await expect(sendBy(lineOf(strict.settings()), second, letter, () => undefined)).rejects.toThrow('550');
    expect(spare.seen.letters).toBe(2);
    await Promise.all([broken.stop(), spare.stop(), strict.stop()]);
  });
  it('count a refused key as a fault of the service, and a refused letter as its own', () => {
    expect(isFault({ responseCode: 550, access: true })).toBe(true);
    expect(isFault({ responseCode: 550 })).toBe(false);
    expect(isFault({ responseCode: 421 })).toBe(true);
    expect(isFault({ code: 'ECONNECTION' })).toBe(true);
  });
});
