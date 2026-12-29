import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loosePlaces, movePlaces } from '../plugins/directory/model.ts';
import { insert } from '../src/core/db.ts';
import { addFilter, applyFilters, doAction, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { renderBlock } from '../src/core/blocks.ts';
import { setOption } from '../src/core/options.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { entryFields } from '../src/core/entry-fields.ts';
import { readFields } from '../src/core/fields.ts';
import { findPost, meta, permalink, queryPosts, savePost, saveTerm, type Post } from '../src/core/posts.ts';
import { contentHtml, sign, siteUrl } from '../src/core/render.ts';
import { parseCsv } from '../src/core/csv.ts';
import { can, type User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

const KITS = ['people', 'papers', 'school', 'office', 'parish', 'club', 'jobs', 'directory', 'works', 'fields', 'bip', 'forms'];
const sent: Message[] = [];
let boss: User;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  for (const name of KITS) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  await setOption('timezone', 'Europe/Warsaw');
  boss = await account('boss', 'administrator');
  addFilter('mail.transport', () => ({ name: 'test', send: async (message) => void sent.push(message) }), 10, 'test');
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
const clock = (now: string) => vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
const visit = <T>(address: string, run: () => T, user: User | null = null): T => {
  const url = new URL(address, 'https://example.com');
  return duringVisit({ request: new Request(url), url, user, address: '1.2.3.4' }, run);
};
const page = async (post: Post, query = '', user: User | null = null): Promise<string> =>
  visit(`${siteUrl(await permalink(post))}${query}`, () => contentHtml(post), user);
const block = (name: string, attributes: Record<string, unknown> = {}, address = '/', user: User | null = null): Promise<string> =>
  visit(address, () => renderBlock(name, attributes, null), user);
const call = async (path: string, query = '', user: User | null = null): Promise<Response> => {
  const url = new URL(`https://example.com/pressa/${path}${query}`);
  return pluginRoute(path)!({ request: new Request(url), url, user, address: '1.2.3.4', sure: false });
};
const add = (type: string, title: string, values: Record<string, unknown> = {}, more: Record<string, unknown> = {}): Promise<Post> =>
  savePost({ type, status: 'publish', title, meta: values, ...more });

describe('a sports club', () => {
  beforeEach(async () => {
    await togglePlugin('club', true);
    clock('2027-03-10T17:00:00Z');
  });
  it('keeps a match on the lists also when nobody has entered its result', async () => {
    const team = await add('team', 'Seniorzy');
    const game = (rival: string, day: string, more = {}) =>
      add('match', `Mecz z ${rival}`, { cl_team: team.id, cl_rival: rival, cl_day: day, cl_hour: '15:00', ...more });
    await game('Lech', '2027-03-06');
    await game('Wisła', '2027-02-27', { cl_us: 2, cl_them: 1 });
    await game('Odra', '2027-03-10');
    await game('Warta', '2027-03-20');
    const results = await block('club-matches', { kind: 'results', count: 10 });
    expect([results.indexOf('Lech') < results.indexOf('Wisła'), results.includes('czekamy na wynik'), results.includes('2:1')]).toEqual([
      true,
      true,
      true,
    ]);
    const coming = await block('club-matches', { kind: 'coming', count: 10 });
    expect([coming.includes('Odra'), coming.includes('Warta'), coming.includes('Lech')]).toEqual([true, true, false]);
    expect(await block('club-matches', { kind: 'next', count: 10 })).toContain('Warta');
    expect(await page(team)).toContain('Lech');
  });
  it('counts a table from the matches without writing them twice', async () => {
    const team = await add('team', 'Seniorzy');
    const league = await add('league', 'Liga okręgowa', {
      cl_own: 'Orzeł',
      cl_games: [
        { home: 'Lech', away: 'Wisła', hs: 1, as: 1 },
        { home: 'Orzeł', away: 'Lech', hs: 3, as: 0 },
        { home: 'Wisła', away: 'Orzeł' },
      ],
    });
    const game = (rival: string, values: object) =>
      add('match', rival, { cl_team: team.id, cl_rival: rival, cl_day: '2027-03-01', cl_league: league.id, ...values });
    // The first is typed in the table too, the second only waits there for its result, and the third belongs to no table.
    await game('lech', { cl_us: 3, cl_them: 0 });
    await game('Wisła', { cl_us: 2, cl_them: 1, cl_away: true });
    await add('match', 'Towarzyski', { cl_team: team.id, cl_rival: 'Lech', cl_day: '2027-03-02', cl_us: 9, cl_them: 0 });
    const html = await page(league);
    const row = (name: string) =>
      html
        .match(new RegExp(`<th scope="row">${name}</th>(.*?)</tr>`))![1]
        .replace(/<[^>]+>/g, ' ')
        .trim();
    expect(row('Orzeł').split(/\s+/)).toEqual(['2', '2', '0', '0', '5:1', '6']);
    expect(row('Lech').split(/\s+/)).toEqual(['2', '0', '1', '1', '1:4', '1']);
    expect(html).toContain('<tr class="is-own"><td>1</td><th scope="row">Orzeł');
    expect(await block('club-table', { league: league.id })).toContain('5:1');
  });
  it('gives fixtures for the calendar of a phone', async () => {
    const team = await add('team', 'Seniorzy');
    const other = await add('team', 'Juniorzy');
    await add('match', 'A', {
      cl_team: team.id,
      cl_rival: 'Lech; Poznań',
      cl_day: '2027-07-20',
      cl_hour: '15:30',
      cl_place: 'Stadion, ul. Długa 1',
    });
    await add('match', 'B', { cl_team: team.id, cl_rival: 'Warta', cl_day: '2027-03-20', cl_away: true });
    await add('match', 'C', { cl_team: other.id, cl_rival: 'Odra', cl_day: '2027-03-21' });
    const response = await call('club/matches.ics', `?team=${team.id}`);
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    const text = await response.text();
    expect(text).toContain('DTSTART:20270720T133000Z');
    expect(text).toContain('SUMMARY:Seniorzy - Lech\\; Poznań');
    expect(text).toContain('LOCATION:Stadion\\, ul. Długa 1');
    expect(text).toContain('DTSTART;VALUE=DATE:20270320\r\nDTEND;VALUE=DATE:20270321');
    expect(text).toContain('SUMMARY:Warta - Seniorzy');
    expect(text).not.toContain('Odra');
    expect(await (await call('club/matches.ics')).text()).toContain('Odra');
    expect((await call('club/matches.ics', '?team=999')).status).toBe(404);
    expect(await page(team)).toContain(`/pressa/club/matches.ics?team=${team.id}`);
  });
  it('says plainly that there is nothing yet', async () => {
    expect(await block('club-matches', { kind: 'results', count: 5 })).toContain('Nie ma jeszcze wyników.');
    expect(await block('club-table', {})).toContain('Wybierz tabelę');
  });
});

const screenOf = (plugin: string, slug: string) => screens().find((item) => item.plugin === plugin && item.slug === slug)!;
const show = async (plugin: string, slug: string, query = '', user = boss): Promise<string> => {
  const url = new URL(`https://example.com/admin/x/${plugin}/${slug}${query}`);
  return screenOf(plugin, slug).render({ user, url, params: url.searchParams });
};
const act = async (plugin: string, slug: string, action: string, fields: Record<string, string | Blob> = {}, user = boss) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  const url = new URL(`https://example.com/admin/x/${plugin}/${slug}`);
  return screenOf(plugin, slug).actions![action](form, { user, url, params: url.searchParams });
};

describe('a school', () => {
  const lesson = (day: string, from: string, what: string, who = '', where = '') => ({ day, from, to: '', what, who, where });
  beforeEach(async () => {
    await togglePlugin('school', true);
    // A Tuesday.
    clock('2027-03-09T07:00:00Z');
  });
  it('shows substitutions as rows, with the plan and on a list for the whole school', async () => {
    const first = await add('class_plan', '1a', {
      sc_lessons: [lesson('3', '08:00', 'Matematyka', 'Anna Nowak', '12'), lesson('3', '09:00', 'Muzyka', 'Jan Lis')],
      sc_changes: [
        { date: '2027-03-10', from: '08:00', who: 'Ewa Sowa', where: '7', note: 'sprawdzian <przełożony>' },
        { date: '2027-03-10', from: '09:00', off: true },
        { date: '2027-03-08', from: '08:00', who: 'Dawny Zastępca' },
      ],
    });
    const html = await page(first);
    expect(html).toContain('Matematyka, Anna Nowak</td><td>Ewa Sowa, sala 7</td><td>sprawdzian &lt;przełożony&gt;');
    expect(html).toContain('<b>odwołana</b>');
    expect(html).not.toContain('Dawny Zastępca');
    await add('class_plan', '2b', {
      sc_lessons: [lesson('5', '10:00', 'Fizyka', 'Jan Lis')],
      sc_changes: [{ date: '2027-03-26', from: '10:00', who: 'Ewa Sowa' }],
    });
    const week = await block('school-changes', { days: 7 });
    expect([week.includes('<td>1a</td>'), week.includes('2b')]).toEqual([true, false]);
    expect(await block('school-changes', { days: 30 })).toContain('<td>2b</td>');
    clock('2027-04-01T07:00:00Z');
    expect(await block('school-changes', { days: 7 })).toContain('Nie ma zastępstw.');
  });
  it('puts the plan of a teacher together from all classes', async () => {
    expect(await block('school-teacher')).toContain('Plan jest jeszcze pusty.');
    await add('class_plan', '1a', {
      sc_lessons: [lesson('1', '08:00', 'Matematyka', 'Anna Nowak', '12'), lesson('2', '08:00', 'Muzyka', 'Jan Lis')],
    });
    await add('class_plan', '2b', {
      sc_lessons: [lesson('4', '10:00', 'Algebra', 'anna nowak')],
      sc_changes: [{ date: '2027-03-11', from: '10:00', who: 'Jan Lis' }],
    });
    const choice = await block('school-teacher');
    expect(choice.match(/<option>/g)?.length).toBe(2);
    const anna = await block('school-teacher', {}, '/plan/?nauczyciel=Anna%20Nowak');
    for (const part of ['Matematyka', '1a, sala 12', 'Algebra', '2b', 'Jan Lis']) expect(anna).toContain(part);
    expect(anna).not.toContain('Muzyka');
    const jan = await block('school-teacher', { teacher: 'Jan Lis' });
    expect([jan.includes('Muzyka'), jan.includes('Algebra, anna nowak'), jan.includes('Matematyka')]).toEqual([true, true, false]);
    expect(await block('school-teacher', {}, '/plan/?nauczyciel=<script>')).not.toContain('<script>');
  });
  it('takes plans of all classes from one sheet, after a look at what will change', async () => {
    const old = await add('class_plan', '1A', {
      sc_lessons: [lesson('1', '08:00', 'Stara lekcja')],
      sc_changes: [{ date: '2027-03-10', from: '08:00', who: 'Ewa' }],
      sc_note: 'Zebranie w środę',
    });
    const sheet = (text: string, encode = (value: string): BlobPart => value) => ({ file: new File([encode(text)], 'plan.csv') });
    await expect(act('school', 'plans', 'read', sheet('klasa;sala\n1a;2'))).rejects.toThrow(
      'W pierwszym wierszu brakuje kolumn: dzień, od, przedmiot.',
    );
    await expect(act('school', 'plans', 'save')).rejects.toThrow('Wczytaj plik jeszcze raz.');
    await act(
      'school',
      'plans',
      'read',
      sheet(
        'Klasa;Dzień;Od;Do;Przedmiot;Nauczyciel;Sala\n1a;środa;8:00;8:45;Matematyka;Anna Nowak;12\n1a;pon;9.00-9.45;;Polski;;\n2b;Piątek;10:00;10:45;"Język; obcy";Jan;\n2b;niedziela;10:00;;Coś;;\n;;;;;;\n',
        // The way Excel in Poland saves a sheet.
        (text) =>
          Buffer.from(
            [...text].map((letter) => ({ ń: 0xf1, ś: 0x9c, ą: 0xb9, ę: 0xea })[letter] ?? letter.charCodeAt(0)),
          ) as unknown as BlobPart,
      ),
    );
    const html = await show('school', 'plans');
    for (const part of ['zastąpi obecne lekcje', 'powstanie nowy plan', 'Wiersz 5: dzień']) expect(html).toContain(part);
    expect((await meta(old.id)).sc_lessons[0].what).toBe('Stara lekcja');
    expect(await act('school', 'plans', 'save', { live: '1' })).toBe('Nowe plany: 1, zmienione: 1, pominięte: 0.');
    const values = await meta(old.id);
    expect(values.sc_lessons).toEqual([
      { day: '1', from: '09:00', to: '09:45', what: 'Polski', who: '', where: '' },
      { day: '3', from: '08:00', to: '08:45', what: 'Matematyka', who: 'Anna Nowak', where: '12' },
    ]);
    expect([values.sc_note, values.sc_changes.length]).toEqual(['Zebranie w środę', 1]);
    expect(await block('school-teacher', { teacher: 'Jan' })).toContain('Język; obcy');
    expect(await show('school', 'plans')).not.toContain('Zapisz plany');
  });
  it('leaves plans alone that somebody may not change', async () => {
    await add('class_plan', '1a', { sc_lessons: [lesson('1', '08:00', 'Stara lekcja')] }, { author_id: boss.id });
    const writer = await account('writer', 'author');
    await act('school', 'plans', 'read', { file: new File(['klasa,dzień,od,przedmiot\n1a,wt,8:00,Nowa'], 'a.csv') }, writer);
    expect(await show('school', 'plans', '', writer)).toContain('pominiemy, bo nie możesz');
    expect(await act('school', 'plans', 'save', {}, writer)).toBe('Nowe plany: 0, zmienione: 0, pominięte: 1.');
    expect(await show('school', 'plans')).not.toContain('Zapisz plany');
  });
});

/** A form sent by a visitor, filled in at a human pace. */
const send = async (
  path: string,
  fields: Record<string, string>,
  purpose = path.split('/')[0],
  user: User | null = null,
  from = '1.2.3.4',
) => {
  const form = new FormData();
  const stamp = String(Date.now() - 5000);
  for (const [name, value] of Object.entries({ stamp, check: sign(`${purpose}:${stamp}`), ...fields })) form.append(name, value);
  const url = new URL(`https://example.com/pressa/${path}`);
  const response = (await pluginRoute(path)!({
    request: new Request(url, { method: 'POST', body: form }),
    url,
    user,
    address: from,
    sure: false,
  })) as Response;
  return { status: response.status, to: response.headers.get('location') ?? '' };
};
const group = (taxonomy: string, name: string): Promise<number> => saveTerm({ taxonomy, name });

describe('lists with nothing in them', () => {
  it('say so for people, whatever the list is narrowed to', async () => {
    await togglePlugin('people', true);
    const empty = 'Nie ma tu jeszcze żadnych osób.';
    const team = await group('person_group', 'Zarząd');
    expect(await block('people-list', { split: true })).toContain(empty);
    expect(await block('people-list', { group: team })).toContain(empty);
    await add('person', 'Bez Zespołu');
    expect(await block('people-list', { group: team })).toContain(empty);
    // A person without a team does not disappear when the list is divided into teams.
    expect(await block('people-list', { split: true })).toContain('Bez Zespołu');
  });
  it('let visitors find a person by words, team and language', async () => {
    await togglePlugin('people', true);
    const team = await group('person_group', 'Zespół spadkowy');
    await add(
      'person',
      'Anna Nowak',
      { pe_scope: 'Łowiectwo, spadki', pe_langs: 'polski, angielski' },
      { terms: { person_group: [team] } },
    );
    await add('person', 'Jan Lis', { pe_scope: 'rozwody', pe_langs: 'Polski' });
    await add('person', 'Ewa Tajna', { pe_scope: 'spadki' }, { password: 'x' });
    const names = async (query: string, attributes = {}) =>
      [...(await block('people-list', { find: true, ...attributes }, `/ludzie/${query}`)).matchAll(/<h3><a[^>]*>([^<]+)/g)].map(
        (one) => one[1],
      );
    expect(await names('')).toEqual(['Anna Nowak', 'Jan Lis']);
    expect(await names('?szukaj=łowiectwo')).toEqual(['Anna Nowak']);
    expect(await names('?szukaj=spadki')).toEqual(['Anna Nowak']);
    expect(await names(`?zespol=${team}`)).toEqual(['Anna Nowak']);
    expect(await names('?jezyk=polski')).toEqual(['Anna Nowak', 'Jan Lis']);
    expect(await names('?jezyk=angielski&szukaj=100%25')).toEqual([]);
    // Without the search the address changes nothing.
    expect(await names('?szukaj=spadki', { find: false })).toEqual(['Anna Nowak', 'Jan Lis']);
    const html = await block('people-list', { find: true }, '/ludzie/?szukaj="><script>');
    expect([html.includes('<script>'), html.includes('Nikt nie pasuje'), html.match(/<option/g)?.length]).toEqual([false, true, 5]);
  });
  it('say so for papers', async () => {
    await togglePlugin('papers', true);
    const empty = 'Nie ma tu jeszcze dokumentów.';
    const rules = await group('paper_group', 'Regulaminy');
    expect(await block('papers-list')).toContain(empty);
    expect(await block('papers-list', { group: rules })).toContain(empty);
  });
});

describe('the bulletin', () => {
  beforeEach(async () => {
    await togglePlugin('bip', true);
  });
  it('counts every change of an entry, also beyond the fiftieth', async () => {
    const post = await add('bip', 'Majątek', { bip_maker: 'Skarbnik', bip_made: '2027-01-01' });
    for (let index = 1; index <= 60; index++) await savePost({ title: `Majątek ${index}` }, post.id);
    const html = await page((await findPost(post.id))!);
    expect(html).toContain('Rejestr zmian (61)');
  });
  it('gives the whole register as a sheet, and only of what is public', async () => {
    const post = await add('bip', 'Majątek; gmina', { bip_maker: 'Skarbnik', bip_made: '2027-01-01' });
    const other = await add('bip', '=SUMA(A1)', { bip_maker: 'x', bip_made: '2027-01-01' });
    for (let index = 1; index <= 55; index++) await savePost({ content: `<p>${index}</p>`, meta: { bip_why: 'Uchwała' } }, post.id);
    const rows = parseCsv(await (await call('bip/rejestr-zmian.csv')).text());
    expect(rows).toHaveLength(58);
    expect(rows[0]).toEqual(['Kiedy', 'Informacja', 'Co się stało', 'Co się zmieniło', 'Powód', 'Kto']);
    expect(rows[1].slice(1, 5)).toEqual(['Majątek; gmina', 'Zmieniono', 'treść', 'Uchwała']);
    expect(rows.find((row) => row[1].includes('SUMA'))![1]).toBe("'=SUMA(A1)");
    const own = await call('bip/rejestr-zmian.csv', `?post=${other.id}`);
    expect(parseCsv(await own.text())).toHaveLength(2);
    await savePost({ status: 'draft' }, other.id);
    expect((await call('bip/rejestr-zmian.csv', `?post=${other.id}`)).status).toBe(404);
    expect((await call('bip/rejestr-zmian.csv', '?post=x')).status).toBe(404);
    expect(await page((await findPost(post.id))!)).toContain(`rejestr-zmian.csv?post=${post.id}`);
  });
  it('gives an empty register when nothing has happened', async () => {
    expect(parseCsv(await (await call('bip/rejestr-zmian.csv')).text())).toHaveLength(1);
  });
  describe('takes requests for information', () => {
    const ask = (fields: Record<string, string>, from?: string) =>
      send('bip/request', { what: 'Umowy z 2026 roku', way: 'email', page: '/bip/wniosek/', ...fields }, 'bip', null, from);
    beforeEach(async () => {
      clock('2027-01-31T09:00:00Z');
      await setOption('plugin_bip', { ask: true, ask_to: 'urzad@example.com' });
    });
    it('writes them down with a day for the answer and tells both sides', async () => {
      const { to } = await ask({ email: 'Jan@Example.com', name: 'Jan <b>' });
      expect(to).toBe('/bip/wniosek/?problem=ok#wniosek');
      expect(await block('bip-request', {}, to)).toContain('Wniosek dotarł.');
      expect(sent.map((letter) => letter.to)).toEqual(['jan@example.com', 'urzad@example.com']);
      expect(sent[0].html).toContain('14 lutego 2027');
      const list = await show('bip', 'requests');
      expect(list).toContain('1/2027');
      expect(list).toContain('Jan &lt;b&gt;');
      clock('2027-02-15T09:00:00Z');
      expect(await show('bip', 'requests')).toContain('Po terminie');
      expect(await show('bip', 'check')).toContain('<span class="status pending">Odpowiedzi na wnioski w terminie</span>');
    });
    it('refuses what nobody could answer and gives the text back', async () => {
      const wrong: Record<string, string>[] = [
        {},
        { email: 'zly' },
        { way: 'post', email: 'a@example.com' },
        { what: ' ', email: 'a@example.com' },
      ];
      for (const fields of wrong) {
        const { to } = await ask(fields, JSON.stringify(fields));
        expect(to).toMatch(/^\/bip\/wniosek\/\?problem=data&szkic=[\w-]{24}#wniosek$/);
        expect(await block('bip-request', {}, to)).toContain('role="alert"');
      }
      const { to } = await ask({ way: 'post', what: 'Umowy & aneksy' }, 'x');
      const form = await block('bip-request', {}, to);
      expect(form).toContain('Umowy &amp; aneksy</textarea>');
      expect(form).toContain('value="post" checked');
      expect((await ask({ way: 'post', address: 'Rynek 1' }, 'y')).to).toContain('problem=sent');
      expect((await ask({ email: 'a@example.com', page: '//zla.example.com' }, 'y')).to).toMatch(/^\/\?/);
      expect((await ask({ email: 'a@example.com', website_confirm: 'x' }, 'z')).to).toContain('problem=slow');
      for (let index = 0; index < 6; index++) await ask({}, 'w');
      expect((await ask({ email: 'a@example.com' }, 'w')).to).toBe('/bip/wniosek/?problem=many#wniosek');
      await setOption('plugin_bip', {});
      expect(await block('bip-request')).toBe('');
      expect((await ask({ email: 'a@example.com' }, 'v')).to).toBe('/');
    });
    it('answers, puts off and closes them', async () => {
      await ask({ email: 'jan@example.com' });
      await expect(act('bip', 'requests', 'later', { id: '1', due: '2027-04-01', why: 'dużo umów' })).rejects.toThrow('dwa miesiące');
      await act('bip', 'requests', 'later', { id: '1', due: '2027-03-31', why: 'dużo umów' });
      expect(sent.at(-1)!.html).toContain('31 marca 2027');
      await expect(act('bip', 'requests', 'remove', { id: '1' })).rejects.toThrow('Najpierw załatw');
      await expect(act('bip', 'requests', 'answer', { id: '1', note: ' ' })).rejects.toThrow('Napisz odpowiedź.');
      await act('bip', 'requests', 'answer', { id: '1', note: 'Umowy są\npod <adresem>' });
      expect(sent.at(-1)).toMatchObject({ to: 'jan@example.com', replyTo: 'urzad@example.com' });
      expect(sent.at(-1)!.html).toContain('Umowy są<br>pod &lt;adresem&gt;');
      await expect(act('bip', 'requests', 'refuse', { id: '1' })).rejects.toThrow('jest już załatwiony');
      expect(await show('bip', 'requests')).toContain('Żaden wniosek nie czeka');
      expect(await show('bip', 'requests', '?show=closed')).toContain('Załatwiony');
      expect(((await applyFilters('personal.export', {}, 'jan@example.com')) as any).bip_requests).toHaveLength(1);
      await act('bip', 'requests', 'remove', { id: '1' });
      expect(await show('bip', 'requests', '?id=1')).toContain('Nie ma już tego wniosku.');
    });
    it('keeps a request open when the answer cannot be sent', async () => {
      await ask({ email: 'jan@example.com' });
      addFilter('mail.transport', () => ({ name: 'broken', send: async () => Promise.reject(new Error('nie działa')) }), 20, 'test');
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await expect(act('bip', 'requests', 'answer', { id: '1', note: 'Proszę' })).rejects.toThrow('dalej czeka');
      expect(await show('bip', 'requests')).toContain('1/2027');
    });
    it('opens the screen only to people who may publish in the bulletin', async () => {
      expect(screenOf('bip', 'requests').capability).toBe('publish.bip');
      expect(can(await account('writer', 'author'), 'publish.bip')).toBe(false);
      expect(can(boss, 'publish.bip')).toBe(true);
    });
  });
});

describe('the directory of companies', () => {
  beforeEach(async () => {
    await togglePlugin('directory', true);
    clock('2027-03-10T09:00:00Z');
  });
  it('keeps the address a company typed, also after an editor saves it', async () => {
    await setOption('plugin_directory', { join: true });
    const answer = await send('directory/join', {
      title: 'Piekarnia',
      email: 'piekarnia@example.com',
      about: 'Chleb na zakwasie',
      address: 'Łódź, Piotrkowska 5',
      page: '/dodaj-firme/',
    });
    expect(answer.to).toContain('problem=ok');
    const { posts } = await queryPosts({ type: 'company', status: 'pending' });
    const company = await savePost({ status: 'publish' }, posts[0].id);
    expect(await page(company)).toContain('Łódź, Piotrkowska 5');
    // What the form of the panel sends back when nobody has touched it.
    const fields = (await entryFields('company', company.id, '')).filter((field) => field.name.startsWith('dr_'));
    const values = await meta(company.id);
    await savePost({ meta: readFields(fields, values, values) }, company.id);
    expect(await page(company)).toContain('Łódź, Piotrkowska 5');
    expect(await block('directory-list', {}, '/katalog/?szukaj=piotrkowska')).toContain('Piekarnia');
  });
  it('gives back what somebody has typed when a field is wrong', async () => {
    await setOption('plugin_directory', { join: true });
    const { to } = await send('directory/join', {
      title: 'Piekarnia "U Ani"',
      email: 'zly adres',
      about: 'Chleb & bułki',
      page: '/dodaj/',
    });
    expect(to).toMatch(/^\/dodaj\/\?problem=data&szkic=/);
    const form = await block('directory-join', {}, to);
    expect(form).toContain('value="Piekarnia &quot;U Ani&quot;"');
    expect(form).toContain('Chleb &amp; bułki</textarea>');
    clock('2027-03-10T10:30:00Z');
    expect(await block('directory-join', {}, to)).not.toContain('U Ani');
  });
  it('lists all companies on pages, the highlighted ones first', async () => {
    for (let index = 1; index <= 25; index++) await add('company', `Firma ${String(index).padStart(2, '0')}`);
    await add('company', 'Żabka', { dr_star: '2027-03-10' });
    await add('company', 'Zegarmistrz', { dr_star: '2027-03-09' });
    const first = await block('directory-list', { count: 10 });
    expect(first).toContain('Firmy: 27');
    expect(first.match(/<li/g)).toHaveLength(10);
    expect([first.indexOf('Żabka') < first.indexOf('Firma 01'), first.includes('Zegarmistrz')]).toEqual([true, false]);
    const last = await block('directory-list', { count: 10 }, '/katalog/?strona=3&szukaj=');
    expect(last).toContain('Zegarmistrz');
    expect(last.match(/<li/g)).toHaveLength(7);
  });
  it('narrows the list to a trade with its parts and to words', async () => {
    const food = await group('company_group', 'Jedzenie');
    const bread = await saveTerm({ taxonomy: 'company_group', name: 'Piekarnie', parent_id: food });
    await add('company', 'Bochen', { dr_address: 'Łódź' }, { terms: { company_group: [bread] } });
    await add('company', 'Warsztat', { dr_address: 'Łódź' });
    await add('company', 'Ukryta', { dr_address: 'Łódź' }, { password: 'x' });
    const list = (query: string, attributes = {}) => block('directory-list', attributes, `/katalog/${query}`);
    expect(await list(`?branza=${food}`)).toContain('Firmy: 1');
    expect(await list('?szukaj=łódź')).toContain('Firmy: 2');
    expect(await list('?szukaj=łódź', { group: food })).toContain('Bochen');
    expect(await list('?szukaj=100%25')).toContain('Żadna firma nie pasuje');
    expect(await list('?szukaj="><script>&strona=-1')).not.toContain('<script>');
    expect(await list('?strona=99')).toContain('Nie ma tu jeszcze żadnych firm.');
  });
  it('moves addresses without a point out of the field of the map, once', async () => {
    const old = await add('company', 'Dawna', { dr_place: { label: 'Rynek 1' } });
    const good = await add('company', 'Dobra', { dr_place: { lat: 52.1, lng: 21, label: 'Warszawa' } });
    expect(await loosePlaces()).toHaveLength(1);
    await movePlaces();
    expect(await meta(old.id)).toMatchObject({ dr_address: 'Rynek 1', dr_place: null });
    expect((await meta(good.id)).dr_place.lat).toBe(52.1);
    expect(await loosePlaces()).toHaveLength(0);
    expect(await page(good)).toContain('Warszawa');
  });

  describe('lets a company look after its data', () => {
    let company: Post;
    const link = (): string => new URL(/href="([^"]+klucz=[^"]+)"/.exec(sent.at(-1)!.html)![1]).searchParams.get('klucz')!;
    const askKey = (email: string, from?: string) => send('directory/key', { post: String(company.id), email }, 'directory', null, from);
    const edit = (klucz: string, fields: Record<string, string> = {}, user: User | null = null, from?: string) =>
      send(
        'directory/edit',
        {
          post: String(company.id),
          klucz,
          title: 'Piekarnia',
          about: 'Chleb',
          dr_address: 'Rynek 1',
          dr_mail: 'firma@example.com',
          ...fields,
        },
        'directory',
        user,
        from,
      );
    beforeEach(async () => {
      await setOption('plugin_directory', { edit: 'review' });
      company = await add(
        'company',
        'Piekarnia',
        {
          dr_mail: 'firma@example.com',
          dr_address: 'Rynek 1',
          dr_place: { lat: 52, lng: 21, label: 'Rynek 1' },
        },
        { excerpt: 'Chleb' },
      );
    });
    it('sends a link only to the address of the company and says the same to everybody', async () => {
      const wrong = await askKey('obcy@example.com');
      expect(sent).toHaveLength(0);
      const right = await askKey('Firma@example.com');
      expect(right.to).toBe(wrong.to);
      expect(sent.map((letter) => letter.to)).toEqual(['firma@example.com']);
      const own = await page(company, `?klucz=${link()}`);
      expect(own).toContain('action="/pressa/directory/edit"');
      expect(await page(company)).not.toContain('action="/pressa/directory/edit"');
      for (let index = 0; index < 5; index++) await askKey('firma@example.com', `from ${index}`);
      expect(sent).toHaveLength(3);
      clock('2027-03-11T09:00:01Z');
      expect(await page(company, `?klucz=${link()}`)).not.toContain('action="/pressa/directory/edit"');
    });
    it('keeps changes for a look and saves only what has changed', async () => {
      await askKey('firma@example.com');
      const key = link();
      const { to } = await edit(key, { dr_address: 'Nowa 2', dr_phone: '600 100 200', dr_nip: '5260250274' });
      expect(to).toContain('problem=waits');
      expect(sent.at(-1)!.html).toContain('/admin/x/directory/changes');
      expect((await meta(company.id)).dr_address).toBe('Rynek 1');
      expect(await page(company, `?klucz=${key}`)).toContain('value="Nowa 2"');
      await savePost({ excerpt: 'Chleb i bułki' }, company.id);
      const list = await show('directory', 'changes');
      for (const part of ['Rynek 1', 'Nowa 2', 'punkt na mapie zniknie']) expect(list).toContain(part);
      const id = /name="id" value="(\d+)"/.exec(list)![1];
      await expect(act('directory', 'changes', 'accept', { id: '999', post: String(company.id) })).rejects.toThrow('już nie ma');
      const writer = await account('writer', 'author');
      await expect(act('directory', 'changes', 'accept', { id, post: String(company.id) }, writer)).rejects.toThrow('Nie możesz');
      await act('directory', 'changes', 'accept', { id, post: String(company.id) });
      expect(await meta(company.id)).toMatchObject({ dr_address: 'Nowa 2', dr_phone: '600 100 200', dr_place: null });
      expect((await findPost(company.id))!.excerpt).toBe('Chleb i bułki');
      expect(sent.at(-1)).toMatchObject({ to: 'firma@example.com' });
      expect(await show('directory', 'changes')).toContain('Żadna zmiana nie czeka');
      expect(
        (await edit(key, { dr_address: 'Nowa 2', about: 'Chleb i bułki', dr_phone: '600 100 200', dr_nip: '5260250274' })).to,
      ).toContain('problem=same');
    });
    it('throws rejected changes away and tells the company why', async () => {
      await askKey('firma@example.com');
      await edit(link(), { title: 'NAJLEPSZA PIEKARNIA' });
      const id = /name="id" value="(\d+)"/.exec(await show('directory', 'changes'))![1];
      await act('directory', 'changes', 'reject', { id, post: String(company.id), why: 'Bez <reklam>' });
      expect(sent.at(-1)!.html).toContain('Bez &lt;reklam&gt;');
      expect((await findPost(company.id))!.title).toBe('Piekarnia');
    });
    it('refuses strangers, old links and wrong data', async () => {
      expect((await edit('')).to).toContain('problem=old');
      expect((await edit(`${Date.now() + 9e6}.abc`)).to).toContain('problem=old');
      await askKey('firma@example.com');
      const key = link();
      const other = await add('company', 'Inna', { dr_mail: 'inna@example.com' });
      expect((await edit(key, { post: String(other.id) })).to).toContain('problem=old');
      for (const fields of [
        { dr_www: 'javascript:alert(1)' },
        { dr_nip: '123' },
        { title: ' ' },
        { dr_mail: 'x' },
        { group: '999' },
      ] as Record<string, string>[]) {
        const { to } = await edit(key, fields, null, JSON.stringify(fields));
        expect(to).toContain('problem=company');
        expect(await page(company, new URL(to, 'https://example.com').search)).toContain('Sprawdź nazwę');
      }
      // The link belongs to the address it was sent to.
      await savePost({ meta: { dr_mail: 'nowy@example.com' } }, company.id);
      expect((await edit(key, {}, null, 'b')).to).toContain('problem=old');
      await setOption('plugin_directory', {});
      expect((await edit(key, {}, null, 'c')).to).toBe('/');
      expect(await page(company)).not.toContain('directory/key');
    });
    it('opens the form to the account of the owner, and saves at once when the site says so', async () => {
      const owner = await account('owner', 'subscriber');
      const other = await account('other', 'subscriber');
      await savePost({ meta: { dr_owner: owner.id } }, company.id);
      await setOption('plugin_directory', { edit: 'live' });
      expect(await page(company, '', owner)).toContain('action="/pressa/directory/edit"');
      expect(await page(company, '', other)).not.toContain('action="/pressa/directory/edit"');
      expect((await edit('', { dr_phone: '1' }, other)).to).toContain('problem=old');
      expect((await edit('', { dr_phone: '600' }, owner)).to).toContain('problem=saved');
      expect(await meta(company.id)).toMatchObject({ dr_phone: '600', dr_place: { lat: 52 } });
    });
  });

  it('carries messages to a company without showing its address', async () => {
    const company = await add('company', 'Piekarnia', { dr_mail: 'firma@example.com' });
    const write = (fields: Record<string, string> = {}, from?: string) =>
      send(
        'directory/message',
        { post: String(company.id), from: 'Jan', reply: 'jan@example.com', words: 'Czy jest <żytni>?', ...fields },
        'directory',
        null,
        from,
      );
    // Switched off, it sends nothing.
    expect((await write()).to).not.toContain('told');
    expect(await page(company)).toContain('firma@example.com');
    await setOption('plugin_directory', { talk: true });
    const html = await page(company);
    expect([html.includes('firma@example.com'), html.includes('Napisz do firmy')]).toEqual([false, true]);
    expect(JSON.stringify(await applyFilters('seo.graph', [], company, ''))).not.toContain('firma@example.com');
    expect((await write()).to).toContain('problem=told');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'firma@example.com', replyTo: 'jan@example.com' });
    expect(sent[0].html).toContain('Czy jest &lt;żytni&gt;?');
    const { to } = await write({ reply: 'zly' });
    expect(await page(company, new URL(to, 'https://example.com').search)).toContain('Czy jest &lt;żytni&gt;?</textarea>');
    for (let index = 0; index < 29; index++) await write({}, `from ${index}`);
    expect((await write({}, 'last')).to).toContain('problem=crowd');
    expect(sent).toHaveLength(30);
    const silent = await add('company', 'Bez adresu');
    expect(await page(silent)).not.toContain('Napisz do firmy');
  });
  it('does not keep pages with its forms for others', async () => {
    const company = await add('company', 'Piekarnia');
    const keeps = (path: string) => applyFilters('cache.page', true, new URL(path, 'https://example.com'));
    expect(await keeps(await permalink(company))).toBe(false);
    expect(await keeps('/firmy/')).toBe(true);
    const form = await add(
      'page',
      'Dodaj',
      {},
      { content: '<div class="block-dynamic" data-block="directory-join" data-attrs="{}"></div>' },
    );
    expect(await keeps(await permalink(form))).toBe(false);
    expect(await keeps(await permalink(await add('page', 'Zwykła')))).toBe(true);
  });
});

