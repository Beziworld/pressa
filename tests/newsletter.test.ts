import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  address,
  atHour,
  deliver,
  digest,
  findIssue,
  planIssue,
  readHit,
  resume,
  type Issue,
  type IssueData,
} from '../plugins/newsletter/issues.ts';
import { toLetter, toText } from '../plugins/newsletter/letter.ts';
import { findPerson, importPeople, leave, markOf, personByEmail, type Person } from '../plugins/newsletter/people.ts';
import { readReports } from '../plugins/newsletter/reports.ts';
import { sendByApi } from '../plugins/smtp/services.ts';
import { all, count, get, insert, now, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { savePost, type Post } from '../src/core/posts.ts';
import { sign } from '../src/core/render.ts';
import { freshSite } from './setup.ts';

const sent: Message[] = [];
let answer: (message: Message) => void = () => undefined;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  answer = () => undefined;
  stopPlugin('newsletter');
  await setOption('active_plugins', []);
  await setOption('plugin_newsletter', { hourly: 100_000, address: 'Firma, ul. Prosta 1' });
  await setOption('admin_email', 'office@example.com');
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        answer(message);
        sent.push(message);
      },
    }),
    10,
    'test',
  );
  await togglePlugin('newsletter', true);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const letter = (more = {}): Promise<Post> =>
  savePost({
    type: 'newsletter',
    status: 'draft',
    title: 'Nowości dla {imię|Ciebie}',
    content: '<p>Cześć {imię|czytelniku}, <a href="https://x.pl/a?b=1&amp;c=2">zobacz</a>.</p>',
    ...more,
  });
const people = async (many: number, more = {}): Promise<void> => {
  for (let index = 0; index < many; index++) {
    const id = await insert('nl_people', {
      email: `p${index}@example.com`,
      name: index ? '' : 'Ola Nowak',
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
      ...more,
    });
    await insert('nl_links', { person_id: id, list_id: 1, joined_at: now() });
  }
};
const data = (more: Partial<IssueData> = {}): IssueData => ({ lists: [1], best: false, share: 0, hours: 1, preview: '', ...more });
async function call(
  route: string,
  options: { method?: string; query?: string; fields?: Record<string, string | string[]>; body?: string } = {},
): Promise<{ status: number; to: string; text: string }> {
  const url = new URL(`http://localhost:4321/pressa/newsletter/${route}${options.query ?? ''}`);
  const form = new FormData();
  for (const [name, value] of Object.entries(options.fields ?? {})) for (const one of [value].flat()) form.append(name, one);
  const request = new Request(url, {
    method: options.method ?? 'POST',
    ...(options.method === 'GET' ? {} : { body: options.body ?? form }),
  });
  const response = await pluginRoute(`newsletter/${route}`)!({ request, url, user: null, address: '1.1.1.1', sure: false });
  return { status: response.status, to: response.headers.get('location') ?? '', text: response.status < 300 ? await response.text() : '' };
}
const join = (email: string, more = {}): Promise<{ to: string }> => {
  const stamp = String(Date.now() - 60_000);
  return call('join', { fields: { stamp, check: sign(`newsletter:${stamp}`), email, agree: '1', lists: '1', language: 'pl', ...more } });
};
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 30);
  });

