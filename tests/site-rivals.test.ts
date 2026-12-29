import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contextOf } from '../src/components/web-tools-context.ts';
import { searchTool } from '../src/components/web-tools.ts';
import { hasWebTools } from '../src/core/bots.ts';
import { errorResponse } from '../src/core/error-page.ts';
import { worries } from '../src/core/expiry.ts';
import { setOption } from '../src/core/options.ts';
import { findPost, savePost, saveTerm } from '../src/core/posts.ts';
import { listEntries } from '../src/core/service.ts';
import { saveStrings, t } from '../src/core/i18n.ts';
import { adsText, checkPublicFiles, contactOf, publicFile, securityText, wrongAdsLine } from '../src/core/public-files.ts';
import { bringRedirects, redirectsCsv } from '../src/core/redirects-csv.ts';
import { findRedirect, saveRedirect } from '../src/core/redirects.ts';
import { checkSettings } from '../src/core/settings.ts';
import { GET as search } from '../src/pages/pressa/search.ts';
import { readRules } from '../plugins/import-wordpress/import.ts';
import { demandAge, waitOf, waitOfFile } from '../src/core/package-age.ts';
import { catalogUrl, signedCatalog } from '../src/core/catalog.ts';
import { onRequest } from '@/middleware';
import { createToken } from '../src/core/tokens.ts';
import { accountOf } from '../src/core/company.ts';
import { authorsOf, CO_AUTHORS } from '../src/core/authors.ts';
import { sendMail } from '../src/core/mail.ts';
import { giveAccount, savePenPerson } from '../src/core/pen-people.ts';
import {
  adoptPassword,
  authenticate,
  createReset,
  deleteUser,
  enableUser,
  findUser,
  queryUsers,
  saveUser,
  startSession,
} from '../src/core/users.ts';
import { inviteLink } from '../src/core/invites.ts';
import { addComment, findComment, setCommentStatus } from '../src/core/comments.ts';
import { judgementsOf, judgeNow } from '../src/core/comment-judge.ts';
import { policyText } from '../src/core/policy.ts';
import { encrypt } from '../src/core/options.ts';
import { all, count } from '../src/core/db.ts';
import { resolve } from '../src/core/query.ts';
import { account, freshSite } from './setup.ts';

const DAY = 864e5;
const day = (days: number): string => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
beforeEach(async () => {
  await freshSite();
});

describe('content that may not be shown for legal reasons', () => {
  it('answers 451 at its address, needs no new address and takes everything below a star', async () => {
    await saveRedirect({ source: '/wyrok/*', target: '/ignored/', code: 451 });
    const found = await findRedirect('/wyrok/2026/');
    expect([found?.rule.code, found?.location, found?.rule.target]).toEqual([451, '', '']);
    const page = errorResponse(451, { request: new Request('https://a.example/', { headers: { accept: 'text/html' } }) });
    expect([page.status, (await page.text()).includes('z powodów prawnych')]).toEqual([451, true]);
    await expect(saveRedirect({ source: '/x', target: '', code: 452 })).rejects.toThrow('Nieznany');
    await expect(saveRedirect({ source: '/x', target: '', code: 301 })).rejects.toThrow('Podaj nowy adres');
  });
  it('goes through a sheet and an import from WordPress', async () => {
    const report = await bringRedirects(Buffer.from('source,target,code\n/a,,451\n/b,/c/,451\n'));
    expect([report.made, report.refused]).toEqual([2, []]);
    expect((await bringRedirects(Buffer.from('source,target,code\n/a,,451\n'))).same).toBe(1);
    expect(await redirectsCsv()).toContain('/b;;451');
    const rule = { url: '/s/', match_type: 'url', action_type: 'error', enabled: true };
    expect(
      readRules(
        JSON.stringify({
          redirects: [
            { ...rule, action_code: 451 },
            { ...rule, action_code: 404 },
          ],
        }),
      )?.map((item) => item.code),
    ).toEqual([451, 410]);
    expect(readRules('Origin,Target,Type,Format\nx,,451,plain')).toEqual([{ source: 'x', target: '', code: 451 }]);
  });
});