describe('a parish', () => {
  beforeEach(async () => {
    await togglePlugin('parish', true);
    // A Wednesday.
    clock('2027-03-10T09:00:00Z');
  });
  const week = (day: string, what: string) => add('intentions', what, { pr_week: day, pr_rows: [{ day, hour: '07:00', what }] });
  it('shows intentions of the next week as soon as they are written', async () => {
    expect(await block('parish-intentions')).toContain('nie wpisano');
    await week('2027-03-08', 'Za Annę');
    expect(await block('parish-intentions')).not.toContain('Następny tydzień');
    await week('2027-03-15', 'Za Jana');
    await week('2027-03-22', 'Za Ewę');
    await week('2027-03-01', 'Za Piotra');
    const html = await block('parish-intentions');
    expect(html.indexOf('Za Annę')).toBeLessThan(html.indexOf('Następny tydzień'));
    expect(html.indexOf('Następny tydzień')).toBeLessThan(html.indexOf('Za Jana'));
    for (const other of ['Za Ewę', 'Za Piotra']) expect(html).not.toContain(other);
    expect(await block('parish-intentions', { next: false })).not.toContain('Za Jana');
    clock('2027-03-14T22:59:00Z');
    expect(await block('parish-intentions')).toContain('Za Annę');
    clock('2027-03-15T00:00:00Z');
    expect(await block('parish-intentions')).not.toContain('Za Annę');
  });
  it('says that the present week is missing when only the next one is written', async () => {
    await week('2027-03-15', 'Za Jana');
    expect(await block('parish-intentions')).toMatch(/nie wpisano[\s\S]*Następny tydzień[\s\S]*Za Jana/);
  });
});