it('signs people up only after they confirm, and tells strangers nothing', async () => {
  expect((await join('Ola@Example.com')).to).toContain('list=sent');
  await settle();
  const ola = (await personByEmail('ola@example.com'))!;
  expect([ola.status, sent.length, sent[0].html.includes(`confirm?p=${markOf(ola.id)}`), JSON.parse(ola.consent).text]).toEqual([
    'pending',
    1,
    true,
    'Chcę dostawać newsletter na podany adres. Wypiszę się w każdej chwili.',
  ]);
  await join('ola@example.com');
  // A program that checks links opens the page and changes nothing.
  expect((await call('confirm', { method: 'GET', query: `?p=${markOf(ola.id)}` })).text).toContain('<form method="post"');
  expect((await findPerson(ola.id))!.status).toBe('pending');
  expect((await call('confirm', { fields: { p: `${ola.id}.forged` } })).status).toBe(404);
  await call('confirm', { fields: { p: markOf(ola.id) } });
  expect([(await join('ola@example.com')).to.includes('list=sent'), (await findPerson(ola.id))!.status, sent.length]).toEqual([
    true,
    'active',
    1,
  ]);
  expect([
    (await join('x')).to.includes('wrong'),
    (await join('y@example.com', { agree: '' })).to.includes('wrong'),
    (await join('y@example.com', { lists: '99' })).to.includes('wrong'),
  ]).toEqual([true, true, true]);
});
it('lets people leave at once and from the oldest letter, also with the button of a mail program', async () => {
  await people(3);
  await planIssue('a', await letter(), data(), now());
  await run("UPDATE {nl_people} SET created_at = '2001-01-01T00:00:00.000Z'");
  await deliver();
  const headers = sent[0].headers!;
  const link = new URL(/<(.+)>/.exec(headers['List-Unsubscribe'])![1]);
  expect([
    headers['List-Unsubscribe-Post'],
    sent[0].html.includes(link.href.replace(/&/g, '&amp;')),
    sent[0].text!.includes(link.href),
  ]).toEqual(['List-Unsubscribe=One-Click', true, true]);
  await planIssue('b', await letter({ title: 'Drugi' }), data(), now());
  const issue = (await findIssue(2))!;
  await address(issue);
  expect((await call('leave', { query: link.search, body: 'List-Unsubscribe=One-Click' })).status).toBe(200);
  expect([
    (await findPerson(1))!.status,
    (await get('SELECT status FROM {nl_sends} WHERE issue_id = 2 AND person_id = 1'))!.status,
  ]).toEqual(['out', 'left']);
  sent.length = 0;
  await deliver();
  expect(sent.map((message) => message.to)).toEqual(['p1@example.com', 'p2@example.com']);
  // Somebody whose data are gone is told the same.
  await run('DELETE FROM {nl_people} WHERE id = 1');
  expect((await call('leave', { query: link.search, body: '' })).text).toContain('Nie wyślemy więcej');
});
it('sends each letter once, however many runs work at a time, and no faster than allowed', async () => {
  await people(120);
  await setOption('plugin_newsletter', { hourly: 1200 });
  await planIssue('a', await letter(), data(), now());
  await Promise.all([deliver(), deliver(), deliver()]);
  expect(sent).toHaveLength(20);
  await setOption('plugin_newsletter', { hourly: 100 });
  for (let turn = 0; turn < 60; turn++) await deliver();
  expect(sent).toHaveLength(100);
  await setOption('plugin_newsletter', { hourly: 100_000 });
  await deliver();
  expect([sent.length, new Set(sent.map((message) => message.to)).size, (await findIssue(1))!.status]).toEqual([120, 120, 'done']);
  expect([
    sent[0].subject,
    sent[1].subject,
    sent[0].html.includes('Cześć Ola'),
    sent[1].html.includes('Cześć czytelniku'),
    await count('SELECT COUNT(*) FROM {mail_log}'),
  ]).toEqual(['Nowości dla Ola', 'Nowości dla Ciebie', true, true, 0]);
});
it('takes away addresses that do not work and stops when many letters come back', async () => {
  await people(200);
  const refuse = (text: string, code: number): never => {
    throw Object.assign(new Error(text), { responseCode: code });
  };
  answer = (message) => {
    if (message.to === 'p3@example.com') refuse('550 5.1.1 User unknown', 550);
    if (message.to === 'p4@example.com') refuse('421 try later', 421);
  };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await planIssue('a', await letter(), data(), now());
  await deliver();
  expect([
    (await personByEmail('p3@example.com'))!.status,
    (await personByEmail('p4@example.com'))!.status,
    await get('SELECT status, tries FROM {nl_sends} WHERE person_id = 5'),
  ]).toMatchObject(['bounced', 'active', { status: 'wait', tries: 1 }]);
  await planIssue('b', await letter(), data(), now());
  answer = (message) => {
    if (Number(/\d+/.exec(message.to)?.[0] ?? 1) % 5 === 0) refuse('550 5.1.1 User unknown', 550);
  };
  sent.length = 0;
  await run("UPDATE {nl_sends} SET status = 'left' WHERE issue_id = 1 AND status = 'wait'");
  await deliver();
  const stopped = (await findIssue(2))!;
  expect([stopped.status, sent.length < 100, /Wraca \d+% listów/.test(stopped.note), sent.at(-1)!.to]).toEqual([
    'paused',
    true,
    true,
    'office@example.com',
  ]);
  // A wrong password is not the fault of any address.
  answer = (message) => {
    if (message.to !== 'office@example.com') refuse('535 5.7.8 Authentication failed', 535);
  };
  await resume(2);
  const before = await count("SELECT COUNT(*) FROM {nl_people} WHERE status = 'bounced'");
  await deliver();
  expect([(await findIssue(2))!.status, await count("SELECT COUNT(*) FROM {nl_people} WHERE status = 'bounced'")]).toEqual([
    'paused',
    before,
  ]);
});
it('tries two subjects and gives the rest the better one', async () => {
  await people(100);
  await planIssue('a', await letter({ title: 'Pierwszy' }), data({ share: 20 }), now(), 'Drugi');
  await deliver();
  const of = (subject: string): number => sent.filter((message) => message.subject === subject).length;
  expect([of('Pierwszy'), of('Drugi'), (await findIssue(1))!.status]).toEqual([20, 20, 'testing']);
  const pixels = sent.filter((message) => message.subject === 'Drugi').map((message) => /open\?l=([^"&]+)/.exec(message.html)![1]);
  for (const mark of pixels.slice(0, 12)) await call('open', { method: 'GET', query: `?l=${mark}` });
  await settle();
  await deliver();
  expect(sent).toHaveLength(40);
  await run('UPDATE {nl_sends} SET sent_at = ? WHERE sent_at IS NOT NULL', new Date(Date.now() - 2 * 36e5).toISOString());
  await deliver();
  await deliver();
  expect([of('Pierwszy'), of('Drugi'), (await findIssue(1))!.status, (await findIssue(1))!.winner]).toEqual([20, 80, 'done', 1]);
});
it('counts without names, and by name only with a consent that can be taken back', async () => {
  await people(2);
  await run('UPDATE {nl_people} SET track = 1 WHERE id = 1');
  await planIssue('a', await letter(), data(), now());
  await deliver();
  const links = sent.map((message) => new URL(/href="([^"]+newsletter\/go[^"]+)"/.exec(message.html)![1].replaceAll('&amp;', '&')));
  expect([links[0].searchParams.has('s'), links[1].searchParams.has('s'), readHit(links[1].searchParams.get('l')!)]).toEqual([
    true,
    false,
    { issue: 1, version: 0, link: 0 },
  ]);
  const click = (url: URL): Promise<{ status: number; to: string }> => call('go', { method: 'GET', query: url.search });
  expect(await Promise.all([click(links[0]), click(links[1]), click(links[1])])).toMatchObject(
    Array(3).fill({ status: 302, to: 'https://x.pl/a?b=1&c=2' }),
  );
  await settle();
  expect([
    (await all('SELECT link, hits FROM {nl_hits}')).map((row) => [row.link, row.hits]),
    (await all('SELECT clicked_at FROM {nl_sends} ORDER BY person_id')).map((row) => !!row.clicked_at),
  ]).toEqual([[[0, 3]], [true, false]]);
  // No address of the site leads anywhere else than a letter says.
  expect((await call('go', { method: 'GET', query: links[1].search.replace(/l=1\.0\.0/, 'l=1.0.1') })).status).toBe(404);
  await call('settings', { fields: { p: markOf(1), do: 'save', lists: '1', name: 'Ola' } });
  expect([(await findPerson(1))!.track, (await all('SELECT clicked_at FROM {nl_sends}')).some((row) => row.clicked_at)]).toEqual([
    0,
    false,
  ]);
});
it('takes lists over from Mailchimp and MailPoet and brings nobody back', async () => {
  await people(1);
  await leave(1);
  const sheet =
    'Email Address,First Name,Last Name,CONFIRM_TIME\n"ada@example.com",Ada,"Lovelace, A.",2020-01-02 10:00:00\np0@example.com,Ola,,\nwrong,x,,\n';
  expect(await importPeople(sheet, { lists: [1], language: 'pl' })).toEqual({ added: 1, updated: 0, skipped: 1, wrong: 1 });
  expect([
    (await personByEmail('ada@example.com'))!.name,
    (await personByEmail('ada@example.com'))!.confirmed_at!.slice(0, 10),
    (await findPerson(1))!.status,
  ]).toEqual(['Ada Lovelace, A.', '2020-01-02', 'out']);
  await importPeople(
    'Email;Imię;Status\nada@example.com;Ada;Unsubscribed\nbob@example.com;Bob;Bounced\neve@example.com;Eve;Subscribed\nnie@example.com;N;Unconfirmed',
    { lists: [1], language: 'pl' },
  );
  expect((await all('SELECT email, status FROM {nl_people} ORDER BY id')).map((row) => `${row.email} ${row.status}`)).toEqual([
    'p0@example.com out',
    'ada@example.com out',
    'bob@example.com bounced',
    'eve@example.com active',
    'nie@example.com pending',
  ]);
  await expect(importPeople('a,b\n1,2', { lists: [1], language: 'pl' })).rejects.toThrow('kolumny');
});
it('welcomes new people step by step and sends a digest only when there is something new', async () => {
  for (const days of [0, 3]) {
    const issue = await planIssue(`w${days}`, await letter({ title: `Dzień ${days}` }), data({ days }), now(), '', 'welcome');
    await run("UPDATE {nl_issues} SET status = 'sending' WHERE id = ?", issue.id);
  }
  await join('ola@example.com');
  const ola = (await personByEmail('ola@example.com')) as Person;
  await Promise.all([call('confirm', { fields: { p: markOf(ola.id) } }), call('confirm', { fields: { p: markOf(ola.id) } })]);
  await settle();
  sent.length = 0;
  await deliver();
  await deliver();
  expect(sent.map((message) => message.subject)).toEqual(['Dzień 0']);
  await run('UPDATE {nl_sends} SET due_at = ? WHERE status = ?', now(), 'wait');
  await deliver();
  expect(sent.map((message) => message.subject)).toEqual(['Dzień 0', 'Dzień 3']);
  expect(await digest('week')).toBeNull();
  await savePost({ type: 'post', status: 'publish', title: 'Wpis & spółka', content: '<p>Treść</p>' });
  const made = (await digest('week')) as Issue;
  expect([made.subject, made.html.includes('Wpis &amp; spółka'), await digest('week')]).toEqual(['Nowości: Wpis & spółka', true, null]);
});
it('writes to people at the hour at which they read', () => {
  const from = Date.parse('2027-01-10T12:30:00Z');
  expect([atHour(from, 13), atHour(from, 9), atHour(from, 23)]).toEqual([
    '2027-01-10T12:30:00.000Z',
    '2027-01-11T08:00:00.000Z',
    '2027-01-10T22:00:00.000Z',
  ]);
});
it('makes letters that mail programs can show and readers can hear', () => {
  const look = { color: '#2145d6', site: 'https://x.pl', page: 'https://x.pl/list/', watch: 'Obejrzyj' };
  const html = toLetter(
    '<div class="columns"><h2>Tytuł</h2><p>Tekst <strong>gruby</strong> &lt;b&gt;</p></div><img src="/uploads/a.jpg" alt="Kot &quot;Mru&quot;" width="2000"><script>alert(1)</script><form><input name="x"><p>w formularzu</p></form><p><a class="button" href="/kup/">Kup</a> <a href="javascript:alert(1)">zły</a></p><iframe src="https://www.youtube-nocookie.com/embed/abc123?x=1"></iframe><p> </p><ol><li>raz</li><li>dwa</li></ol>',
    look,
  );
  expect(html).not.toMatch(/script|form|javascript|columns|<p style="[^"]*">\s*<\/p>/);
  for (const part of [
    'src="https://x.pl/uploads/a.jpg"',
    'alt="Kot &quot;Mru&quot;"',
    'width="560"',
    'href="https://x.pl/kup/"',
    'watch?v=abc123',
    '&lt;b&gt;',
  ])
    expect(html).toContain(part);
  expect(toText(html)).toBe(
    'Tytuł\n\nTekst gruby <b>\n\n[Kot "Mru"]\n\nKup (https://x.pl/kup/) zły\n\n▶ Obejrzyj (https://www.youtube.com/watch?v=abc123)\n\n1. raz\n2. dwa',
  );
});
it('understands reports of mail services and lets nobody else report', async () => {
  const read = (data: unknown): string =>
    readReports(data)
      .map((one) => `${one.email} ${one.kind}`)
      .join();
  expect([
    read({ event: 'hard_bounce', email: 'a@x.pl' }),
    read({ 'event-data': { event: 'failed', severity: 'permanent', recipient: 'b@x.pl' } }),
    read({ RecordType: 'SpamComplaint', Email: 'c@x.pl' }),
    read({ type: 'email.bounced', data: { to: ['d@x.pl'] } }),
    read([
      { event: 'bounce', email: 'e@x.pl', type: 'bounce' },
      { event: 'delivered', email: 'f@x.pl' },
      { event: 'spamreport', email: 'g@x.pl' },
    ]),
    read({ notificationType: 'Bounce', bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'h@x.pl' }] } }),
    read(null),
  ]).toEqual(['a@x.pl hard', 'b@x.pl hard', 'c@x.pl spam', 'd@x.pl hard', 'e@x.pl hard,g@x.pl spam', 'h@x.pl hard', '']);
  await people(1);
  const body = JSON.stringify({ event: 'spam', email: 'P0@example.com' });
  expect((await call('reports', { query: '?key=wrong', body })).status).toBe(404);
  await call('reports', { query: `?key=${sign('newsletter-reports')}`, body });
  expect((await findPerson(1))!.status).toBe('complained');
  await call('settings', { fields: { p: markOf(1), do: 'back' } });
  expect((await findPerson(1))!.status).toBe('complained');
});
it('hands the way out over to every mail service', async () => {
  const bodies: string[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    bodies.push(String(init.body));
    return Response.json({});
  });
  for (const name of ['brevo', 'mailgun', 'postmark', 'resend', 'sendgrid'])
    await sendByApi(
      name,
      { from: 'a@x.pl', to: 'b@x.pl', subject: 's', html: 'h', headers: { 'List-Unsubscribe': '<https://x.pl/leave>' } },
      { key: 'k', domain: '', region: 'eu' },
    );
  expect(bodies.every((body) => /List-Unsubscribe/.test(body) && /x\.pl(\/|%2F)leave/.test(body))).toBe(true);
});
