import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillReply } from '../plugins/support/admin.ts';
import { freshText, isAutomatic, parseLetter, receive, type Incoming } from '../plugins/support/mail.ts';
import {
  addEntry,
  closeOld,
  entriesOf,
  findTicket,
  health,
  idFromTag,
  keepFile,
  markOf,
  noteCheck,
  openTicket,
  readKept,
  tagOf,
  ticketBy,
  type Ticket,
} from '../plugins/support/model.ts';
import { afterArticle, answer, centerHtml, statusHtml, suggest, treeHtml } from '../plugins/support/pages.ts';
import { trapHtml } from '../src/core/antispam.ts';
import { all, count, insert, now, run } from '../src/core/db.ts';
import { addFilter, doAction, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { encrypt, option, setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, saveTerm, savePost, type Post } from '../src/core/posts.ts';
import { updateIndex } from '../src/core/search.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

const sent: Message[] = [];
let boss: User;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  stopPlugin('support');
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  await setOption('plugin_support', { mailbox: 'help@example.com', notify: 'team@example.com' });
  await togglePlugin('support', true);
  boss = await account('boss', 'administrator');
  addFilter(
    'mail.transport',
    () => ({
      name: 'test',
      send: async (message) => {
        sent.push(message);
      },
    }),
    10,
    'test',
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});

let turn = 0;
const mail = (more: Partial<Incoming> = {}): Incoming => ({
  from: { address: 'ola@example.org', name: 'Ola' },
  subject: 'Nie działa',
  text: 'Dzień dobry, nie działa.',
  id: `<m${++turn}@example.org>`,
  references: '',
  headers: {},
  files: [],
  ...more,
});
const last = async (): Promise<Ticket> => (await all<Ticket>('SELECT * FROM {hd_tickets} ORDER BY id DESC LIMIT 1'))[0];
const trap = (purpose: string): Record<string, string> => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 5000);
  const html = trapHtml(purpose);
  clock.mockRestore();
  return Object.fromEntries([...html.matchAll(/name="(stamp|check)" value="([^"]*)"/g)].map((match) => [match[1], match[2]]));
};
async function call(
  path: string,
  fields: Record<string, string | File>,
  more: { address?: string; user?: User | null; accept?: string } = {},
): Promise<Response> {
  const url = new URL(`https://example.com/pressa/support/${path}`);
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return pluginRoute(`support/${path}`)!({
    request: new Request(url, { method: 'POST', body: form, headers: more.accept ? { accept: more.accept } : {} }),
    url,
    user: more.user ?? null,
    address: more.address ?? `10.1.0.${++turn}`,
    sure: false,
  });
}
const article = (title: string, content: string, more: object = {}): Promise<Post> =>
  savePost({ type: 'pomoc', status: 'publish', title, content: `<p>${content}</p>`, author_id: boss.id, ...more });