describe('questions about a tender', () => {
  let tender: Post;
  const ask = (fields: Record<string, string> = {}, from?: string) =>
    send(
      'office/ask',
      { post: String(tender.id), words: 'Czy <termin> jest stały?', email: 'Firma@example.com', ...fields },
      'office',
      null,
      from,
    );
  beforeEach(async () => {
    await togglePlugin('office', true);
    clock('2027-03-10T09:00:00Z');
    tender = await add('tender', 'Remont drogi', { of_until: '2027-03-30', of_hour: '10:00', of_ask: '2027-03-20' });
  });
  it('takes a question, and shows it with the answer but without the person', async () => {
    expect(await page(tender)).toContain('action="/pressa/office/ask"');
    expect((await ask()).to).toContain('problem=asked');
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toContain('/admin/x/office/questions');
    expect(await page(tender)).not.toContain('stały?');
    const list = await show('office', 'questions');
    expect(list).toContain('Czy &lt;termin&gt; jest stały?');
    expect(list).toContain('firma@example.com');
    const id = /name="id" value="(\d+)"/.exec(list)![1];
    await expect(act('office', 'questions', 'answer', { id, words: 'Czy termin jest stały?', answer: ' ' })).rejects.toThrow('Wpisz');
    const writer = await account('writer', 'author');
    await expect(act('office', 'questions', 'answer', { id, words: 'a', answer: 'b' }, writer)).rejects.toThrow('Nie możesz');
    await act('office', 'questions', 'answer', { id, words: 'Czy termin jest stały?', answer: 'Tak.\n<Zawsze>' });
    const html = await page(tender);
    expect(html).toContain('Czy termin jest stały?</summary><p>Tak.<br>&lt;Zawsze&gt;');
    expect(html).not.toContain('firma@example.com');
    expect(sent.at(-1)).toMatchObject({ to: 'firma@example.com' });
    // A correction changes the page and writes to nobody.
    await act('office', 'questions', 'answer', { id, words: 'Czy termin jest stały?', answer: 'Nie.' });
    expect([sent.length, (await page(tender)).includes('Nie.')]).toEqual([2, true]);
    await act('office', 'questions', 'close', { id });
    expect(await page(tender)).not.toContain('Nie.');
    expect(await show('office', 'questions', '?show=old')).toContain('Bez publikacji');
    await act('office', 'questions', 'remove', { id });
    await expect(act('office', 'questions', 'remove', { id })).rejects.toThrow('Nie ma już');
  });
  it('takes questions only until their day and only with an address', async () => {
    const { to } = await ask({ email: 'zly' });
    expect(await page(tender, new URL(to, 'https://example.com').search)).toContain('Czy &lt;termin&gt; jest stały?</textarea>');
    clock('2027-03-21T09:00:00Z');
    expect(await page(tender)).not.toContain('office/ask');
    await ask({}, 'late');
    clock('2027-03-10T09:00:00Z');
    tender = await add('tender', 'Bez pytań', { of_until: '2027-03-30', of_hour: '10:00' });
    expect(await page(tender)).not.toContain('office/ask');
    await ask({}, 'other');
    tender = await add('tender', 'Szkic', { of_until: '2027-03-30', of_ask: '2027-03-20' }, { status: 'draft' });
    expect((await ask({}, 'draft')).to).toBe('/');
    expect(sent).toHaveLength(0);
    expect(await show('office', 'questions')).toContain('Żadne pytanie nie czeka');
  });
  it('gives and erases what it knows about a person, and keeps the published answer', async () => {
    await ask();
    await ask({ words: 'Drugie' }, 'b');
    const [id] = /name="id" value="(\d+)"/.exec(await show('office', 'questions'))!.slice(1);
    await act('office', 'questions', 'answer', { id, words: 'Pytanie', answer: 'Odpowiedź' });
    const data = (await applyFilters('personal.export', {}, 'firma@example.com')) as Record<string, any>;
    expect(data.tender_questions).toHaveLength(2);
    await doAction('personal.erase', 'firma@example.com', () => {});
    expect(((await applyFilters('personal.export', {}, 'firma@example.com')) as Record<string, any>).tender_questions).toHaveLength(0);
    expect(await page(tender)).toContain('Odpowiedź');
    expect(await show('office', 'questions')).not.toContain('Drugie');
  });
});

