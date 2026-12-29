import { gzipSync } from 'node:zlib';
import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tarFile } from '../src/core/archive.ts';
import { watchOptions, optionChanges, partsOf, undoOption, undone } from '../src/core/option-log.ts';
import { get, insert, now } from '../src/core/db.ts';
import { dropOption, encrypt, option, setOption } from '../src/core/options.ts';
import { maskPeople, masker } from '../src/core/mask.ts';
import { withLive } from '../src/core/keep.ts';
import { deploySettings, filesOf, isFromRepository, newest, type Deploy } from '../src/core/deploy.ts';
import { hintsIn } from '../src/admin/blocks/style.ts';
import { addFilter } from '../src/core/hooks.ts';
import { sendMail } from '../src/core/mail.ts';
import { listNews, readNews, saveWays, sendDaily, unreadNews } from '../src/core/news.ts';
import { siteUrl } from '../src/core/render.ts';
import { checkTexts } from '../src/core/spelling.ts';
import { saveUser } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

// Parts of the editor look at the page as soon as they are loaded.
vi.stubGlobal('document', { documentElement: { dataset: {}, lang: 'pl' }, getElementById: () => null, querySelector: () => null });
const { comboOf, isFree, shownCombo } = await import('../src/admin/blocks/keys.ts');
const { spokenText } = await import('../src/admin/blocks/voice.ts');
vi.unstubAllGlobals();

const asked: { address: string; headers: Record<string, string> }[] = [];
const answers: Partial<Record<string, () => Buffer>> = {};
vi.mock('../src/core/outside.ts', async (original) => ({
  ...(await original<object>()),
  requestOutside: async (address: string, { headers = {} }: { headers?: Record<string, string> }) => {
    asked.push({ address, headers });
    const answer = answers[address];
    return { status: answer ? 200 : 404, statusText: '', headers: {}, body: answer ? answer() : Buffer.from('') };
  },
}));

describe('writing', () => {
  const words = (text: string, code = 'pl'): string[] =>
    hintsIn(text, code).map((hint) => `${hint.kind}:${text.slice(hint.from, hint.to)}>${hint.fixes[0] ?? ''}`);
  it('finds mistakes people make and keeps quiet about good text', () => {
    expect(words('Napewno przyjdę, bo chcę to wziąść.')).toEqual(['spelling:Napewno>Na pewno', 'spelling:wziąść>wziąć']);
    expect(words('Wiem że  to to jest "dobre" , prawda.')).toEqual([
      'comma: że>, że',
      'spaces:  > ',
      'twice:to to>to',
      'quotes:"dobre">„dobre”',
      'space-before: >',
    ]);
    expect(words('Dzisiaj piszemy krótko, dlatego że czas ucieka. Mimo że pada, idziemy na spacer – do parku.')).toEqual([]);
    expect(words(`${'słowo inne '.repeat(16)}koniec. Krótkie zdanie.`).filter((item) => item.startsWith('long'))).toHaveLength(1);
    expect(words('We utilize alot of tools in order to help.', 'en')).toEqual([
      'wordy:utilize>use',
      'spelling:alot>a lot',
      'wordy:in order to>to',
    ]);
    expect(words('Ich weiß, daß er garnicht kommt. Die, die kommen, sind nett.', 'de')).toEqual([
      'spelling:daß>dass',
      'spelling:garnicht>gar nicht',
    ]);
  });
  it('turns spoken signs into signs', () => {
    expect(spokenText('dzień dobry przecinek panie Janie kropka jak się masz znak zapytania', 'pl', '')).toBe(
      'Dzień dobry, panie Janie. Jak się masz?',
    );
    expect(spokenText('i dalej', 'pl', 'Zaczęte')).toBe(' i dalej');
    expect(spokenText('koniec nowy akapit nowa myśl', 'pl', 'x ')).toBe('koniec\nNowa myśl');
    expect(spokenText('добрий день кома як справи знак питання', 'uk', '')).toBe('Добрий день, як справи?');
    expect(spokenText('venite punto interrogativo sono appunto qui punto', 'it', '')).toBe('Venite? Sono appunto qui.');
  });
  it('names shortcuts by places of keys and refuses those the browser needs', () => {
    expect(comboOf({ ctrlKey: false, metaKey: true, altKey: true, shiftKey: false, code: 'KeyM' })).toBe('Ctrl+Alt+KeyM');
    expect(['Ctrl+KeyT', 'Ctrl+KeyC', 'KeyA', 'Shift+KeyA', 'Alt+KeyA', 'Ctrl+Shift+KeyQ', 'Alt+Shift+Digit5'].map(isFree)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(shownCombo('Ctrl+Alt+Backslash')).toBe('Ctrl+Alt+\\');
  });
  it('asks a LanguageTool server about many paragraphs at once', async () => {
    await setOption('spelling_url', 'http://127.0.0.1:8081/v2/check');
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (address, init) => {
      expect(String(address)).toBe('http://127.0.0.1:8081/v2/check');
      const text = (init!.body as URLSearchParams).get('text')!;
      return Response.json({
        matches: [{ offset: text.indexOf('kotk'), length: 4, message: 'Literówka', replacements: [{ value: 'kotek' }] }],
      });
    });
    expect(await checkTexts(['Ala ma psa.', 'I kotk.'], 'pl')).toEqual([
      [],
      [{ from: 2, to: 6, kind: 'server', fixes: ['kotek'], text: 'Literówka' }],
    ]);
    expect(fetched).toHaveBeenCalledTimes(1);
    fetched.mockRestore();
  });
});