describe('files for programs', () => {
  it('do not exist until they are filled in', () => {
    expect([adsText(), securityText(), publicFile('/ads.txt'), publicFile('/.well-known/security.txt'), publicFile('/other')]).toEqual([
      '',
      '',
      null,
      null,
      null,
    ]);
  });
  it('gives ads.txt as written, and names the wrong line', async () => {
    const good = '# Networks\ngoogle.com, pub-1, DIRECT, f08c47fec0942fa0\nexample.org, 7, reseller # note\nOWNERDOMAIN=example.com\n';
    expect([
      wrongAdsLine(good),
      wrongAdsLine('google.com, pub-1'),
      wrongAdsLine('\n\nnot a line'),
      wrongAdsLine('google.com, 1, BOTH'),
    ]).toEqual([0, 1, 3, 1]);
    await expect(checkSettings({ ads_txt: 'google.com, , DIRECT' })).rejects.toThrow('Wiersz 1');
    await checkSettings({ ads_txt: good });
    await setOption('ads_txt', good);
    const answer = publicFile('/ads.txt')!;
    expect([await answer.text(), answer.headers.get('content-type')]).toEqual([good, 'text/plain; charset=utf-8']);
    expect(publicFile('/ads.txt', 'POST')).toBeNull();
  });
  it('gives security.txt with the fields the standard requires', async () => {
    expect(
      ['a@b.pl', 'mailto:a@b.pl', '+48 600 700 800', 'https://a.pl/x', 'http://a.pl', 'javascript:alert(1)', 'nobody'].map(contactOf),
    ).toEqual(['mailto:a@b.pl', 'mailto:a@b.pl', 'tel:+48600700800', 'https://a.pl/x', '', '', '']);
    await expect(checkSettings({ security_contact: 'a@b.pl' })).rejects.toThrow('Podaj datę');
    await expect(checkSettings({ security_contact: 'nobody', security_expires: day(9) })).rejects.toThrow('nobody');
    await expect(checkSettings({ security_contact: 'a@b.pl', security_expires: '2026-02-31' })).rejects.toThrow('Podaj datę');
    await expect(checkSettings({ security_contact: 'a@b.pl', security_expires: day(-3) })).rejects.toThrow('minęła');
    await expect(checkSettings({ security_policy: 'http://a.pl/' })).rejects.toThrow('https');
    await setOption('site_url', 'https://a.example');
    await setOption('security_contact', 'a@b.pl\n\nhttps://a.example/kontakt/');
    await setOption('security_expires', day(90));
    const text = await publicFile('/.well-known/security.txt')!.text();
    expect(text.split('\n')).toEqual([
      'Contact: mailto:a@b.pl',
      'Contact: https://a.example/kontakt/',
      `Expires: ${day(90)}T23:59:59Z`,
      'Preferred-Languages: pl',
      'Canonical: https://a.example/.well-known/security.txt',
      '',
    ]);
    await setOption('site_url', 'https://a.example/blog');
    expect(securityText()).not.toContain('Canonical');
  });
  it('warns before security.txt runs out, and other settings can still be saved then', async () => {
    const told = (): string[] => worries(null).map((worry) => `${worry.what}:${worry.urgent}`);
    await setOption('security_contact', 'a@b.pl');
    await setOption('security_expires', day(60));
    expect(told()).toEqual([]);
    await setOption('security_expires', day(10));
    expect(told()).toEqual(['security:false']);
    await setOption('security_expires', day(-2));
    expect(told()).toEqual(['security:true']);
    expect(() => checkPublicFiles({ posts_per_page: 5 })).not.toThrow();
    expect(() => checkPublicFiles({ security_contact: 'c@b.pl', security_expires: day(-2) })).not.toThrow();
  });
});

