import { createServer } from 'node:http';
import { beforeEach, expect, it, vi } from 'vitest';
import { makeEntry } from '../plugins/forms/entry.ts';
import { guessMap, readDate, readNumber, targetsOf, type Plan } from '../src/core/bring-rows.ts';
import { changeMany } from '../src/core/bulk.ts';
import { decodeText, parseCsv } from '../src/core/csv.ts';
import { exportSheet, keepSheet, openSheet, reportOf, startImport, tryRows, undoImport, watchImports } from '../src/core/csv-import.ts';
import { runJobs } from '../src/core/queue.ts';
import { findSource, readNow, saveSource, watchSources, type Source } from '../src/core/sources.ts';
import { contentType } from '../src/core/types.ts';
import { offerUndo, undo } from '../src/core/undo.ts';
import { knownFields, lanesOf, readView, viewArgs } from '../src/core/views.ts';
import { renderBlock } from '../src/core/blocks.ts';
import { count, insert } from '../src/core/db.ts';
import { byDistance, byFact, matchesPattern, refreshFacts, whereFact } from '../src/core/facts.ts';
import { buildFields, fieldProblems } from '../src/core/field-builder.ts';
import type { Field } from '../src/core/fields.ts';
import { compute, isTrue, parse } from '../src/core/formula.ts';
import { locate } from '../src/core/geocode.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { togglePlugin } from '../src/core/plugins.ts';
import { deletePost, findPost, meta, queryPosts, restorePost, savePost, trashPost } from '../src/core/posts.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

const group = (fields: Field[], type = 'post') =>
  insert('field_groups', {
    name: `g-${type}`,
    title: 'Dane',
    active: 1,
    position: 0,
    location: JSON.stringify([[{ param: 'type', operator: '==', value: type }]]),
    fields: JSON.stringify(fields),
  });
const add = (title: string, values: Record<string, unknown>, type = 'post', status = 'publish') =>
  savePost({ type, title, status: status as 'publish', meta: values });
beforeEach(async () => {
  await freshSite();
  await togglePlugin('fields', true);
});