beforeEach(async () => {
  await freshSite();
  await account('boss', 'administrator');
});

describe('the history of settings', () => {
  beforeEach(() => watchOptions());
  it('notes what people change and takes one change back without the later ones', async () => {
    await setOption('plugin_shop', { name: 'A', colour: 'red', key: encrypt('secret') });
    await setOption('plugin_shop', { name: 'B', colour: 'red', key: encrypt('other') });
    await setOption('plugin_shop', { ...option<any>('plugin_shop', {}), colour: 'blue' });
    await setOption('content_version', 'x');
    const list = await optionChanges();
    expect(list.map((item) => item.name)).toEqual(['plugin_shop', 'plugin_shop', 'plugin_shop']);
    expect(list[1].parts).toEqual([
      { path: 'name', before: 'A', after: 'B' },
      { path: 'key', before: '••••••', after: '••••••' },
    ]);
    await undoOption(list[1].id);
    expect(option<any>('plugin_shop', {})).toMatchObject({ name: 'A', colour: 'blue' });
    await setOption('posts_per_page', 5);
    await undoOption((await optionChanges())[0].id);
    expect(option('posts_per_page')).toBe(10);
    await dropOption('posts_per_page');
  });
  it('sees single fields inside values', () => {
    expect(partsOf({ a: { b: 1, c: [1, 2] } }, { a: { b: 2, c: [1, 3] } }).map((part) => part.path)).toEqual(['a.b', 'a.c[2]']);
    expect(undone({ a: 1 }, { a: 2, b: 3 }, { a: 2, b: 3, c: 4 })).toEqual({ a: 1, c: 4 });
  });
});

describe('messages to the team', () => {
  const sent: string[] = [];
  beforeEach(() => {
    sent.length = 0;
    addFilter('mail.transport', () => ({
      name: 'test',
      send: async (message: { to: string; subject: string }) => {
        sent.push(`${message.to}: ${message.subject}`);
      },
    }));
  });
  const admin = (path: string): string => `<p>Treść &amp; więcej</p><p><a href="${siteUrl(path)}">x</a></p>`;
  it('stay in the panel and go by e-mail as each person wants', async () => {
    const anna = await saveUser({
      login: 'anna',
      email: 'anna@firma.pl',
      name: 'Anna',
      role: 'editor',
      password: 'long-enough-word',
    } as any);
    await saveUser({ login: 'jan', email: 'jan@dom.pl', name: 'Jan', role: 'subscriber', password: 'long-enough-word' } as any);
    await sendMail({ to: 'anna@firma.pl', subject: 'Zamówienie', html: admin('/admin/x/shop/orders?id=1') });
    await saveWays(anna, { other: 'panel', content: 'daily', bad: 'x' });
    await sendMail({ to: 'Anna@firma.pl', subject: 'Drugie', html: admin('/admin/x/shop/orders?id=2') });
    await sendMail({ to: 'anna@firma.pl', subject: 'Uwaga', topic: 'content', html: '<p>Tekst</p>' });
    await sendMail({ to: 'anna@firma.pl', subject: 'Hasło', private: true, html: admin('/admin/reset') });
    await sendMail({ to: 'anna@firma.pl', subject: 'Twój zakup', html: '<p>Dziękujemy</p>' });
    await sendMail({ to: 'jan@dom.pl', subject: 'Dla klienta', html: admin('/admin') });
    expect(sent).toEqual(['anna@firma.pl: Zamówienie', 'anna@firma.pl: Hasło', 'anna@firma.pl: Twój zakup', 'jan@dom.pl: Dla klienta']);
    const { items } = await listNews(anna);
    expect(items.map((item) => [item.title, item.topic, item.url])).toEqual([
      ['Uwaga', 'content', ''],
      ['Drugie', 'shop', '/admin/x/shop/orders?id=2'],
      ['Zamówienie', 'shop', '/admin/x/shop/orders?id=1'],
    ]);
    expect(items[1].body).toBe('Treść & więcej\nx');
    expect(await sendDaily(sendMail)).toBe(1);
    expect(sent.at(-1)).toMatch(/^anna@firma.pl: /);
    expect(await sendDaily(sendMail)).toBe(0);
    expect((await listNews(anna)).items).toHaveLength(3);
    expect(await readNews(anna, items[1].id)).toBe('/admin/x/shop/orders?id=2');
    expect(await unreadNews(anna)).toBe(2);
  });
  it('written to the site itself reach every administrator', async () => {
    await setOption('admin_email', 'biuro@firma.pl');
    await sendMail({ to: 'biuro@firma.pl', subject: 'Zadanie', topic: 'system', html: '<p>x</p>' });
    expect([sent, (await listNews(1)).items.map((item) => item.title)]).toEqual([['biuro@firma.pl: Zadanie'], ['Zadanie']]);
  });
});