describe('a search for the assistant in the browser', () => {
  const ask = async (query: string): Promise<any> =>
    (await (await search({ url: new URL(`https://a.example/pressa/search?${query}`) } as any)).json()).items;
  it('finds a place to register in, the draft first', () => {
    const place = (name: string) => ({ registerTool: () => name });
    const [draft, page, old] = [place('draft'), place('page'), place('old')];
    expect([
      contextOf({ toolManager: draft }, { modelContext: page }, { modelContext: old }),
      contextOf({}, { modelContext: page }, { modelContext: old }),
      contextOf({}, {}, { modelContext: old }),
      contextOf({}, {}, {}),
      contextOf({ toolManager: {} as any }, {}, {}),
    ]).toEqual([draft, page, old, undefined, undefined]);
  });
  it('gives public content only, and nothing when it is switched off', async () => {
    await savePost({ type: 'post', status: 'publish', title: 'Rower górski', content: '<p>Opis roweru dla każdego.</p>' });
    await savePost({ type: 'post', status: 'private', title: 'Rower tajny', content: '<p>Tajne</p>' });
    await savePost({ type: 'post', status: 'draft', title: 'Rower szkic', content: '<p>Szkic</p>' });
    await savePost({ type: 'post', status: 'publish', title: 'Rower z hasłem', content: '<p>Schowek</p>', password: 'x' });
    const items = await ask('q=rower&text=1');
    expect(items.map((item: any) => item.title)).toContain('Rower górski');
    expect(JSON.stringify(items)).not.toMatch(/tajn|szkic|Schowek/i);
    expect(items.find((item: any) => item.title === 'Rower górski').text).toBe('Opis roweru dla każdego.');
    expect((await ask('q=rower'))[0]).not.toHaveProperty('text');
    for (const [name, value] of [
      ['web_tools', false],
      ['bots_assistants', false],
      ['ai_off', true],
    ] as const) {
      await setOption(name, value);
      expect([hasWebTools(), await ask('q=rower&text=1')]).toEqual([false, []]);
      await setOption(name, !value);
    }
    // The hints for people have a switch of their own.
    await setOption('search_suggest', false);
    expect([(await ask('q=rower&text=1')).length > 0, await ask('q=rower')]).toEqual([true, []]);
  });
  it('asks without cookies, in the folder of the site, and refuses a wrong question', async () => {
    const asked: [string, RequestInit][] = [];
    const fake = (items: object[], status = 200) =>
      (async (url: string, init: RequestInit) => {
        asked.push([url, init]);
        return Response.json({ items }, { status });
      }) as unknown as typeof fetch;
    const items = Array.from({ length: 5 }, (_, index) => ({ title: `T${index}`, url: `/a${index}/`, type: 'Wpis', text: 'x' }));
    const tool = searchTool('https://a.example', '/blog', 'pl', fake(items)) as any;
    const { results } = await tool.execute({ query: ' rower ', limit: 2 });
    expect(results.map((item: any) => item.url)).toEqual(['https://a.example/blog/a0/', 'https://a.example/blog/a1/']);
    expect([asked[0][0], asked[0][1].credentials]).toEqual(['https://a.example/blog/pressa/search?q=rower&language=pl&text=1', 'omit']);
    await expect(tool.execute({ query: 7 })).rejects.toThrow('two characters');
    await expect((searchTool('https://a.example', '', '', fake([], 500)) as any).execute({ query: 'ab' })).rejects.toThrow('500');
    expect([tool.name, tool.annotations.readOnlyHint, tool.naturalLanguageProperties.annotations.effectHint]).toEqual([
      'search_site',
      true,
      'none',
    ]);
  });
});

describe('a closed site', () => {
  const visit = async (path: string): Promise<Response> => {
    const url = new URL(path, 'http://localhost:4321');
    const context = { url, request: new Request(url), locals: {}, cookies: { get: () => undefined }, routePattern: '/[...path]' };
    return (await onRequest(context as never, async () => new Response('page'))) as Response;
  };
  it('still gives the files for programs, and an address under 451 says why it is empty', async () => {
    await account('boss', 'administrator');
    await setOption('ads_txt', 'google.com, pub-1, DIRECT');
    await saveRedirect({ source: '/zakaz', target: '', code: 451 });
    expect((await visit('/zakaz/')).status).toBe(451);
    await setOption('maintenance', true);
    expect([(await visit('/')).status, (await visit('/ads.txt')).status, (await visit('/.well-known/security.txt')).status]).toEqual([
      503, 200, 503,
    ]);
    await setOption('maintenance', false);
  });
});