describe('offers of work', () => {
  const offer = (title: string, values: object = {}, more = {}) =>
    add('job', title, { jb_city: 'Kraków', jb_where: 'site', jb_per: 'MONTH', ...values }, more);
  beforeEach(async () => {
    await togglePlugin('jobs', true);
    clock('2027-03-10T09:00:00Z');
  });
  it('narrows open offers in the database', async () => {
    await offer('Kucharz', { jb_contract: ['FULL_TIME'], jb_country: 'PL' });
    await offer('Kelner', { jb_city: 'Łódź', jb_where: 'remote', jb_contract: ['PART_TIME', 'CONTRACTOR'] });
    await offer('Kierowca', { jb_city: 'Berlin', jb_country: 'DE', jb_currency: 'EUR', jb_from: '3000' });
    await offer('Dawna', { jb_city: 'Opole', jb_until: '2027-03-09' });
    await offer('Dzisiejsza', { jb_until: '2027-03-10' });
    const list = (query = '', attributes: Record<string, unknown> = { find: true }) =>
      block('jobs-list', attributes, `/praca-lista/${query}`);
    const names = (html: string) => [...html.matchAll(/<h3><a[^>]*>([^<]+)/g)].map((match) => match[1]).sort();
    const all = await list();
    expect(names(all)).toEqual(['Dzisiejsza', 'Kelner', 'Kierowca', 'Kucharz']);
    expect(all).toContain('Oferty: 4');
    expect(all).toContain('Berlin, Niemcy');
    expect(all).not.toContain('Opole');
    expect(names(await list('?miejsce=Łódź'))).toEqual(['Kelner']);
    expect(names(await list('?gdzie=remote'))).toEqual(['Kelner']);
    expect(names(await list('?umowa=CONTRACTOR'))).toEqual(['Kelner']);
    expect(names(await list('?kraj=DE'))).toEqual(['Kierowca']);
    expect(names(await list('?kraj=PL'))).toEqual(['Dzisiejsza', 'Kelner', 'Kucharz']);
    expect(names(await list('?szukaj=kuchar'))).toEqual(['Kucharz']);
    expect(await list('?szukaj=astronauta')).toContain('Żadna oferta nie pasuje');
    // Without the search the address changes nothing.
    expect(names(await list('?gdzie=remote', {}))).toHaveLength(4);
    expect(names(await list('?strona=2', { count: 5 }))).toHaveLength(0);
  });
  it('tells people and search engines the country and the currency', async () => {
    const abroad = await offer('Kierowca', { jb_city: 'Berlin', jb_country: 'de', jb_currency: 'EUR', jb_from: '3000', jb_to: '3500,50' });
    const html = await page(abroad);
    for (const part of ['Berlin, Niemcy', '€', 'miesięcznie']) expect(html).toContain(part);
    expect(html).not.toContain('zł');
    const graph = JSON.stringify(await applyFilters('seo.graph', [], abroad, ''));
    for (const part of ['"addressCountry":"DE"', '"currency":"EUR"']) expect(graph).toContain(part);
    const old = await offer('Kucharz', { jb_from: '6000' });
    expect(await page(old)).toContain('6000 zł miesięcznie');
    const home = JSON.stringify(await applyFilters('seo.graph', [], old, ''));
    for (const part of ['"addressCountry":"PL"', '"currency":"PLN"']) expect(home).toContain(part);
  });
  it('says that there is no work now', async () => {
    expect(await block('jobs-list')).toContain('Teraz');
    expect(await block('jobs-list', { find: true })).toContain('Teraz');
  });
});