describe('people on a copy for tests', () => {
  it('are hidden everywhere in the same way, and the team is not', async () => {
    const hide = masker(new Set(['boss@example.com']));
    expect(hide('shop_orders', 'email', 'anna@firma.pl')).toBe(hide('comments', 'email', 'Anna@firma.pl'));
    expect(hide('shop_orders', 'email', 'boss@example.com')).toBe('boss@example.com');
    const data = JSON.parse(
      String(
        hide(
          'shop_orders',
          'data',
          JSON.stringify({ billing: { name: 'Anna Kos', phone: '600 700 800', city: 'Kraków' }, note: 'Proszę dzwonić', total: '12.50' }),
        ),
      ),
    );
    expect(JSON.stringify(data)).not.toMatch(/Anna|600|Kraków|dzwoni/);
    expect(data.total).toBe('12.50');
  });
  it('do not come back to the site under invented names', async () => {
    const id = await saveUser({
      login: 'anna',
      email: 'anna@firma.pl',
      name: 'Anna Kos',
      role: 'subscriber',
      password: 'long-enough-word',
    } as any);
    await insert('comments', {
      post_id: null,
      parent_id: null,
      user_id: id,
      author: 'Anna Kos',
      email: 'anna@firma.pl',
      url: '',
      content: 'Dobre',
      status: 'approved',
      created_at: now(),
    }).catch(() => undefined);
    const live = {
      users: [(await get('SELECT * FROM {users} WHERE id = 1'))!, (await get('SELECT * FROM {users} WHERE id = ?', id))!].map((row) => ({
        ...row,
      })),
    };
    await maskPeople();
    const hidden = (await get('SELECT * FROM {users} WHERE id = ?', id))!;
    expect([hidden.email, hidden.name, hidden.login].join()).not.toMatch(/anna/i);
    expect((await get('SELECT email FROM {users} WHERE id = 1'))!.email).not.toContain('masked');
    const merged = withLive({ users: [{ ...live.users[0] }, { ...hidden }] }, live, 'sqlite');
    expect(merged.users.map((row) => row.email)).toEqual(live.users.map((row) => row.email));
  });
});

describe('changes from a repository', () => {
  const sha = 'a'.repeat(40);
  const deploy = (part: Partial<Deploy> = {}): Deploy => ({
    host: 'github',
    url: 'https://github.com/firma/strona.git',
    branch: 'main',
    token: encrypt('tok'),
    secret: encrypt('hush'),
    on: true,
    ...part,
  });
  it('are read as one commit, with settings and packages only', async () => {
    answers['https://api.github.com/repos/firma/strona/commits/main'] = () =>
      Buffer.from(JSON.stringify({ sha, commit: { message: 'Nowe menu\n\nwięcej' } }));
    answers[`https://api.github.com/repos/firma/strona/tarball/${sha}`] = () =>
      gzipSync(
        tarFile(
          [
            ['strona-a/config/settings.json', '{"tagline":"X"}'],
            ['strona-a/packages/mapa.pressa', 'zip'],
            ['strona-a/config/../../evil.json', '{}'],
            ['strona-a/readme.md', 'x'],
          ].map(([name, text]) => ({ name, data: Buffer.from(text) })),
        ),
      );
    expect(await newest(deploy())).toEqual({ sha, message: 'Nowe menu' });
    expect(asked.at(-1)!.headers.Authorization).toBe('Bearer tok');
    const files = await filesOf(deploy(), sha);
    expect(files.config).toEqual([{ name: 'config/settings.json', text: '{"tagline":"X"}' }]);
    expect(files.packages.map((item) => item.name)).toEqual(['mapa.pressa']);
    await expect(newest(deploy({ branch: 'brak' }))).rejects.toThrow('gałąź');
    await expect(newest(deploy({ url: 'http://x' }))).rejects.toThrow('adres repozytorium');
    expect(deploySettings()).toBeNull();
  });
  it('start only from a signed message', () => {
    const body = Buffer.from('{"ref":"refs/heads/main"}');
    const sum = createHmac('sha256', 'hush').update(body).digest('hex');
    expect(isFromRepository(deploy(), new Headers({ 'x-hub-signature-256': `sha256=${sum}` }), body)).toBe(true);
    expect(isFromRepository(deploy(), new Headers({ 'x-hub-signature-256': `sha256=${sum.replace(/^./, 'z')}` }), body)).toBe(false);
    expect(isFromRepository(deploy({ host: 'gitea' }), new Headers({ 'x-gitea-signature': sum }), body)).toBe(true);
    expect(isFromRepository(deploy({ host: 'gitlab' }), new Headers({ 'x-gitlab-token': 'hush' }), body)).toBe(true);
    expect(isFromRepository(deploy({ host: 'gitlab' }), new Headers(), body)).toBe(false);
  });
});