describe('fresh versions of packages', () => {
  const NOW = Date.parse('2026-12-29T12:00:00Z');
  const item = (more: object = {}): any => ({ slug: 'x', version: '1.1.0', hash: 'h', updated: '2026-12-28', ...more });
  const signed = (more: object = {}, bad: object[] = []): any => ({ plugins: [item(more)], themes: [], bad });
  const day_ = (wait: { until: Date } | null): string | undefined => wait?.until.toISOString().slice(0, 10);
  afterEach(() => vi.unstubAllGlobals());
  it('wait by the day of the signed list, and an unknown one counts as new', async () => {
    expect(day_(waitOf(item(), signed(), NOW))).toBe('2026-12-31');
    expect(waitOf(item(), signed({ updated: '2026-12-26' }), NOW)).toBeNull();
    // What the author or another catalogue says about the age is not looked at.
    expect(waitOf(item({ updated: '2020-01-01' }), null, NOW)?.unknown).toBe(true);
    expect(waitOf(item({ hash: 'other' }), signed({ updated: '2020-01-01' }), NOW)?.unknown).toBe(true);
    expect(waitOf(item({ hash: undefined }), signed({ hash: undefined, updated: '2020-01-01' }), NOW)?.unknown).toBe(true);
    expect(waitOf(item(), signed({ updated: 'long ago' }), NOW)?.unknown).toBe(true);
    // A day in the future does not make the wait longer than agreed.
    expect(day_(waitOf(item(), signed({ updated: '2027-05-01' }), NOW))).toBe('2027-01-01');
    await setOption('package_wait', 0);
    expect(waitOf(item(), null, NOW)).toBeNull();
  });
  it('do not wait when they close a hole', async () => {
    expect(waitOf(item(), signed({ security: true }), NOW)).toBeNull();
    expect(waitOf(item({ security: true }), signed(), NOW)).not.toBeNull();
    const bad = [{ slug: 'x', versions: '<1.1.0', reason: { en: 'Hole' } }];
    expect(waitOf(item(), signed({}, bad), NOW)).not.toBeNull();
    await setOption('packages', { x: { manifest: { slug: 'x', version: '1.0.0' }, key: 'k', at: '', previous: '' } } as never);
    expect(waitOf(item(), signed({}, bad), NOW)).toBeNull();
    expect(waitOf(item(), signed({}, [{ ...bad[0], key: 'other' }]), NOW)).not.toBeNull();
  });
  it('are installed early only when a person says so, and a catalogue without a signature is not believed', async () => {
    const data = Buffer.from('package');
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('.sig') ? new Response('AAAA') : Response.json({ format: 1, made: '2026-01-01', plugins: [], themes: [] }),
    );
    expect(await signedCatalog()).toBeNull();
    expect((await waitOfFile(data, 'x', '1.1.0'))?.unknown).toBe(true);
    await expect(demandAge(data, 'x', '1.1.0', false)).rejects.toThrow('Potwierdź');
    await demandAge(data, 'x', '1.1.0', true);
    await setOption('catalog_url', 'https://agency.example/index.json');
    expect([catalogUrl(), await signedCatalog()]).toEqual(['https://agency.example/index.json', null]);
    await expect(checkSettings({ package_wait: 1.5 })).rejects.toThrow();
    expect((await checkSettings({ package_wait: 900 })).package_wait).toBe(90);
  });
});