describe('works', () => {
  it('have their own authors on the page, on the list and for search engines', async () => {
    await togglePlugin('works', true);
    await setOption('site_title', 'Wydawnictwo');
    const book = await add('work', 'Lalka', { wk_kind: 'book', wk_who: 'Jan <Lis>, Ewa Sowa', wk_day: '2027-01-02' });
    const own = await add('work', 'Album', { wk_kind: 'album', wk_day: '2027-02-02' });
    expect(await page(book)).toContain('Jan &lt;Lis&gt;, Ewa Sowa');
    const graph = (await applyFilters('seo.graph', [], book, '')) as Record<string, any>[];
    expect(JSON.stringify(graph)).toContain('"author":[{"@type":"Person","name":"Jan <Lis>"},{"@type":"Person","name":"Ewa Sowa"}]');
    expect(JSON.stringify(await applyFilters('seo.graph', [], own, ''))).toContain('"name":"Wydawnictwo"');
    const list = await block('works-list');
    expect(list.indexOf('Album')).toBeLessThan(list.indexOf('Lalka'));
    const one = await block('works-list', { who: 'Ewa Sowa' });
    expect([one.includes('Lalka'), one.includes('Album')]).toEqual([true, false]);
    expect(await block('works-list', { kind: 'album' })).not.toContain('Lalka');
  });
});

