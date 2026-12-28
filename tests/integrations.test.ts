import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crm from '../plugins/crm/plugin.ts';
import { leadFrom, partsOf } from '../plugins/crm/systems.ts';
import { reviewsHtml } from '../plugins/google-place/plugin.ts';
import messengers, { messageFor } from '../plugins/messengers/plugin.ts';
import { fit, NETWORKS, oauth } from '../plugins/social/networks.ts';
import social from '../plugins/social/plugin.ts';
import tracking from '../plugins/tracking/plugin.ts';
import { clientOf, mailDigest, metaEvent, phoneDigest } from '../plugins/tracking/send.ts';
import { changeInbox, inboxes, isSigned, makeInbox, receive, showKey } from '../plugins/webhooks/inbox.ts';
import webhooks from '../plugins/webhooks/plugin.ts';
import { all } from '../src/core/db.ts';
import { signBody, subscribe, subscriptions, tell, watchHappenings } from '../src/core/happenings.ts';
import { doAction } from '../src/core/hooks.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { addChannel, listOutbox, pruneOutbox, Refused, repeatSending, runOutbox, send } from '../src/core/outbox.ts';
import { declareNeeds } from '../src/core/permissions.ts';
import { apiFor, stopPlugin, type Plugin } from '../src/core/plugins.ts';
import { findPost, savePost, trashPost } from '../src/core/posts.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

let boss: User;
interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
  raw: string;
}
let calls: Call[] = [];
let answer: (call: Call) => { status?: number; body?: unknown } | Error = () => ({});
beforeEach(async () => {
  await freshSite();
  boss = await account('boss', 'administrator');
  calls = [];
  answer = () => ({});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const raw = init.body instanceof URLSearchParams ? init.body.toString() : String(init.body ?? '');
    const one: Call = {
      url: String(url),
      method: init.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init.headers)),
      raw,
      body:
        init.body instanceof URLSearchParams
          ? Object.fromEntries(init.body)
          : (() => {
              try {
                return JSON.parse(raw);
              } catch {
                return raw;
              }
            })(),
    };
    calls.push(one);
    const result = answer(one);
    if (result instanceof Error) throw result;
    return new Response(result.body === undefined ? '' : JSON.stringify(result.body), { status: result.status ?? 200 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const plugin of [webhooks, messengers, social, crm, tracking]) stopPlugin(plugin.slug);
});
const start = async (plugin: Plugin, settings: Record<string, unknown> = {}, more: string[] = []): Promise<void> => {
  await setOption('active_plugins', [plugin.slug, ...more]);
  await setOption(`plugin_${plugin.slug}`, settings);
  stopPlugin(plugin.slug);
  declareNeeds(plugin.slug, plugin.needs ?? {});
  plugin.register(apiFor(plugin.slug));
};
const MINUTE = 6e4;

describe('messages to other systems', () => {
  it('wait for a system that does not answer, less and less often, and nothing is lost', async () => {
    let works = false;
    const got: unknown[] = [];
    addChannel('probe', async (data) => {
      if (!works) throw new Error('ECONNREFUSED');
      got.push(data);
    });
    await send('probe', 'Pierwsza', { n: 1 });
    await send('probe', 'Druga', { n: 2 });
    const now = Date.now() + 1000;
    expect([await runOutbox(now), await runOutbox(now + 30_000)]).toEqual([0, 0]);
    expect((await listOutbox()).map(({ status, attempts, note }) => [status, attempts, note])).toEqual([
      ['waiting', 1, 'ECONNREFUSED'],
      ['waiting', 1, 'ECONNREFUSED'],
    ]);
    await runOutbox(now + 2 * MINUTE);
    works = true;
    expect([await runOutbox(now + 5 * MINUTE), await runOutbox(now + 8 * MINUTE)]).toEqual([0, 2]);
    // They go side by side, so the order is not promised.
    expect([got.length, got, await listOutbox()]).toEqual([2, expect.arrayContaining([{ n: 1 }, { n: 2 }]), []]);
  });
  it('are given up after three days or a refusal, and can be sent again', async () => {
    addChannel('probe', async () => {
      throw new Error('down');
    });
    addChannel('closed', async () => {
      throw new Refused('HTTP 401');
    });
    await send('closed', 'Zły klucz', {});
    await send('probe', 'Milczy', {});
    let date = Date.now() + 1000;
    const begun = date;
    for (let turn = 0; turn < 12; turn++) {
      await runOutbox(date);
      date += 1441 * MINUTE;
    }
    const list = await listOutbox();
    expect(list.map(({ label, status, attempts }) => [label, status, attempts]).sort()).toEqual([
      ['Milczy', 'failed', 9],
      ['Zły klucz', 'failed', 1],
    ]);
    expect(begun).toBeLessThan(date);
    addChannel('closed', async () => undefined);
    await repeatSending();
    expect(await runOutbox(Date.now() + 1000)).toBe(1);
    await all("UPDATE {outbox} SET created_at = '2020-01-01', status = 'failed'").catch(() => undefined);
    expect(await pruneOutbox()).toBe(1);
  });
  it('are sent once when two processes look at the list together', async () => {
    let sent = 0;
    addChannel('probe', async () => {
      sent++;
      await new Promise((done) => {
        setTimeout(done, 20);
      });
    });
    for (let n = 0; n < 5; n++) await send('probe', String(n), {});
    const shared = globalThis as { __pressaSending?: boolean };
    const first = runOutbox(Date.now() + 1000);
    shared.__pressaSending = false;
    await Promise.all([first, runOutbox(Date.now() + 1000)]);
    expect(sent).toBe(5);
  });
});