describe('people who only sign texts', () => {
  it('sign, have a page of their own and stand beside other authors', async () => {
    const boss = await account('boss', 'administrator');
    const id = await savePenPerson({ name: 'Anna Gość', bio: 'Pisze o górach.', links: 'https://example.com/anna' });
    const other = await savePenPerson({ name: 'Anna Gość' });
    const [anna, twin] = [(await findUser(id))!, (await findUser(other))!];
    expect(anna).toMatchObject({ name: 'Anna Gość', role: '', disabled: 1, no_account: 1, slug: 'anna-gosc' });
    expect(twin.slug).not.toBe(anna.slug);
    const post = await savePost({
      type: 'post',
      title: 'Szlak',
      content: '<p>x</p>',
      status: 'publish',
      author_id: id,
      meta: { [CO_AUTHORS]: [other, boss.id] },
    });
    expect((await authorsOf(post)).map((person) => person.id)).toEqual([id, other, boss.id]);
    expect(await resolve(new URL('http://localhost:4321/autor/anna-gosc/'))).toMatchObject({ kind: 'author', title: 'Anna Gość' });
    await savePenPerson({ name: 'Anna Nowa' }, id);
    expect((await findUser(id))!.name).toBe('Anna Nowa');
    await expect(savePenPerson({ name: ' ' })).rejects.toThrow('Podaj');
    await expect(savePenPerson({ name: 'X' }, boss.id)).rejects.toThrow('ma konto');
    expect((await queryUsers({ state: 'pen' })).total).toBe(2);
    expect((await queryUsers({ state: 'disabled' })).total).toBe(0);
    expect((await queryUsers({ state: 'plain' })).users.map((user) => user.id)).toEqual([boss.id]);
    await deleteUser(id, boss.id);
    expect((await findPost(post.id))!.author_id).toBe(boss.id);
  });
  it('have no way in at all', async () => {
    const boss = await account('boss', 'administrator');
    const person = (await findUser(await savePenPerson({ name: 'Jan' })))!;
    for (const password of ['', 'x', 'password']) expect(await authenticate(person.login, password)).toBeNull();
    expect(await createReset(person.login)).toBeNull();
    expect(await createReset(person.email)).toBeNull();
    await expect(inviteLink(person)).rejects.toThrow();
    await expect(enableUser(person.id)).rejects.toThrow('nie ma konta');
    await expect(startSession(person.id)).rejects.toThrow('nie ma konta');
    await expect(createToken(person, 'x', 'read', 1)).rejects.toThrow('nie ma konta');
    await expect(
      saveUser({ login: 'jan', email: 'jan@example.com', name: 'Jan', role: 'administrator', password: 'Long-enough-77!' }, person.id),
    ).rejects.toThrow('nie ma konta');
    await adoptPassword(person.id, `$2y$10$${'a'.repeat(53)}`);
    expect((await all('SELECT password FROM {users} WHERE id = ?', person.id))[0].password).toBe('');
    const provider = { id: 'firm', domains: 'no-account.invalid', create: false, role: 'author', groups: '' };
    await expect(accountOf(provider as never, { subject: '1', email: person.email, name: 'Jan', groups: [] })).rejects.toThrow(
      'Nie masz tu jeszcze konta',
    );
    expect(await count('SELECT COUNT(*) FROM {identities}')).toBe(0);
    expect(await sendMail({ to: person.email, subject: 'x', html: 'x' })).toBe('held');
    expect(await count('SELECT COUNT(*) FROM {mail_log}')).toBe(0);
    // The last administrator is still the last one.
    await expect(deleteUser(boss.id, person.id)).rejects.toThrow('ostatniego administratora');
  });
  it('may get a real account, with everything they have written', async () => {
    await account('boss', 'administrator');
    const id = await savePenPerson({ name: 'Ewa', bio: 'O mnie', job: 'Poetka', links: 'https://example.com/ewa' });
    const before = (await findUser(id))!;
    await expect(giveAccount(id, { login: 'boss', email: 'ewa@example.com', role: 'author' })).rejects.toThrow('istnieje');
    await expect(giveAccount(id, { login: 'ewa', email: 'ewa@example.com', role: 'nobody' })).rejects.toThrow('rola');
    expect(await findUser(id)).toEqual(before);
    const user = await giveAccount(id, { login: 'ewa', email: 'ewa@example.com', role: 'author' });
    expect(user).toMatchObject({
      slug: before.slug,
      bio: 'O mnie',
      job: 'Poetka',
      links: 'https://example.com/ewa',
      disabled: 0,
      no_account: 0,
      role: 'author',
    });
    expect(user.invited_at).toBeTruthy();
    expect(await inviteLink(user)).toContain('/admin/reset?token=');
    await expect(giveAccount(id, { login: 'ewa2', email: 'e2@example.com', role: 'author' })).rejects.toThrow('ma już konto');
  });
});

