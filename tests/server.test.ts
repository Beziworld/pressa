import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countAddress, formsOf, helloAnswer, movedTo, moveAddress, putAddress, readAddress } from '../src/core/address.ts';
import { all, get, insert, now } from '../src/core/db.ts';
import { checkExpiry, domainOfSite, worries, type Expiry } from '../src/core/expiry.ts';
import { clean, dropFault, flushFaults, freshFaults, listFaults, noteFault, pruneFaults } from '../src/core/faults.ts';
import { decrypt, encrypt, option, setOption } from '../src/core/options.ts';
import { findPost, savePost } from '../src/core/posts.ts';
import { backupPassword, sealsHere } from '../src/core/archive.ts';
import { giveSite, makeOffer, offerNow, readOffer, takeSite } from '../src/core/relocate.ts';
import { account, freshSite } from './setup.ts';

beforeEach(freshSite);
const DAY = 864e5;

describe('faults', () => {
  it('are written once with a number, and without people', async () => {
    for (const count of [1, 2, 3]) noteFault([`[mail] retry ${count}`, new Error(`Mailbox ola${count}@example.com is full (${count})`)]);
    noteFault(['[500] GET /kontakt/?token=abc', Object.assign(new TypeError('x is not a function'), { code: 'EACCES' })]);
    noteFault(['plain words 127.0.0.1']);
    const list = await listFaults();
    expect(list.map(({ area, total }) => [area, total]).sort()).toEqual([
      ['mail', 3],
      ['page', 1],
      ['server', 1],
    ]);
    expect(list.find((fault) => fault.area === 'page')).toMatchObject({
      message: 'x is not a function',
      detail: expect.stringMatching(/^GET \/kontakt\/\?token=…[\s\S]*code: EACCES/),
    });
    expect(JSON.stringify(list)).not.toMatch(/ola\d@|127\.0\.0\.1|token=abc/);
    noteFault(['[mail] retry 9', new Error('Mailbox jan@example.com is full (7)')]);
    expect((await listFaults()).find((fault) => fault.area === 'mail')!.total).toBe(4);
    expect(await freshFaults('')).toBe(3);
    await dropFault(list[0].id);
    expect(await freshFaults('')).toBe(2);
    await dropFault();
    expect(await listFaults()).toEqual([]);
  });
  it('leave no secrets in what is kept, and go away after a month', async () => {
    expect(clean('postgres://user:tajne@db Bearer abc.def ?key=1&x=2 a@b.pl')).toBe(
      'postgres://…@db Bearer … ?key=…&x=2 …@….pl'.replace('…@….pl', '…@…'),
    );
    await insert('faults', { mark: 'old', area: 'x', message: 'x', detail: '', total: 1, first_at: '2020-01-01', last_at: '2020-01-01' });
    noteFault(['new']);
    await flushFaults();
    expect([await pruneFaults(), (await listFaults()).length]).toEqual([1, 1]);
  });
});