describe('webhooks', () => {
  it('carry signed news, also after the receiver was away', async () => {
    await start(webhooks, {
      hooks: [
        { url: 'https://a.example/x', events: ['post.published', 'form.sent'], secret: encrypt('klucz') },
        { url: 'https://b.example/', events: ['comment.created'] },
      ],
    });
    answer = () => ({ status: 503 });
    await tell('post.published', { id: 1, title: 'A' });
    await runOutbox(Date.now() + 1000);
    answer = () => ({});
    await runOutbox(Date.now() + 2 * MINUTE);
    expect(calls.map((one) => one.url)).toEqual(['https://a.example/x', 'https://a.example/x']);
    expect(calls[1].headers['x-pressa-signature']).toBe(`sha256=${createHmac('sha256', 'klucz').update(calls[1].raw).digest('hex')}`);
    expect(calls[1].body).toMatchObject({ event: 'post.published', data: { id: 1, title: 'A' } });
    expect((await apiFor('webhooks').records.list('delivery')).map((row) => row.data.status)).toEqual([200, 503]);
  });
  it('bring data in: first a look, then entries, each of them once', async () => {
    const inbox = await makeInbox('Oferty', 'post');
    const key = await showKey(inboxes()[0]);
    expect(await showKey(inboxes()[0])).toBe('');
    const ask = (body: unknown, headers: Record<string, string> = {}, own = key, method = 'POST'): Promise<Response> =>
      receive(
        new Request('https://x/', {
          method,
          ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
          headers,
        }),
        own,
      );
    expect((await ask({ id: 7, name: 'Dom', about: { text: '<p>Ładny</p><script>x()</script>' } })).status).toBe(202);
    expect([
      (await ask({}, {}, 'zly')).status,
      (await ask('nie json')).status,
      (await ask([])).status,
      (await ask({}, {}, key, 'GET')).status,
    ]).toEqual([404, 400, 400, 405]);
    expect(await all('SELECT id FROM {posts}')).toEqual([]);
    await changeInbox(inbox.id, { map: { title: 'name', content: 'about.text' }, same: 'id', status: 'publish' });
    const [first] = await Promise.all([
      ask({ id: 7, name: 'Dom', about: { text: '<p>Ładny</p><script>x()</script>' } }),
      ask({ id: 7, name: 'Dom', about: { text: '<p>Ładny</p>' } }),
    ]);
    const { ids } = (await first.json()) as { ids: number[] };
    await ask([
      { id: 7, name: 'Dom nowy', about: { text: '<p>Inny</p>' } },
      { id: 8, name: 'Blok' },
    ]);
    const posts = await all('SELECT title, content, status FROM {posts} ORDER BY id');
    expect(posts.map((post) => [post.title, post.content, post.status])).toEqual([
      ['Dom nowy', '<p>Inny</p>', 'publish'],
      ['Blok', '', 'publish'],
    ]);
    expect((await findPost(ids[0]))!.title).toBe('Dom nowy');
    expect([(await ask({ id: 9 })).status, inboxes()[0].last]).toEqual([422, expect.objectContaining({ ok: false })]);
    await changeInbox(inbox.id, { sign: 'sekret' });
    const body = JSON.stringify({ id: 10, name: 'Podpisany' });
    expect([
      (await ask(body)).status,
      (await ask(body, { 'x-hub-signature-256': signBody(body, 'inny') })).status,
      (await ask(body, { 'x-hub-signature-256': signBody(body, 'sekret') })).status,
    ]).toEqual([401, 401, 200]);
    expect(isSigned('a', createHmac('sha256', 'k').update('a').digest('base64'), 'k')).toBe(true);
  });
  it('reach applications that have subscribed over the API, until they say they are gone', async () => {
    await expect(subscribe('http://a.example', 'form.sent', boss.id)).rejects.toThrow('https');
    await expect(subscribe('https://a.example', 'nic', boss.id)).rejects.toThrow('zdarzenia');
    watchHappenings();
    const { secret } = await subscribe('https://hooks.example/1', 'form.sent', boss.id);
    await subscribe('https://hooks.example/2', 'form.sent', (await account('ola', 'editor')).id);
    await (doAction as (name: string, ...args: unknown[]) => Promise<void>)('forms:sent', 'Kontakt', {
      values: [{ label: 'Imię', value: 'Ola' }],
      sender: 'ola@example.com',
    });
    await vi.waitFor(async () => {
      expect((await listOutbox()).length).toBe(1);
    });
    await runOutbox(Date.now() + 1000);
    // The second account may not see answers of forms, so it hears nothing.
    expect(calls.map((one) => [one.url, one.headers['x-pressa-signature'] === signBody(one.raw, secret), one.body.data.fields])).toEqual([
      ['https://hooks.example/1', true, { Imię: 'Ola' }],
    ]);
    answer = () => ({ status: 410 });
    await tell('form.sent', { form: 'x', fields: {} });
    await runOutbox(Date.now() + 1000);
    expect(subscriptions().map((hook) => hook.url)).toEqual(['https://hooks.example/2']);
  });
});

