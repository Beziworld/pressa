import { createServer } from 'node:http';
import { beforeEach, expect, it } from 'vitest';
import { renderBlock } from '../src/core/blocks.ts';
import { count, insert } from '../src/core/db.ts';
import { byDistance, byFact, matchesPattern, refreshFacts, whereFact } from '../src/core/facts.ts';
import { buildFields, fieldProblems } from '../src/core/field-builder.ts';
import type { Field } from '../src/core/fields.ts';
import { compute, isTrue, parse } from '../src/core/formula.ts';
import { locate } from '../src/core/geocode.ts';
import { setOption } from '../src/core/options.ts';
import { togglePlugin } from '../src/core/plugins.ts';
import { deletePost, findPost, meta, queryPosts, restorePost, savePost, trashPost } from '../src/core/posts.ts';
import { duringVisit } from '../src/core/visit.ts';
import { freshSite } from './setup.ts';

const group = (fields: Field[], type = 'post') => insert('field_groups', { name: `g-${type}`, title: 'Dane', active: 1, position: 0, location: JSON.stringify([[{ param: 'type', operator: '==', value: type }]]), fields: JSON.stringify(fields) });
const add = (title: string, values: Record<string, unknown>, type = 'post', status = 'publish') => savePost({ type, title, status: status as 'publish', meta: values });
beforeEach(async () => { await freshSite(); await togglePlugin('fields', true); });

it('counts formulas without running anything else', () => {
  const values = { cena: 100, vat: 23, imie: 'Ola', rows: [{ n: 2, c: 1.1 }, { n: 1, c: 2.2 }], od: '2026-01-10', do: '2026-01-15', pusta: null };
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
  expect([matchesPattern('nip', '526-025-09-95'), matchesPattern('nip', '5260250996'), matchesPattern('post', '30-001'), matchesPattern('AA-9999', 'KR-1234'), matchesPattern('AA-9999', 'KR-12345'), matchesPattern('9*', '1abc')]).toEqual([true, false, true, true, false, true]);
});
it('keeps computed fields, unique values and rules at every save', async () => {
  await group([{ name: 'sku', label: 'Numer', type: 'text', unique: true, pattern: 'AA-99' }, { name: 'od', label: 'Od', type: 'date' }, { name: 'do', label: 'Do', type: 'date', rule: 'do >= od', wrong: 'koniec jest przed początkiem.' }, { name: 'cena', label: 'Cena', type: 'number' }, { name: 'brutto', label: 'Brutto', type: 'computed', formula: 'round(cena * 1,23; 2)' }]);
  const first = await add('A', { sku: 'KR-01', cena: 10, brutto: 999 });
  expect((await meta(first.id)).brutto).toBe(12.3);
  await savePost({ meta: { cena: 20 } }, first.id);
  expect((await meta(first.id)).brutto).toBe(24.6);
  await expect(add('B', { sku: 'kr-01' })).rejects.toThrow(/Numer: „kr-01” jest już/);
  await expect(add('B', { sku: 'KR-1' })).rejects.toThrow(/Numer/);
  await expect(add('B', { od: '2026-02-02', do: '2026-02-01' })).rejects.toThrow('Do: koniec jest przed początkiem.');
  expect((await queryPosts({ type: 'post', status: ['publish', 'draft'], search: 'B' })).posts.filter((post) => post.title === 'B')).toEqual([]);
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
  expect([(await meta(lalka.id)).autor, (await meta(lem.id)).ksiazki, (await meta(prus.id)).ksiazki]).toEqual([prus.id, [solaris.id], [lalka.id]]);
  await savePost({ meta: { ksiazki: [] } }, lem.id);
  expect((await meta(solaris.id)).autor).toBeNull();
});
it('filters, sorts and finds what is near', async () => {
  await group([{ name: 'cena', label: 'Cena', type: 'number', unit: 'zł' }, { name: 'stan', label: 'Stan', type: 'select', options: { nowy: 'Nowy', uzywany: 'Używany' } }, { name: 'gdzie', label: 'Gdzie', type: 'place' }, { name: 'uwagi', label: 'Uwagi', type: 'text', inner: true }]);
  await add('Kraków', { cena: 100, stan: 'nowy', gdzie: { lat: 50.0617, lng: 19.9373, label: 'Rynek' }, uwagi: 'tajne' });
  await add('Wieliczka', { cena: 9, stan: 'uzywany', gdzie: { lat: 49.9872, lng: 20.0644 } });
  await add('Gdańsk', { cena: 50, stan: 'nowy', gdzie: { lat: 54.352, lng: 18.6466 } });
  await add('Bez pól', {});
  const names = async (args: object) => (await queryPosts({ type: 'post', perPage: 20, ...args })).posts.map((post) => post.title);
  expect(await names({ only: [whereFact('cena', { from: 10, to: 100 })], by: byFact('cena', 'number') })).toEqual(['Gdańsk', 'Kraków']);
  expect(await names({ by: byFact('cena', 'number', true) })).toEqual(['Kraków', 'Gdańsk', 'Wieliczka', 'Bez pól']);
  expect(await names({ only: [whereFact('gdzie', { near: { lat: 50.06, lng: 19.94, km: 25 } })], by: byDistance('gdzie', 50.06, 19.94) })).toEqual(['Kraków', 'Wieliczka']);
  expect(await names({ only: [whereFact('stan', { is: ["nowy' OR 1=1", 'uzywany'] })] })).toEqual(['Wieliczka']);
  const show = (search: string, more = {}) => duringVisit({ request: new Request('http://x/'), url: new URL(`http://x/oferty/${search}`), user: null, address: '' }, () => renderBlock('listing', { type: 'post', filters: ['q', 'cena', 'stan', 'gdzie', 'uwagi'], sorts: ['cena', '-cena'], shown: ['cena', 'uwagi'], map: true, ...more }, null));
  const html = await show('?l_cena_min=20&l_stan=nowy&l_sort=-cena');
  expect(html.indexOf('Kraków</a></h3>')).toBeGreaterThan(-1);
  expect(html.indexOf('Kraków</a></h3>')).toBeLessThan(html.indexOf('Gdańsk</a></h3>'));
  expect(html).not.toContain('Wieliczka');
  expect(html).toContain('100 zł');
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
  const fields = (formula: string) => buildFields([{ label: 'Cena', type: 'number' }, { label: 'Brutto', type: 'computed', formula }]);
  expect(fieldProblems(fields('cena * 2'))).toBe('');
  expect(fieldProblems(fields('koszt * 2'))).toContain('koszt');
  expect(fieldProblems(fields('cena *'))).not.toBe('');
});
it('asks for an address once', async () => {
  let asked = 0;
  const server = createServer((_, response) => { asked++; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify([{ lat: '50.0617', lon: '19.9373', display_name: 'Kraków' }])); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  await setOption('geo_service', `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  expect(await locate('Kraków')).toEqual({ lat: 50.0617, lng: 19.9373, label: 'Kraków' });
  expect((await locate(' kraków '))?.lat).toBe(50.0617);
  expect((await locate('52.1, 21'))?.lng).toBe(21);
  expect(asked).toBe(1);
  server.close();
});