describe('a field in a text', () => {
  it('prints dates and links, and never what only editors see', async () => {
    await togglePlugin('fields', true);
    await insert('field_groups', {
      name: 'dane',
      title: 'Dane',
      active: 1,
      position: 0,
      location: JSON.stringify([[{ param: 'type', operator: '==', value: 'post' }]]),
      fields: JSON.stringify([
        { name: 'kiedy', label: 'Kiedy', type: 'date' },
        { name: 'gdzie', label: 'Gdzie', type: 'link' },
        { name: 'adres', label: 'Adres', type: 'url' },
        { name: 'poczta', label: 'Poczta', type: 'email' },
        { name: 'rok', label: 'Rok', type: 'number' },
        { name: 'tajne', label: 'Tajne', type: 'text', inner: true },
        { name: 'klucz', label: 'Klucz', type: 'secret' },
      ]),
    });
    const print = async (code: string, values: object): Promise<string> =>
      page(await add('post', 'Wpis', { ...values }, { content: `<p>${code}</p>` }));
    expect((await entryFields('post', 0, '')).map((field) => field.name)).toContain('kiedy');
    expect(await print('[pole name="kiedy"]', { kiedy: '2027-03-09' })).toContain('9 marca 2027');
    expect(await print('[pole name="kiedy" format="short"]', { kiedy: '2027-03-09' })).toContain('9.03.2027');
    expect(await print('[pole name="gdzie"]', { gdzie: { url: 'https://example.org/a', label: 'Tu & teraz' } })).toContain(
      '<a href="https://example.org/a">Tu &amp; teraz</a>',
    );
    expect(await print('[pole name="gdzie"]', { gdzie: { url: 'javascript:alert(1)', label: 'Zły' } })).not.toContain('javascript');
    expect(await print('[pole name="adres" text="Zobacz"]', { adres: 'https://example.org' })).toContain('>Zobacz</a>');
    expect(await print('[pole name="poczta"]', { poczta: 'a@example.org' })).toContain('mailto:a@example.org');
    expect(await print('[pole name="rok"]', { rok: 2027 })).toContain('2027');
    expect(await print('[pole name="tajne"]', { tajne: 'ukryte' })).not.toContain('ukryte');
    expect(await print('[pole name="klucz"]', { klucz: 'ukryte' })).not.toContain('ukryte');
    expect(await print('[pole name="_wewn"]', { _wewn: 'ukryte' })).not.toContain('ukryte');
    expect(await print('[pole name="luzem"]', { luzem: '<b>tekst</b>' })).toContain('&lt;b&gt;tekst');
    expect(await print('[pole name="kiedy"]', {})).toContain('<p></p>');
  });
});