describe('chats', () => {
  it('get news in the form of each program, without calling everybody', async () => {
    const news = { title: 'A <b> @everyone', lines: ['x'], url: 'https://x.pl/' };
    expect(messageFor('slack', news)).toEqual({ text: 'A &lt;b&gt; @everyone\nx\nhttps://x.pl/' });
    expect(messageFor('discord', news)).toEqual({ content: 'A <b> @everyone\nx\nhttps://x.pl/', allowed_mentions: { parse: [] } });
    expect(messageFor('telegram', news, '@a')).toMatchObject({ chat_id: '@a' });
    expect((messageFor('teams', news) as any).attachments[0].content.body[0].text).toBe('A <b> @everyone');
    await start(messengers, {
      channels: [
        { name: '#a', kind: 'slack', url: encrypt('https://hooks.slack.com/x'), events: ['form.sent'] },
        { name: 'b', kind: 'telegram', url: encrypt('12:ab'), chat: '5', events: ['form.sent'] },
      ],
    });
    await tell('form.sent', { form: 'Kontakt', fields: { Pesel: '123' }, email: 'a@b.pl' });
    await runOutbox(Date.now() + 1000);
    expect(calls.map((one) => one.url).sort()).toEqual(['https://api.telegram.org/bot12:ab/sendMessage', 'https://hooks.slack.com/x']);
    // Answers of people stay in the panel.
    expect(JSON.stringify(calls)).not.toMatch(/123|a@b\.pl/);
  });
});