describe('requests', () => {
  it('come from the form once, tell both sides, and never show the link to whoever has typed the address', async () => {
    const fields = {
      ...trap('form'),
      subject: 'Faktura',
      text: 'Proszę o fakturę',
      email: 'Ola@Example.org',
      name: 'Ola',
      language: 'pl',
      page: '0',
      files: new File(['x'], 'nota.txt'),
    };
    const places = [(await call('open', fields)).headers.get('location')!, (await call('open', fields)).headers.get('location')!];
    expect([places[0] === places[1], places[0].includes('said=sent'), places[0].includes('ticket=')]).toEqual([true, true, false]);
    const ticket = await last();
    expect([await count('SELECT COUNT(*) FROM {hd_tickets}'), ticket.status, ticket.email]).toEqual([1, 'new', 'ola@example.org']);
    expect(sent.map((one) => one.to)).toEqual(['ola@example.org', 'team@example.com']);
    expect([sent[0].subject.endsWith(tagOf(ticket.id)), sent[0].replyTo, sent[0].headers!['Auto-Submitted']]).toEqual([
      true,
      'help@example.com',
      'auto-generated',
    ]);
    const [first] = await entriesOf(ticket.id, true);
    expect([first.files[0].name, readKept(first.files[0].file)!.toString(), readKept('../../options')]).toEqual(['nota.txt', 'x', null]);
    expect((await call('open', { ...fields, stamp: '', text: 'inne' })).headers.get('location')).toContain('problem=slow');
  });
  it('open only with their own link', async () => {
    const { ticket } = await openTicket({
      key: 'a',
      subject: 'A',
      name: 'Ola',
      email: 'ola@example.org',
      language: 'pl',
      origin: 'form',
      text: 'x',
    });
    expect([
      (await ticketBy(markOf(ticket.id)))?.id,
      await ticketBy(`${ticket.id}.x`),
      await ticketBy(markOf(ticket.id).replace(/^\d+/, '99')),
    ]).toEqual([ticket.id, null, null]);
    const kept = (await keepFile('a.txt', Buffer.from('tajne')))!;
    const note = await addEntry(ticket, { kind: 'note', author: 'Boss', text: 'n', files: [kept] });
    const file = (more: object): Promise<Response> => {
      const url = new URL(`https://example.com/pressa/support/file?message=${note}&at=0&ticket=${markOf(ticket.id)}`);
      return pluginRoute('support/file')!({
        request: new Request(url),
        url,
        user: null,
        address: '',
        sure: false,
        ...more,
      }) as Promise<Response>;
    };
    // A note belongs to the staff, and so do its files.
    expect([(await file({})).status, await (await file({ user: boss })).text()]).toEqual([404, 'tajne']);
    expect((await entriesOf(ticket.id, false)).map((entry) => entry.kind)).toEqual(['customer']);
    expect(await keepFile('wirus.exe', Buffer.from('MZ'))).toBeNull();
  });
  it('wait for a customer after an answer, wake up with a reply, and close by themselves', async () => {
    const { ticket } = await openTicket({
      key: 'a',
      subject: 'A',
      name: 'Ola',
      email: 'ola@example.org',
      language: 'pl',
      origin: 'form',
      text: 'x',
    });
    await addEntry(ticket, { kind: 'staff', author: 'Boss', userId: boss.id, text: 'y' });
    expect(await findTicket(ticket.id)).toMatchObject({ status: 'waiting', assignee_id: boss.id });
    await run('UPDATE {hd_tickets} SET updated_at = ?', new Date(Date.now() - 20 * 864e5).toISOString());
    expect([await closeOld(0), await closeOld(14), (await findTicket(ticket.id))!.status]).toEqual([0, 1, 'solved']);
    await call('reply', { ticket: markOf(ticket.id), page: '0', text: 'Jednak nie' });
    expect((await findTicket(ticket.id))!.status).toBe('open');
    expect(fillReply('Hej %name%, #%number% %x%', ticket, 'B')).toBe(`Hej Ola, #${ticket.id} %x%`);
  });
});

describe('letters', () => {
  it('open requests, and answers find their way by the subject or by the letter they answer', async () => {
    expect(await receive(mail())).toBe('opened');
    const ticket = await last();
    const letter = sent.find((one) => one.to === 'ola@example.org')!;
    expect(await receive(mail({ subject: `Odp: Nie działa ${tagOf(ticket.id)}`, text: 'Już wiem' }))).toBe('added');
    expect(await receive(mail({ subject: 'Re: coś', references: letter.headers!['Message-ID'], text: 'Dalej nie' }))).toBe('added');
    expect((await entriesOf(ticket.id, true)).map((entry) => entry.text)).toEqual(['Dzień dobry, nie działa.', 'Już wiem', 'Dalej nie']);
    const same = mail();
    expect([await receive(same), await receive(same)]).toEqual(['opened', 'known']);
    expect([idFromTag(`[#${ticket.id}-0000000000]`), idFromTag(tagOf(ticket.id).toUpperCase())]).toEqual([0, ticket.id]);
    // A guessed number opens a new request and does not touch the old one.
    expect(await receive(mail({ subject: `[#${ticket.id}-0000000000] x` }))).toBe('opened');
  });
  it('cannot speak for the staff, start a talk of machines or flood the list', async () => {
    await receive(mail());
    const ticket = await last();
    expect(await receive(mail({ from: { address: boss.email, name: 'Boss' }, subject: tagOf(ticket.id), text: 'Oddam pieniądze' }))).toBe(
      'note',
    );
    expect((await entriesOf(ticket.id, false)).some((entry) => entry.text.includes('Oddam'))).toBe(false);
    for (const headers of [{ 'auto-submitted': 'auto-replied' }, { precedence: 'bulk' }, { 'return-path': '<>' }, { 'list-id': 'x' }])
      expect(await receive(mail({ headers } as never))).toBe('ignored');
    expect(isAutomatic(mail({ headers: { 'auto-submitted': 'no' } }))).toBe(false);
    expect(await receive(mail({ from: { address: 'help@example.com', name: '' } }))).toBe('ignored');
    const results = [];
    for (let index = 0; index < 25; index++) results.push(await receive(mail({ from: { address: 'zly@example.org', name: '' } })));
    expect(results.filter((one) => one === 'opened')).toHaveLength(20);
    expect(await receive(mail({ from: { address: 'inny@example.org', name: '' }, headers: { 'x-spam-flag': 'YES' } }))).toBe('spam');
  });
  it('lose what they quote', () => {
    const cases: [string, string][] = [
      ['Tak, działa.\n\nW dniu 12.05.2026 o 10:00 Pomoc <help@example.com> napisał(a):\n> stare', 'Tak, działa.'],
      ['Yes.\r\n\r\nOn Tue, 12 May 2026 at 10:00, Help <help@example.com>\r\nwrote:\r\n> old', 'Yes.'],
      ['Ja.\n\nAm 12.05.2026 um 10:00 schrieb Hilfe:\n> alt', 'Ja.'],
      ['Krótko\n\n-----Original Message-----\nFrom: x', 'Krótko'],
      ['Nowe\n--- ✂ ---\nOdpowiedz nad', 'Nowe'],
      ['Tekst\n-- \nJan Kowalski\nPrezes', 'Tekst'],
      ['On jest zepsuty od rana:\nnie włącza się', 'On jest zepsuty od rana:\nnie włącza się'],
      ['Odpowiadam:\n> pytanie\nodpowiedź w środku', 'Odpowiadam:\n> pytanie\nodpowiedź w środku'],
    ];
    for (const [whole, own] of cases) expect(freshText(whole)).toBe(own);
  });
  it('are read as they come through the network', async () => {
    const raw = [
      'From: =?utf-8?B?T2xhIMW7YWs=?= <ola@example.org>',
      'To: help@example.com',
      'Subject: =?iso-8859-2?Q?Pro=B6ba?=',
      'Message-ID: <a@b>',
      'In-Reply-To: <c@d>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="x"',
      '',
      '--x',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<style>p{}</style><p>Cześć &amp; dzięki</p><blockquote>stare</blockquote>',
      '--x',
      'Content-Type: text/plain; name="a.txt"',
      'Content-Disposition: attachment; filename="a.txt"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('plik').toString('base64'),
      '--x--',
      '',
    ].join('\r\n');
    expect(await parseLetter(Buffer.from(raw))).toMatchObject({
      from: { address: 'ola@example.org', name: 'Ola Żak' },
      subject: 'Prośba',
      text: 'Cześć & dzięki',
      id: '<a@b>',
      references: expect.stringContaining('<c@d>'),
      files: [{ name: 'a.txt', bytes: Buffer.from('plik') }],
    });
  });
});