describe('what runs out', () => {
  const at = (days: number): string => new Date(Date.now() + days * DAY + 6e4).toISOString();
  const found = (more: Partial<Expiry>): string[] => worries({ at: now(), ...more }).map((item) => `${item.what}:${item.urgent}`);
  it('is told in time, and not too early', () => {
    expect(found({ disk: { free: 9e9, total: 5e10 }, certificate: { until: at(60) }, domain: { name: 'a.pl', until: at(90) } })).toEqual(
      [],
    );
    expect(found({ disk: { free: 4e8, total: 5e10 }, certificate: { until: at(10) }, domain: { name: 'a.pl', until: at(20) } })).toEqual([
      'disk:false',
      'certificate:false',
      'domain:false',
    ]);
    expect(found({ disk: { free: 5e7, total: 5e10 }, certificate: { until: at(-1) }, domain: { name: 'a.pl', until: at(-3) } })).toEqual([
      'disk:true',
      'certificate:true',
      'domain:true',
    ]);
    expect(found({ certificate: { until: at(60), problem: 'DEPTH_ZERO_SELF_SIGNED_CERT' } })).toEqual(['certificate:true']);
  });
  it('asks the register about the domain and nothing else', async () => {
    const asked: string[] = [];
    const register = (async (url: string) => {
      asked.push(url);
      return url.endsWith('/example-shop.co.uk')
        ? Response.json({
            events: [
              { eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' },
              { eventAction: 'expiration', eventDate: '2027-05-01T00:00:00Z' },
            ],
          })
        : new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    expect(await domainOfSite('www.example-shop.co.uk', register)).toEqual({
      name: 'example-shop.co.uk',
      until: '2027-05-01T00:00:00.000Z',
    });
    expect(asked).toEqual(['https://rdap.org/domain/co.uk', 'https://rdap.org/domain/example-shop.co.uk']);
    expect([await domainOfSite('127.0.0.1', register), await domainOfSite('localhost', register), asked.length]).toEqual([
      undefined,
      undefined,
      2,
    ]);
  });
  it('writes about each thing once', async () => {
    await setOption('admin_email', 'boss@example.com');
    await setOption('site_url', 'http://localhost:4321');
    const mails = async (): Promise<number> => (await all('SELECT id FROM {mail_log}')).length;
    const fs = await import('node:fs/promises');
    const { free, total } = (await checkExpiry()).disk!;
    expect([typeof fs.statfs, free > 0, total >= free, await mails()]).toEqual(['function', true, true, 0]);
  });
});

describe('another address', () => {
  it('is read from what people type', () => {
    expect([readAddress(' Example.com/ '), readAddress('http://a.pl/blog/')]).toEqual(['https://example.com', 'http://a.pl/blog']);
    for (const wrong of ['', 'https://a.pl/?x=1', 'https://user@a.pl', 'ma spacje.pl'])
      expect(() => readAddress(wrong), wrong).toThrow('pełny adres');
  });
  it('replaces only the address of this site', () => {
    expect(formsOf('https://www.stara.pl')).toEqual(['https://www.stara.pl', 'http://www.stara.pl', 'https://stara.pl', 'http://stara.pl']);
    const put = (text: string): string => putAddress(text, 'http://stara.pl', 'https://nowa.pl');
    expect(put('<a href="https://www.stara.pl/x">http://stara.pl</a> http://stara.pl.')).toBe(
      '<a href="https://nowa.pl/x">https://nowa.pl</a> https://nowa.pl.',
    );
    for (const other of ['http://stara.plus/x', 'http://stara.pl.evil.com', 'http://moja-stara.pl', 'http://stara.pl:8080/'])
      expect(put(other)).toBe(other);
  });
  it('reaches texts, fields, menus and settings, and leads from the old one', async () => {
    await setOption('site_url', 'http://stara.pl');
    const post = await savePost({
      type: 'post',
      title: 'A',
      content: '<p>Adres http://stara.pl/b/ i http://stara.plus</p>',
      status: 'publish',
      meta: { link: { url: 'https://stara.pl/c' } },
    });
    await insert('menus', { name: 'M', items: JSON.stringify([{ label: 'x', url: 'http://stara.pl/d' }]) });
    await setOption('customize_note', { url: 'http://stara.pl/e' });
    expect(await countAddress('http://stara.pl')).toBe(4);
    expect(await moveAddress('https://nowa.pl')).toBe(4);
    expect((await findPost(post.id))!.content).toBe('<p>Adres https://nowa.pl/b/ i http://stara.plus</p>');
    expect([
      (await get('SELECT value FROM {post_meta} WHERE name = ?', 'link'))!.value,
      (await get('SELECT items FROM {menus}'))!.items,
      option('customize_note', null),
    ]).toEqual(['{"url":"https://nowa.pl/c"}', '[{"label":"x","url":"https://nowa.pl/d"}]', { url: 'https://nowa.pl/e' }]);
    const go = (address: string, more: Record<string, string> = {}, method = 'GET'): string => {
      const url = new URL(address);
      return movedTo(new Request(url, { method, headers: { host: url.host, ...more } }), url);
    };
    expect([go('http://stara.pl/b/?x=1'), go('http://nowa.pl/b/'), go('http://inna.pl/'), go('http://stara.pl/b/', {}, 'POST')]).toEqual([
      'https://nowa.pl/b/?x=1',
      '',
      '',
      '',
    ]);
  });
  it('moves people from http to https only when the protocol is known', async () => {
    await setOption('site_url', 'http://a.pl');
    await moveAddress('https://a.pl');
    const url = new URL('http://a.pl/x');
    const ask = (protocol?: string): string =>
      movedTo(new Request(url, { headers: { host: 'a.pl', ...(protocol ? { 'x-forwarded-proto': protocol } : {}) } }), url);
    expect(ask('http')).toBe('');
    vi.stubEnv('TRUST_PROXY', '1');
    expect([ask('http'), ask('https'), ask()]).toEqual(['https://a.pl/x', '', '']);
    vi.unstubAllEnvs();
    expect(helloAnswer('a')).not.toBe(helloAnswer('b'));
  });
});

it('gives the whole site to whoever has the code, once it is asked for the right way', async () => {
  const boss = await account('boss', 'administrator');
  await setOption('site_url', 'http://stara.pl');
  await savePost({ type: 'post', title: 'Wpis', content: '<p>http://stara.pl/x</p>', status: 'publish', author_id: boss.id });
  await setOption('ai_key', encrypt('klucz'));
  // A password for copies does not get in the way of the move and works on the new server.
  await setOption('plugin_backup', { password: encrypt('haslo do kopii') });
  await setOption('backup_sealed', true);
  expect(await giveSite('x'.repeat(32))).toBeNull();
  const code = await makeOffer();
  const { address, secret } = readOffer(code);
  expect(address).toBe('http://stara.pl');
  expect(() => readOffer('http://stara.pl')).toThrow('cały kod');
  expect(await giveSite(`${secret.slice(0, -1)}!`)).toBeNull();
  // The archive says nothing to somebody who listens on the way.
  const sealed = Buffer.from(await new Response((await giveSite(secret))!).arrayBuffer());
  expect(sealed.includes('secret-key') || sealed.includes('Wpis')).toBe(false);
  await freshSite();
  const server = (body: Buffer | null, status = 200) =>
    (async () => new Response(body && new Uint8Array(body), { status })) as unknown as typeof fetch;
  await expect(takeSite(code, 'https://nowa.pl', server(null, 403))).rejects.toThrow('wygasł');
  await expect(takeSite(code, 'https://nowa.pl', server(sealed.subarray(0, sealed.length - 40)))).rejects.toThrow();
  expect((await all('SELECT id FROM {users}')).length).toBe(0);
  expect(await takeSite(code, 'https://nowa.pl', server(sealed))).toBe('http://stara.pl');
  expect([
    (await get('SELECT content FROM {posts} WHERE title = ?', 'Wpis'))!.content,
    option('site_url'),
    decrypt(option('ai_key')),
    offerNow(),
  ]).toEqual(['<p>https://nowa.pl/x</p>', 'https://nowa.pl', 'klucz', null]);
  expect([sealsHere(), backupPassword()]).toEqual([true, 'haslo do kopii']);
});