describe('social networks', () => {
  it('get as many words as fit, and never a cut address', () => {
    const url = 'https://example.com/a-very-long-address-of-an-entry/';
    const post = { text: `${'słowo '.repeat(80)}koniec`, url };
    const text = fit(post, 280, 23);
    expect(text.endsWith(`…\n\n${url}`)).toBe(true);
    expect([...text].length - url.length + 23).toBeLessThanOrEqual(280);
    expect(fit({ text: 'Krótko 👨‍👩‍👧', url }, 280)).toBe(`Krótko 👨‍👩‍👧\n\n${url}`);
    expect(fit({ text: `Zobacz ${url} dziś`, url }, 280)).toBe(`Zobacz ${url} dziś`);
  });
  it('sign requests the way the documentation of OAuth 1.0a in X shows', () => {
    const header = oauth(
      'POST',
      'https://api.x.com/1.1/statuses/update.json',
      {
        key: 'xvz1evFS4wEEPTGEFPHBog',
        secret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
        token: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb',
        tokenSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE',
      },
      1318622958,
      'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg',
      { status: 'Hello Ladies + Gentlemen, a signed OAuth request!', include_entities: 'true' },
    );
    expect(header).toContain(
      `oauth_signature="${encodeURIComponent('Ls93hJiZbQ3akF3HF3x1Bz8%2FzU4%3D'.replace('%2F', '/').replace('%3D', '='))}"`,
    );
  });
  it('are told once, when the entry goes live, and only those that are set up', async () => {
    await start(social, { auto: ['mastodon', 'x'], mastodon_server: 'https://m.example/', mastodon_token: encrypt('t') });
    const post = await savePost({ type: 'post', title: 'Tytuł', excerpt: 'Zajawka', status: 'publish', author_id: boss.id });
    await savePost({ status: 'draft' }, post.id);
    await savePost({ status: 'publish' }, post.id);
    await runOutbox(Date.now() + 1000);
    expect(calls.map((one) => [one.url, one.headers['idempotency-key'], one.body.status])).toEqual([
      ['https://m.example/api/v1/statuses', `pressa-${post.uuid}`, `Tytuł\n\nZajawka\n\nhttp://localhost:4321/tytul/`],
    ]);
    const own = await savePost({
      type: 'post',
      title: 'Drugi',
      status: 'publish',
      author_id: boss.id,
      meta: { social_text: 'Własne słowa', social_to: ['mastodon'] },
    });
    await savePost({ type: 'post', title: 'Bez', status: 'publish', author_id: boss.id, meta: { social_to: [] } });
    const gone = await savePost({ type: 'post', title: 'Zniknie', status: 'publish', author_id: boss.id });
    await trashPost(gone.id);
    calls = [];
    await runOutbox(Date.now() + 1000);
    expect(calls.map((one) => one.body.status)).toEqual([`Własne słowa\n\nhttp://localhost:4321/${own.slug}/`]);
  });
  it('are asked in their own way', async () => {
    const post = {
      text: 'Tekst (ważny)',
      url: 'https://x.pl/a/',
      title: 'T',
      about: 'O',
      image: 'https://x.pl/a.jpg',
      language: 'pl',
      mark: 'm',
    };
    answer = (one) => ({
      body: /createSession/.test(one.url)
        ? { did: 'did:1', accessJwt: 'j' }
        : /fields=status_code/.test(one.url)
          ? { status_code: 'FINISHED' }
          : { id: '77' },
    });
    const keys = new Proxy({}, { get: (_, name) => (name === 'mastodon_server' ? 'https://m.example' : `k-${String(name)}`) }) as Record<
      string,
      string
    >;
    for (const network of Object.values(NETWORKS)) await network.send(post, keys);
    const to = (part: string): Call => calls.find((one) => one.url.includes(part))!;
    expect(to('/feed').body).toMatchObject({ message: 'Tekst (ważny)', link: 'https://x.pl/a/' });
    expect(to('/media_publish').body.creation_id).toBe('77');
    expect(to('/threads_publish').body.creation_id).toBe('77');
    expect(to('linkedin').body).toMatchObject({
      commentary: 'Tekst \\(ważny\\)',
      content: { article: { source: 'https://x.pl/a/', title: 'T' } },
    });
    expect(to('createRecord').body.record).toMatchObject({ text: 'Tekst (ważny)', embed: { external: { uri: 'https://x.pl/a/' } } });
    expect(to('api.x.com').headers.authorization).toMatch(/^OAuth oauth_consumer_key="k-x_key"/);
    await expect(NETWORKS.instagram.send({ ...post, image: '' }, keys)).rejects.toThrow('obrazu');
  });
});