describe('articles', () => {
  it('stand in a tree, in versions, and ask whether they helped', async () => {
    const [start, deep] = [
      await saveTerm({ taxonomy: 'temat', name: 'Start' }),
      await saveTerm({ taxonomy: 'temat', name: 'Druk', parent_id: await saveTerm({ taxonomy: 'temat', name: 'Sprzęt' }) }),
    ];
    const [v1, v2] = [await saveTerm({ taxonomy: 'wersja', name: '9' }), await saveTerm({ taxonomy: 'wersja', name: '10' })];
    const old = await article('Instalacja 9', 'Stara', { terms: { temat: [start], wersja: [v1] }, meta: { hd_same: 'instalacja' } });
    const fresh = await article('Instalacja 10', 'Nowa', { terms: { temat: [deep], wersja: [v2] }, meta: { hd_same: 'instalacja' } });
    expect(await treeHtml(fresh)).toMatch(
      /<details open><summary>Sprzęt<\/summary><ul><li><details open><summary>Druk.*aria-current="page">Instalacja 10/s,
    );
    expect(await treeHtml(fresh)).toContain('<details><summary>Start');
    expect(await afterArticle(old)).toMatch(/starszej wersji.*wersji 10/s);
    expect(await afterArticle(fresh)).not.toContain('starszej');
    for (const [good, comment] of [
      ['1', ''],
      ['0', 'Brak zdjęć'],
      ['1', ''],
    ])
      await call('vote', { post: String(old.id), good, comment }, { address: '5.5.5.5' });
    expect(await all('SELECT good, comment FROM {hd_votes}')).toEqual([{ good: 1, comment: 'Brak zdjęć' }]);
  });
  it('help before anybody writes, and the assistant answers only from them', async () => {
    const post = await article(
      'Zwrot pieniędzy',
      'Pieniądze oddajemy w ciągu 14 dni na to samo konto, z którego przyszła wpłata za zamówienie.',
    );
    await article('Tajny zwrot', 'Hasło', { password: 'x' });
    await article('Zwrot dla stałych klientów', 'Hasło dla stałych klientów, którzy czekają na zwrot pieniędzy.', { closed: 'members' });
    await updateIndex();
    expect((await suggest('zwrot pieniędzy')).map((item) => [item.title, item.about.includes('Hasło')])).toEqual([
      ['Zwrot pieniędzy', false],
      ['Zwrot dla stałych klientów', false],
    ]);
    await setOption('ai_provider', 'anthropic');
    await setOption('ai_key', encrypt('k'));
    let said: object = { found: true, text: 'W ciągu 14 dni.', sources: [post.id, 999] };
    const asked: any[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      asked.push(JSON.parse(String(init.body)));
      return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(said) }], usage: {} });
    });
    expect(await answer('Kiedy zwrot pieniędzy?')).toEqual({
      text: 'W ciągu 14 dni.',
      sources: [{ title: 'Zwrot pieniędzy', url: '/pomoc/zwrot-pieniedzy/' }],
    });
    expect(JSON.stringify(asked)).not.toContain('Hasło');
    for (said of [
      { found: false, text: 'Chyba 30 dni', sources: [post.id] },
      { found: true, text: 'Bez źródła', sources: [] },
      { found: true, text: 'Obce', sources: [999] },
    ])
      expect(await answer('Kiedy zwrot pieniędzy?')).toBeNull();
    const ask = async (more: object = {}): Promise<{ status: number; text: string }> => {
      const response = await call(
        'ask',
        { ...trap('support-ask'), question: 'Kiedy zwrot pieniędzy?', language: 'pl', ...more },
        { accept: 'application/json', address: '7.7.7.7' },
      );
      return {
        status: response.status,
        text: response.headers.get('content-type')?.includes('json') ? ((await response.json()) as { text: string }).text : '',
      };
    };
    expect((await ask()).status).toBe(404);
    await setOption('plugin_support', { ...option<object>('plugin_support', {}), assistant: true, assistant_day: 2 });
    expect([(await ask()).text, (await ask()).status, (await ask()).status]).toEqual([
      'Nie ma o tym w artykułach. Napisz do nas, a odpowiemy.',
      200,
      429,
    ]);
  });
  it('are found in the help centre', async () => {
    await article('Reset hasła', 'Kliknij link pod formularzem logowania.');
    await updateIndex();
    const url = new URL('https://example.com/centrum/?hd=reset');
    const html = await duringVisit({ request: new Request(url), url, user: null, address: '' }, () => centerHtml());
    expect(html).toContain('Reset hasła</a>');
  });
});