it('counts formulas without running anything else', () => {
  const values = {
    cena: 100,
    vat: 23,
    imie: 'Ola',
    rows: [
      { n: 2, c: 1.1 },
      { n: 1, c: 2.2 },
    ],
    od: '2026-01-10',
    do: '2026-01-15',
    pusta: null,
  };
  expect(compute('round(cena * (1 + vat / 100); 2)', values)).toBe(123);
  expect(compute('sum(rows.c) + 0,1', values)).toBe(3.4);
  expect(compute('join(" "; imie; pusta; "K.")', values)).toBe('Ola K.');
  expect(compute('days(do; od)', values)).toBe(5);
  expect(compute('if(cena > 50 and vat = 23; "drogo"; "tanio")', values)).toBe('drogo');
  expect([compute('cena / 0', values), compute('nieznane + 1', values), compute('-cena * 2', values)]).toEqual([null, 1, -200]);
  expect([isTrue('do >= od', values), isTrue('do < od', values), isTrue('not(empty(imie))', values)]).toEqual([true, false, true]);
  for (const bad of ['cena *', '(1', 'process.exit()', 'constructor("x")', '1 2', 'a[0]', '`x`']) expect(() => parse(bad), bad).toThrow();
  expect(compute('__proto__', values)).toBeNull();
  expect(() => parse('('.repeat(300))).toThrow();
});
it('knows shapes of values', () => {
  expect([
    matchesPattern('nip', '526-025-09-95'),
    matchesPattern('nip', '5260250996'),
    matchesPattern('post', '30-001'),
    matchesPattern('AA-9999', 'KR-1234'),
    matchesPattern('AA-9999', 'KR-12345'),
    matchesPattern('9*', '1abc'),
  ]).toEqual([true, false, true, true, false, true]);
});
it('keeps computed fields, unique values and rules at every save', async () => {
  await group([
    { name: 'sku', label: 'Numer', type: 'text', unique: true, pattern: 'AA-99' },
    { name: 'od', label: 'Od', type: 'date' },
    { name: 'do', label: 'Do', type: 'date', rule: 'do >= od', wrong: 'koniec jest przed początkiem.' },
    { name: 'cena', label: 'Cena', type: 'number' },
    { name: 'brutto', label: 'Brutto', type: 'computed', formula: 'round(cena * 1,23; 2)' },
  ]);
  const first = await add('A', { sku: 'KR-01', cena: 10, brutto: 999 });
  expect((await meta(first.id)).brutto).toBe(12.3);
  await savePost({ meta: { cena: 20 } }, first.id);
  expect((await meta(first.id)).brutto).toBe(24.6);
  await expect(add('B', { sku: 'kr-01' })).rejects.toThrow(/Numer: „kr-01” jest już/);
  await expect(add('B', { sku: 'KR-1' })).rejects.toThrow(/Numer/);
  await expect(add('B', { od: '2026-02-02', do: '2026-02-01' })).rejects.toThrow('Do: koniec jest przed początkiem.');
  expect(
    (await queryPosts({ type: 'post', status: ['publish', 'draft'], search: 'B' })).posts.filter((post) => post.title === 'B'),
  ).toEqual([]);
  // Two saves at once: only one of them gets the value.
  const both = await Promise.allSettled([add('C', { sku: 'KR-07' }), add('D', { sku: 'KR-07' })]);
  expect(both.map((item) => item.status).sort()).toEqual(['fulfilled', 'rejected']);
  await trashPost(first.id);
  const second = await add('E', { sku: 'KR-01' });
  await restorePost(first.id);
  expect((await findPost(first.id))?.status).toBe('draft');
  await deletePost(second.id);
  expect(await count('SELECT COUNT(*) FROM {field_facts} WHERE post_id = ?', second.id)).toBe(0);
});
it('keeps both sides of a relation in step', async () => {
  await group([{ name: 'ksiazki', label: 'Książki', type: 'relationship', postType: 'page', mirror: 'autor' }]);
  await group([{ name: 'autor', label: 'Autor', type: 'post', postType: 'post', mirror: 'ksiazki' }], 'page');
  const [lem, prus] = [await add('Lem', {}), await add('Prus', {})];
  const [solaris, lalka] = [await add('Solaris', { autor: lem.id }, 'page'), await add('Lalka', { autor: lem.id }, 'page')];
  expect((await meta(lem.id)).ksiazki).toEqual([solaris.id, lalka.id]);
  await savePost({ meta: { ksiazki: [lalka.id] } }, prus.id);
  expect([(await meta(lalka.id)).autor, (await meta(lem.id)).ksiazki, (await meta(prus.id)).ksiazki]).toEqual([
    prus.id,
    [solaris.id],
    [lalka.id],
  ]);
  await savePost({ meta: { ksiazki: [] } }, lem.id);
  expect((await meta(solaris.id)).autor).toBeNull();
});
it('filters, sorts and finds what is near', async () => {
  await group([
    { name: 'cena', label: 'Cena', type: 'number', unit: 'zł' },
    { name: 'stan', label: 'Stan', type: 'select', options: { nowy: 'Nowy', uzywany: 'Używany' } },
    { name: 'gdzie', label: 'Gdzie', type: 'place' },
    { name: 'uwagi', label: 'Uwagi', type: 'text', inner: true },
  ]);
  await add('Kraków', { cena: 100, stan: 'nowy', gdzie: { lat: 50.0617, lng: 19.9373, label: 'Rynek' }, uwagi: 'tajne' });
  await add('Wieliczka', { cena: 9, stan: 'uzywany', gdzie: { lat: 49.9872, lng: 20.0644 } });
  await add('Gdańsk', { cena: 50, stan: 'nowy', gdzie: { lat: 54.352, lng: 18.6466 } });
  await add('Bez pól', {});
  const names = async (args: object) => (await queryPosts({ type: 'post', perPage: 20, ...args })).posts.map((post) => post.title);
  expect(await names({ only: [whereFact('cena', { from: 10, to: 100 })], by: byFact('cena', 'number') })).toEqual(['Gdańsk', 'Kraków']);
  expect(await names({ by: byFact('cena', 'number', true) })).toEqual(['Kraków', 'Gdańsk', 'Wieliczka', 'Bez pól']);
  expect(
    await names({ only: [whereFact('gdzie', { near: { lat: 50.06, lng: 19.94, km: 25 } })], by: byDistance('gdzie', 50.06, 19.94) }),
  ).toEqual(['Kraków', 'Wieliczka']);
  expect(await names({ only: [whereFact('stan', { is: ["nowy' OR 1=1", 'uzywany'] })] })).toEqual(['Wieliczka']);
  const show = (search: string, more = {}) =>
    duringVisit({ request: new Request('http://x/'), url: new URL(`http://x/oferty/${search}`), user: null, address: '' }, () =>
      renderBlock(
        'listing',
        {
          type: 'post',
          filters: ['q', 'cena', 'stan', 'gdzie', 'uwagi'],
          sorts: ['cena', '-cena'],
          shown: ['cena', 'uwagi'],
          map: true,
          ...more,
        },
        null,
      ),
    );
  const html = await show('?l_cena_min=20&l_stan=nowy&l_sort=-cena');
  expect(html.indexOf('Kraków</a></h3>')).toBeGreaterThan(-1);
  expect(html.indexOf('Kraków</a></h3>')).toBeLessThan(html.indexOf('Gdańsk</a></h3>'));
  expect(html).not.toContain('Wieliczka');
  expect(html).toMatch(/100\s zł|100\szł/);
  expect(html).not.toContain('tajne');
  expect(html).toContain('data-use="map"');
  expect(await show('?l_q=<script>x</script>&l_cena_min=abc&l_page=-3')).not.toContain('<script>');
  expect(await show('', { layout: 'table' })).toContain('<th scope="col">Cena</th>');
});
it('makes the rows again when fields change', async () => {
  const post = await add('A', { rok: 1999 });
  expect(await count('SELECT COUNT(*) FROM {field_facts}')).toBe(0);
  await group([{ name: 'rok', label: 'Rok', type: 'number' }]);
  expect(await refreshFacts(Date.now() + 5000)).toBe(true);
  expect((await queryPosts({ type: 'post', only: [whereFact('rok', { from: 1990 })] })).posts.map((item) => item.id)).toEqual([post.id]);
});
it('explains a wrong formula before the group is saved', () => {
  const fields = (formula: string) =>
    buildFields([
      { label: 'Cena', type: 'number' },
      { label: 'Brutto', type: 'computed', formula },
    ]);
  expect(fieldProblems(fields('cena * 2'))).toBe('');
  expect(fieldProblems(fields('koszt * 2'))).toContain('koszt');
  expect(fieldProblems(fields('cena *'))).not.toBe('');
});
it('asks for an address once', async () => {
  let asked = 0;
  const server = createServer((_, response) => {
    asked++;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify([{ lat: '50.0617', lon: '19.9373', display_name: 'Kraków' }]));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  await setOption('geo_service', `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  expect(await locate('Kraków')).toEqual({ lat: 50.0617, lng: 19.9373, label: 'Kraków' });
  expect((await locate(' kraków '))?.lat).toBe(50.0617);
  expect((await locate('52.1, 21'))?.lng).toBe(21);
  expect(asked).toBe(1);
  server.close();
});

const csv = (text: string): string => keepSheet(Buffer.from(text));
const plan = (map: Record<string, string>, more: Partial<Plan> = {}): Plan => ({
  type: 'post',
  map,
  key: '',
  mode: 'both',
  status: 'publish',
  userId: null,
  ...more,
});
it('reads sheets of every kind', () => {
  expect(parseCsv('a;b\r\n"x;1";"dwa ""cudzysłowy""\nwiersz"\n\n3;')).toEqual([
    ['a', 'b'],
    ['x;1', 'dwa "cudzysłowy"\nwiersz'],
    ['3', ''],
  ]);
  expect(decodeText(Buffer.from([0xb3, 0xf3, 0xbf, 0x6b, 0x6f]))).toBe('łóżko');
  expect(['1 234,50 zł', '1,234.5', '12.5', '-3', 'abc', '1.234,5'].map(readNumber)).toEqual([1234.5, 1234.5, 12.5, -3, null, 1234.5]);
  expect(['2026-02-28', '28.02.2026', '30.02.2026', '1/3/2026 14:05'].map((value) => readDate(value)?.slice(0, 16) ?? null)).toEqual([
    '2026-02-28T12:00',
    '2026-02-28T12:00',
    null,
    '2026-03-01T14:05',
  ]);
  expect(
    guessMap(
      ['Tytuł', 'Cena (zł)', 'Opis'],
      [
        { key: 'title', label: 'Tytuł' },
        { key: 'content', label: 'Treść' },
        { key: 'field:cena', label: 'Cena', path: 'cena' },
      ],
    ),
  ).toEqual({ title: 'Tytuł', content: 'Opis', 'field:cena': 'Cena (zł)' });
});
it('brings a sheet in, changes it with the next one and takes it back', async () => {
  watchImports();
  await group([
    { name: 'sku', label: 'SKU', type: 'text', unique: true },
    { name: 'cena', label: 'Cena', type: 'number' },
    { name: 'stan', label: 'Stan', type: 'select', options: { n: 'Nowy', u: 'Używany' } },
    { name: 'gdzie', label: 'Gdzie', type: 'place' },
  ]);
  const map = {
    title: 'Nazwa',
    'field:sku': 'SKU',
    'field:cena': 'Cena',
    'field:stan': 'Stan',
    'term:category': 'Kategoria',
    'field:gdzie': 'Mapa',
  };
  const first = csv(
    'Nazwa;SKU;Cena;Stan;Kategoria;Mapa\nDom;A1;"100,5";nowy;Oferty > Domy;50.1, 19.9\nLas;A2;x;Nowy;;\nPole;A1;5;;;\n;A3;1;;;\n=2+2;A4;1;;;',
  );
  const check = await tryRows(openSheet(first), plan(map, { key: 'field:sku' }));
  expect(check.rows.map((row) => row.what)).toEqual(['new', 'wrong', 'new', 'wrong', 'new']);
  expect(await count("SELECT COUNT(*) FROM {terms} WHERE name = 'Domy'")).toBe(0);
  const job = await startImport(first, plan(map, { key: 'field:sku' }), 'Import');
  await runJobs();
  const info = await reportOf(job);
  expect(info!.report).toMatchObject({ made: 2, changed: 1, wrongs: 2 });
  expect(info!.report.wrong.map((item) => item.line)).toEqual([3, 5]);
  const [pole] = (await queryPosts({ type: 'post', only: [whereFact('sku', { is: ['A1'] })] })).posts;
  expect([pole.title, (await meta(pole.id)).cena]).toEqual(['Pole', 5]);
  // What the export gives can be brought back without a change of anything.
  const text = await new Response(exportSheet('post', null)).text();
  expect(text).toContain("'=2+2");
  const back = csv(text);
  const again = await startImport(back, plan(guessMap(openSheet(back).columns, await targetsOf('post')), { key: 'id' }), 'Ponownie');
  await runJobs();
  expect((await reportOf(again))!.report).toMatchObject({ made: 0, wrongs: 0 });
  expect((await queryPosts({ type: 'post', search: '=2+2' })).total).toBe(1);
  await undoImport(job, (await account('boss', 'administrator')).id);
  await runJobs();
  expect((await findPost(pole.id))!.status).toBe('publish');
});
it('brings ten thousand rows without a break and filters them at once', async () => {
  watchImports();
  await group([
    { name: 'cena', label: 'Cena', type: 'number' },
    { name: 'miasto', label: 'Miasto', type: 'select', options: { k: 'Kraków', w: 'Warszawa', g: 'Gdańsk' } },
    { name: 'gdzie', label: 'Gdzie', type: 'place' },
  ]);
  const big = process.env.TEST_BIG ? 10_000 : 600;
  const token = csv(
    `Tytuł;Cena;Miasto;Lat;Lng\n${Array.from({ length: big }, (_, index) => `Oferta ${index};${index % 1000};${['Kraków', 'Warszawa', 'Gdańsk'][index % 3]};${50 + (index % 100) / 50};${19 + (index % 77) / 40}`).join('\n')}`,
  );
  const started = performance.now();
  await startImport(
    token,
    plan({ title: 'Tytuł', 'field:cena': 'Cena', 'field:miasto': 'Miasto', 'field:gdzie.lat': 'Lat', 'field:gdzie.lng': 'Lng' }),
    'Duży',
  );
  await runJobs(Infinity);
  const took = performance.now() - started;
  expect(await count("SELECT COUNT(*) FROM {posts} WHERE title LIKE 'Oferta%'")).toBe(big);
  const visit = (search: string) =>
    duringVisit({ request: new Request('http://x/'), url: new URL(`http://x/${search}`), user: null, address: '' }, () =>
      renderBlock(
        'listing',
        { type: 'post', count: 12, filters: ['cena', 'miasto', 'gdzie'], sorts: ['cena', '-cena'], shown: ['cena', 'miasto'] },
        null,
      ),
    );
  await visit('');
  const times: number[] = [];
  for (const search of ['?l_cena_min=100&l_cena_max=300&l_miasto=k&l_sort=-cena', '?l_near=50.5,19.5&l_km=50', '?l_miasto=w&l_page=3']) {
    const at = performance.now();
    expect(await visit(search)).toContain('Oferta');
    times.push(performance.now() - at);
  }
  if (process.env.TEST_BIG) console.log(`import ${Math.round(took / 1000)} s, filters ${times.map(Math.round).join(', ')} ms`);
  expect(Math.max(...times)).toBeLessThan(process.env.TEST_BIG ? 200 : 1500);
}, 900_000);
it('keeps entries in step with a list of another program', async () => {
  watchSources();
  await group([{ name: 'cena', label: 'Cena', type: 'number' }]);
  let items: object[] = [
    { id: 7, name: 'Biurko', price: { net: 100 } },
    { id: 8, name: 'Fotel', price: { net: 50 } },
  ];
  const outside = await import('../src/core/outside.ts');
  const spy = vi.spyOn(outside, 'fetchOutside').mockImplementation(async (url, options) => {
    expect(options?.headers?.['X-Key']).toBe('tajne');
    return {
      body: Buffer.from(JSON.stringify({ data: { items: url.endsWith('=1') ? items : [] } })),
      headers: { 'content-type': 'application/json' },
    };
  });
  const source: Source = {
    id: 'abc',
    name: 'Meble',
    url: 'https://api.example.com/x?page={page}',
    header: 'X-Key',
    secret: encrypt('tajne'),
    list: 'data.items',
    every: 'day',
    key: 'id',
    gone: 'draft',
    plan: { type: 'post', map: { title: 'name', 'field:cena': 'price.net' }, status: 'publish' },
  };
  await saveSource(source);
  const read = async () => {
    await readNow(findSource('abc')!);
    await runJobs();
    return findSource('abc')!.last;
  };
  expect((await read())?.text).toContain('Nowe: 2');
  const [desk] = (await queryPosts({ type: 'post', search: 'Biurko' })).posts;
  expect((await meta(desk.id)).cena).toBe(100);
  items = [{ id: 7, name: 'Biurko', price: { net: 120 } }];
  expect((await read())?.text).toMatch(/Nowe: 0, zmienione: 1, wycofane: 1/);
  expect((await meta(desk.id)).cena).toBe(120);
  const before = (await findPost(desk.id))!.version;
  await read();
  expect((await findPost(desk.id))!.version).toBe(before);
  items = [];
  expect((await read())?.text).toContain('wycofane: 0');
  expect(await count("SELECT COUNT(*) FROM {options} WHERE value LIKE '%tajne%'")).toBe(0);
  spy.mockRestore();
});
it('changes many entries and goes back, but not over newer work', async () => {
  const boss = await account('boss', 'administrator');
  await group([{ name: 'cena', label: 'Cena', type: 'number' }]);
  const list = [await add('A', { cena: 1 }), await add('B', { cena: 2 }), await add('C', { cena: 3 })];
  const done = await changeMany(
    boss,
    list.map((post) => post.id),
    { type: 'post', what: 'field', name: 'cena', value: '9' },
  );
  expect(done.count).toBe(3);
  const id = await offerUndo(boss.id, 'Zmiana', done.steps);
  await savePost({ title: 'B po zmianie' }, list[1].id);
  await expect(undo(id!, 999)).rejects.toThrow();
  expect(await undo(id!, boss.id)).toContain('2 z 3');
  expect([(await meta(list[0].id)).cena, (await meta(list[1].id)).cena]).toEqual([1, 9]);
  await expect(undo(id!, boss.id)).rejects.toThrow();
  const writer = await account('ola', 'author');
  expect(
    (
      await changeMany(
        writer,
        list.map((post) => post.id),
        { type: 'post', what: 'trash' },
      )
    ).count,
  ).toBe(0);
});
it('looks at entries through conditions kept in the address', async () => {
  await group([
    { name: 'cena', label: 'Cena', type: 'number' },
    { name: 'etap', label: 'Etap', type: 'select', options: { a: 'Nowy', b: 'W toku' } },
  ]);
  await add('A', { cena: 5, etap: 'a' });
  await add('B', { cena: 50, etap: 'b' });
  await add('C', {});
  const known = await knownFields('post');
  const type = contentType('post')!;
  const names = async (query: string) =>
    (await queryPosts({ type: 'post', perPage: 20, ...viewArgs(readView(new URLSearchParams(query), known, type), known) })).posts.map(
      (post) => post.title,
    );
  expect(await names('w=cena~min~10')).toEqual(['B']);
  expect(await names('w=etap~is~w toku')).toEqual(['B']);
  expect((await names('w=cena~none~')).includes('C')).toBe(true);
  expect(await names("w=cena~is~5' OR 1=1")).toEqual([]);
  expect((await names('sort=-cena')).slice(0, 2)).toEqual(['B', 'A']);
  expect(readView(new URLSearchParams('w=haslo~is~x&cols=haslo,cena&group=zla'), known, type)).toMatchObject({
    conditions: [],
    columns: ['cena'],
    group: 'status',
  });
  expect((await lanesOf('etap', known, type, {})).map((lane) => lane.label)).toEqual(['Bez wartości', 'Nowy', 'W toku']);
});
it('makes an entry out of a form that waits for a person', async () => {
  await group([{ name: 'telefon', label: 'Telefon', type: 'text' }]);
  const post = await makeEntry(
    { entry_type: 'post', entry_map: [{ field: 'Ogłoszenie', target: 'content' }], entry_tell: true },
    [
      { label: 'Tytuł', value: 'Sprzedam rower' },
      { label: 'Ogłoszenie', value: 'Stan [formularz id="kontakt"] <script>x()</script><div data-block="html" data-attrs="{}"></div>' },
      { label: 'Telefon', value: '600 100 200' },
      { label: 'Status', value: 'publish' },
    ],
    'ola@example.com',
    'Ogłoszenia',
  );
  expect(post).toMatchObject({ status: 'pending', title: 'Sprzedam rower' });
  expect(post!.content).not.toMatch(/<script|<div|\[formularz/);
  expect(await meta(post!.id)).toMatchObject({ telefon: '600 100 200', _form_sender: 'ola@example.com' });
});