describe('CRM', () => {
  it('recognises who has written, whatever the fields are called', () => {
    expect(
      leadFrom(
        { 'Imię i nazwisko': 'Ola Żak', 'Twój telefon': '123', Firma: 'ACME', 'Adres e-mail': 'ola@example.com', Wiadomość: 'Hej' },
        'ola@example.com',
        'Kontakt',
      ),
    ).toEqual({
      email: 'ola@example.com',
      name: 'Ola Żak',
      phone: '123',
      company: 'ACME',
      subject: 'Kontakt',
      note: 'Imię i nazwisko: Ola Żak\nTwój telefon: 123\nFirma: ACME\nAdres e-mail: ola@example.com\nWiadomość: Hej',
    });
    expect([partsOf('Jan Maria Rokita'), partsOf('Ola'), leadFrom({ Imię: 'Ola', Nazwisko: 'Żak' }, '', '').name]).toEqual([
      { first: 'Jan Maria', last: 'Rokita' },
      { first: 'Ola', last: '' },
      'Ola Żak',
    ]);
  });
  const lead = { form: 'Kontakt', email: 'ola@example.com', fields: { Imię: 'Ola Żak', Wiadomość: '<b>Hej</b>' } };
  it('gives people to HubSpot with a note', async () => {
    await start(crm, { system: 'hubspot', hubspot: encrypt('tok'), only: 'kontakt' });
    answer = (one) => ({ body: /upsert/.test(one.url) ? { results: [{ id: '9' }] } : {} });
    await tell('form.sent', lead);
    await tell('form.sent', { ...lead, form: 'Inny' });
    await tell('form.sent', { ...lead, email: '' });
    await runOutbox(Date.now() + 1000);
    expect(calls.map((one) => [one.url.split('/objects/')[1], one.headers.authorization])).toEqual([
      ['contacts/batch/upsert', 'Bearer tok'],
      ['notes', 'Bearer tok'],
    ]);
    expect(calls[0].body.inputs[0]).toMatchObject({
      idProperty: 'email',
      id: 'ola@example.com',
      properties: { firstname: 'Ola', lastname: 'Żak' },
    });
    expect(calls[1].body.properties.hs_note_body).toContain('&lt;b>Hej');
  });
  it('gives people to Pipedrive without making them twice', async () => {
    await start(crm, { system: 'pipedrive', pipedrive: encrypt('tok'), pipedrive_company: 'https://firma.pipedrive.com/', orders: true });
    answer = (one) => ({
      body: /search/.test(one.url)
        ? { data: { items: calls.filter((item) => /persons\/search/.test(item.url)).length > 1 ? [{ item: { id: 5 } }] : [] } }
        : { data: { id: /persons$/.test(one.url) ? 5 : 'lead-1' } },
    });
    await tell('form.sent', lead);
    await runOutbox(Date.now() + 1000);
    await tell('order.created', {
      number: '7',
      email: 'ola@example.com',
      total: 12.5,
      currency: 'PLN',
      customer: { name: 'Ola', phone: '', company: '' },
    });
    await runOutbox(Date.now() + 1000);
    expect(calls.map((one) => `${one.method} ${new URL(one.url).pathname}`)).toEqual([
      'GET /api/v2/persons/search',
      'POST /api/v2/persons',
      'POST /api/v1/leads',
      'POST /api/v1/notes',
      'GET /api/v2/persons/search',
      'POST /api/v1/leads',
      'POST /api/v1/notes',
    ]);
    expect(calls[5].body).toMatchObject({ title: '#7', person_id: 5, value: { amount: 12.5, currency: 'PLN' } });
    expect(new URL(calls[0].url).host).toBe('firma.pipedrive.com');
  });
  it('signs every call to Livespace with a new token, as its library does', async () => {
    await start(crm, {
      system: 'livespace',
      livespace_url: 'https://f.livespace.io',
      livespace_key: encrypt('K'),
      livespace_secret: encrypt('S'),
    });
    let token = 0;
    answer = (one) => ({
      body: /getToken/.test(one.url)
        ? { data: { token: `T${++token}`, session_id: `s${token}` } }
        : { status: true, result: 200, data: { contact: { id: 'c1' } } },
    });
    await tell('form.sent', lead);
    await runOutbox(Date.now() + 1000);
    const { createHash } = await import('node:crypto');
    const sent = calls.filter((one) => /Contact/.test(one.url)).map((one) => JSON.parse(one.body.data));
    expect(sent.map((data) => [data._api_sha, data._api_session])).toEqual(
      [1, 2].map((n) => [createHash('sha1').update(`KT${n}S`).digest('hex'), `s${n}`]),
    );
    expect([sent[0].contact.lastname, sent[1].contact.id]).toEqual(['Żak', 'c1']);
    answer = (one) => ({
      body: /getToken/.test(one.url) ? { data: { token: 'T', session_id: 's' } } : { status: false, result: 540, error: 'no' },
    });
    await tell('form.sent', lead);
    await runOutbox(Date.now() + 1000);
    expect((await listOutbox())[0]).toMatchObject({ status: 'failed', note: expect.stringContaining('540') });
  });
});