it('says what works, after two failures in a row and not one', async () => {
  await setOption('plugin_support', {
    services: [
      { name: 'Sklep', url: 'https://a.example' },
      { name: 'API', url: '' },
    ],
  });
  await noteCheck('Sklep', true);
  await noteCheck('Sklep', false);
  expect((await health()).services.map((one) => [one.name, one.state, one.share])).toEqual([
    ['Sklep', 'ok', 0.5],
    ['API', 'ok', null],
  ]);
  await noteCheck('Sklep', false);
  expect((await health()).services[0].state).toBe('down');
  // Midnight does not mend anything.
  await run("UPDATE {hd_checks} SET day = '2020-01-01'");
  await noteCheck('Sklep', false);
  expect((await health()).services[0].state).toBe('down');
  await noteCheck('Sklep', true);
  expect((await health()).services[0].state).toBe('ok');
  await insert('hd_incidents', {
    title: 'Wolno',
    state: 'found',
    impact: 'slow',
    services: '["API"]',
    updates: JSON.stringify([{ at: now(), state: 'found', text: 'Dysk <x>' }]),
    started_at: now(),
    ended_at: null,
  });
  const html = await statusHtml();
  expect(html).toMatch(/Mamy problem.*Dysk &lt;x&gt;/s);
});

it('gives a feed of product changes', async () => {
  await savePost({ type: 'zmiana', status: 'publish', title: 'Koszyk & lista', meta: { hd_version: '2.4', hd_new: 'Lista <życzeń>' } });
  const url = new URL('https://example.com/pressa/support/changes');
  const feed = await (
    await pluginRoute('support/changes')!({ request: new Request(url), url, user: null, address: '', sure: false })
  ).text();
  expect(feed).toContain('<title>2.4: Koszyk &amp; lista</title><link>https://example.com/zmiany/koszyk-lista/</link>');
  expect(feed).toContain('Lista &amp;lt;życzeń&amp;gt;');
});

it('forgets a person with files and all', async () => {
  const kept = (await keepFile('a.txt', Buffer.from('x')))!;
  await openTicket({
    key: 'a',
    subject: 'A',
    name: 'Ola',
    email: 'ola@example.org',
    language: 'pl',
    origin: 'form',
    text: 'x',
    files: [kept],
  });
  let removed = 0;
  await doAction('personal.erase', 'ola@example.org', (number) => {
    removed += number;
  });
  expect([removed, readKept(kept.file), await count('SELECT COUNT(*) FROM {hd_messages}')]).toEqual([1, null, 0]);
  expect((await findPost(option<{ page: number }>('plugin_support', { page: 0 }).page))?.title).toBe('Napisz do nas');
});