describe('comments looked at by a model', () => {
  const sent: any[] = [];
  let answer: unknown;
  const start = async (way: 'hint' | 'hold'): Promise<any> => {
    sent.length = 0;
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return answer instanceof Error
        ? Promise.reject(answer)
        : Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }], usage: {} });
    });
    await setOption('comments_moderation', false);
    await setOption('ai_provider', 'anthropic');
    await setOption('ai_key', encrypt('key'));
    await setOption('comments_ai', way);
    return savePost({ type: 'post', title: 'Wpis', content: '<p>x</p>', status: 'publish', comments_open: true } as never);
  };
  const write = (post: any, content: string): Promise<any> =>
    addComment(post, { author: 'Zofia Tajna', email: 'zofia@example.com', url: '', content, parent_id: null }, null, '203.0.113.9');
  const jobs = (): Promise<number> => count("SELECT COUNT(*) FROM {jobs} WHERE kind = 'comment-ai'");
  afterEach(() => vi.unstubAllGlobals());

  it('gets only the words, and a hint changes nothing', async () => {
    const post = await start('hint');
    answer = { check: true, kind: 'insult', reason: 'Obelga na końcu' };
    const comment = await write(post, 'Jesteś głupi, pisz na zofia@example.com');
    expect([comment.status, await jobs(), sent.length]).toEqual(['approved', 1, 0]);
    await judgeNow(comment.id);
    const body = JSON.stringify(sent[0].messages);
    expect(body).toContain('Jesteś głupi');
    expect(JSON.stringify(sent[0])).not.toMatch(/zofia|Tajna|203\.0/i);
    expect((await findComment(comment.id))!.status).toBe('approved');
    expect((await judgementsOf([comment.id])).get(comment.id)).toEqual({ kind: 'insult', reason: 'Obelga na końcu' });
  });
  it('holds a doubtful comment, and never goes against a person or the rules', async () => {
    const post = await start('hold');
    answer = { check: true, kind: 'made-up', reason: 'x' };
    const comment = await write(post, 'Zły komentarz');
    await judgeNow(comment.id);
    expect((await findComment(comment.id))!.status).toBe('pending');
    expect((await judgementsOf([comment.id])).get(comment.id)!.kind).toBe('other');
    await setCommentStatus(comment.id, 'approved');
    await judgeNow(comment.id);
    expect((await findComment(comment.id))!.status).toBe('approved');
    // A good opinion does not publish what waits, and what the rules have stopped is not sent at all.
    answer = { check: false, kind: 'other', reason: '' };
    await setOption('comments_moderation', true);
    const waiting = await write(post, 'Dobry komentarz');
    expect(await judgeNow(waiting.id)).toBeNull();
    expect((await findComment(waiting.id))!.status).toBe('pending');
    const before = [await jobs(), sent.length];
    const spam = await write(post, 'https://a.example https://b.example https://c.example');
    await judgeNow(spam.id);
    expect([spam.status, await jobs(), sent.length]).toEqual(['spam', ...before]);
  });
  it('leaves everything to the usual rules when the model is away, over the limit or off', async () => {
    const post = await start('hold');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    answer = new Error('away');
    const comment = await write(post, 'Zwykły komentarz');
    expect(await judgeNow(comment.id)).toBeNull();
    answer = { nonsense: true };
    expect(await judgeNow(comment.id)).toBeNull();
    await setOption('ai_limit', 1);
    const asked = sent.length;
    expect(await judgeNow(comment.id)).toBeNull();
    expect([sent.length, (await findComment(comment.id))!.status]).toEqual([asked, 'approved']);
    quiet.mockRestore();
    expect(await policyText()).toContain('bez imienia');
    await setOption('comments_ai', '');
    expect(await policyText()).not.toContain('bez imienia');
    const [jobsBefore] = [await jobs()];
    await write(post, 'Jeszcze jeden');
    expect(await jobs()).toBe(jobsBefore);
  });
});

describe('Several groups at once and own words', () => {
  it('lists entries of any of the given terms and of what lies below them', async () => {
    await freshSite();
    const one = await saveTerm({ taxonomy: 'category', name: 'One' });
    const below = await saveTerm({ taxonomy: 'category', name: 'Below', parent_id: one });
    const two = await saveTerm({ taxonomy: 'category', name: 'Two' });
    const three = await saveTerm({ taxonomy: 'category', name: 'Three' });
    for (const [title, ids] of [
      ['A', [below, two]],
      ['B', [two]],
      ['C', [three]],
    ] as const)
      await savePost({ type: 'post', status: 'publish', title, content: '', terms: { category: [...ids] } });
    const titles = async (term: number | number[]): Promise<string[]> =>
      (
        await listEntries({ user: null, writes: false, via: 'Test', address: '' }, { type: 'post', term, sort: 'title', order: 'asc' })
      ).posts.map((post) => post.title);
    expect(await titles([one, two])).toEqual(['A', 'B']);
    expect(await titles([one, three])).toEqual(['A', 'C']);
    expect(await titles(one)).toEqual(['A']);
    expect(await titles([])).toHaveLength(3);
    expect(await titles([999999])).toEqual([]);
    const { ALL } = await import('../src/pages/api/v1/[...path].ts');
    const asked = async (query: string): Promise<string[]> => {
      const url = new URL(`http://localhost/api/v1/content/post?sort=title&order=asc&${query}`);
      const answer = await ALL({
        url,
        request: new Request(url),
        params: { path: 'content/post' },
        locals: {},
        clientAddress: '127.0.0.1',
      } as never);
      return (await answer.json()).items.map((item: { title: string }) => item.title);
    };
    expect(await asked(`terms=${one},${three}`)).toEqual(['A', 'C']);
    expect(await asked(`term=${two}`)).toEqual(['A', 'B']);
    expect(await asked('')).toHaveLength(3);
  });
  it('changes the words of a message also in the language of the code', async () => {
    await freshSite();
    await saveStrings('pl', { 'Zmiana w zamówieniu {number}': 'Nowości w zamówieniu {number}' });
    expect(t('Zmiana w zamówieniu {number}', { number: '7' }, 'pl')).toBe('Nowości w zamówieniu 7');
  });
});