describe('measuring of ads', () => {
  const settings = { ga: 'G-ABC', ga_secret: encrypt('s'), pixel: '123', pixel_token: encrypt('t') };
  const visit = <T>(cookie: string, work: () => T): T =>
    duringVisit(
      {
        request: new Request('https://x.pl/kontakt/', { headers: { cookie, 'user-agent': 'Chrome' } }),
        url: new URL('https://x.pl/kontakt/?a=1'),
        user: null,
        address: '1.2.3.4',
      },
      work,
    );
  it('is silent without the consent of the visitor', async () => {
    await start(tracking, settings, ['consent']);
    await visit('_ga=GA1.1.11.22; _fbp=fb.1.2.3', () => tell('form.sent', { form: 'x', email: 'a@b.pl', fields: {} }));
    expect(await listOutbox()).toEqual([]);
    await visit('measure_ok=statistics; _ga=GA1.1.11.22; _fbp=fb.1.2.3', () =>
      tell('form.sent', { form: 'x', email: 'a@b.pl', fields: {} }),
    );
    await runOutbox(Date.now() + 1000);
    expect(calls.map((one) => new URL(one.url).host)).toEqual(['www.google-analytics.com']);
    expect(calls[0].body).toMatchObject({ client_id: '11.22', events: [{ name: 'generate_lead' }] });
    await start(tracking, settings);
    await visit('measure_ok=statistics.marketing; _ga=GA1.1.11.22', () => tell('form.sent', { form: 'x', email: 'a@b.pl', fields: {} }));
    expect(await listOutbox()).toEqual([]);
  });
  it('reports a purchase once it is paid, with the consent given when it was made', async () => {
    await start(tracking, settings, ['consent']);
    const order = {
      id: 7,
      number: '2026/7',
      email: ' Ola@Example.com ',
      total: 99.5,
      currency: 'PLN',
      customer: { phone: '600 700 800' },
      paid_at: null,
    };
    await visit('measure_ok=marketing; _fbp=fb.1.2.3', () => tell('order.created', order));
    expect(await listOutbox()).toEqual([]);
    // The bank tells about the payment, and it has no cookies of the buyer.
    await visit('', () => tell('order.status', { ...order, paid_at: '2026-01-01' }));
    await visit('', () => tell('order.status', { ...order, paid_at: '2026-01-01', status: 'sent' }));
    await runOutbox(Date.now() + 1000);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.data[0]).toMatchObject({
      event_name: 'Purchase',
      event_id: '2026/7',
      event_source_url: 'https://x.pl/kontakt/',
      user_data: { fbp: 'fb.1.2.3', em: [mailDigest('ola@example.com')], ph: [phoneDigest('+48600700800')] },
      custom_data: { value: 99.5, currency: 'PLN' },
    });
    expect(JSON.stringify(calls[0].body)).not.toMatch(/Ola@|600 700/);
  });
  it('reads the number of a browser and nothing else', () => {
    expect([
      clientOf('GA1.1.123.456'),
      clientOf('x'),
      metaEvent({ name: 'lead', id: 'l', at: 1, email: '', phone: '' }, { ga: '', fbp: '', fbc: '', agent: 'a', address: '1', page: 'p' }),
    ]).toEqual([
      '123.456',
      '',
      {
        event_name: 'Lead',
        event_time: 1,
        event_id: 'l',
        action_source: 'website',
        event_source_url: 'p',
        user_data: { client_user_agent: 'a', client_ip_address: '1' },
      },
    ]);
  });
});

it('shows opinions from Google honestly', () => {
  const place = {
    rating: 4.7,
    userRatingCount: 120,
    googleMapsUri: 'https://maps.google.com/?cid=1',
    reviews: [
      { rating: 5, text: { text: 'Super <b>' }, authorAttribution: { displayName: 'Ola', uri: 'javascript:alert(1)' } },
      { rating: 2, text: { text: 'Słabo' } },
    ],
  };
  expect(reviewsHtml(place, 5, 1)).toContain('Słabo');
  const chosen = reviewsHtml(place, 5, 4);
  expect(chosen).toContain('Super &lt;b&gt;');
  expect(chosen).not.toMatch(/Słabo|javascript:/);
  expect(chosen).toContain('od 4 gwiazdek');
  expect(reviewsHtml({}, 5, 1)).toBe('');
});

describe('applications', () => {
  const require = createRequire(import.meta.url);
  it('for Zapier subscribe, read and write', async () => {
    const app = require('../clients/zapier/index.js');
    const asked: any[] = [];
    const z = {
      request: async (options: any) => {
        asked.push(options);
        return { data: { id: 'h1', items: [{ id: 3 }] }, status: 200 };
      },
      errors: { Error },
    };
    const bundle = {
      authData: { site: 'https://x.pl/', key: 'k' },
      targetUrl: 'https://hooks.zapier.com/1',
      subscribeData: { id: 'h1' },
      inputData: { type: 'post', title: 'A', content: '', id: '5' },
      cleanedRequest: { data: { form: 'Kontakt', sent_at: '2026', fields: {} } },
    };
    for (const trigger of Object.values(app.triggers) as any[]) {
      await trigger.operation.performSubscribe(z, bundle);
      expect(trigger.operation.sample.id).toBeTruthy();
    }
    expect(asked.map((one) => one.body.event)).toEqual([
      'post.published',
      'post.updated',
      'comment.created',
      'form.sent',
      'order.created',
      'order.status',
      'booking.made',
    ]);
    expect(app.triggers.form_sent.operation.perform(z, bundle)).toEqual([
      { form: 'Kontakt', sent_at: '2026', fields: {}, id: 'Kontakt-2026' },
    ]);
    await app.creates.create_entry.operation.perform(z, bundle);
    expect(asked.at(-1)).toMatchObject({ method: 'POST', url: 'https://x.pl/api/v1/content/post', body: { title: 'A' } });
    expect(app.beforeRequest[0]({ headers: {} }, z, bundle).headers.Authorization).toBe('Bearer k');
  });
  it('for n8n go through all pages and check signatures', async () => {
    const { Pressa } = require('../clients/n8n/nodes/Pressa/Pressa.node.js');
    const { PressaTrigger } = require('../clients/n8n/nodes/Pressa/PressaTrigger.node.js');
    const asked: any[] = [];
    const params: Record<string, unknown> = { operation: 'list', type: 'post', limit: 150, search: '' };
    const node = {
      getInputData: () => [{}],
      getCredentials: async () => ({ site: 'https://x.pl' }),
      getNodeParameter: (name: string, _: number, otherwise: unknown) => params[name] ?? otherwise,
      continueOnFail: () => false,
      helpers: {
        httpRequestWithAuthentication: async (_: string, options: any) => {
          asked.push(options);
          return { items: Array.from({ length: 100 }, (__, id) => ({ id })), pages: 3 };
        },
        returnJsonArray: (data: unknown) => [{ json: data }],
      },
    };
    const [items] = await new Pressa().execute.call(node);
    expect([items.length, asked.map((one) => one.qs.page)]).toEqual([150, [1, 2]]);
    let said = 0;
    const body = '{"event":"form.sent"}';
    const hook = (signature: string) =>
      new PressaTrigger().webhook.call({
        getRequestObject: () => ({ rawBody: Buffer.from(body), headers: { 'x-pressa-signature': signature } }),
        getWorkflowStaticData: () => ({ secret: 's' }),
        getResponseObject: () => ({
          status: (code: number) => {
            said = code;
            return { send: () => undefined };
          },
        }),
        getBodyData: () => JSON.parse(body),
        helpers: node.helpers,
      });
    expect(await hook(signBody(body, 's'))).toEqual({ workflowData: [[{ json: { event: 'form.sent' } }]] });
    expect([await hook('sha256=x'), said]).toEqual([{ noWebhookResponse: true }, 401]);
  });
});
