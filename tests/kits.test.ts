import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { standings } from '../plugins/club/plugin.ts';
import { extend } from '../plugins/directory/plugin.ts';
import { stateOf } from '../plugins/office/plugin.ts';
import { pickOf } from '../plugins/proofs/plugin.ts';
import {
  cardOf,
  findMeal,
  followMeal,
  markOf,
  mealOf,
  mealsWhere,
  moveMeal,
  takeMeal,
  timesFree,
  type Wish,
} from '../plugins/restaurant/model.ts';
import { cardHtml, orderHtml } from '../plugins/restaurant/pages.ts';
import { trapHtml } from '../src/core/antispam.ts';
import { all, get } from '../src/core/db.ts';
import { addFilter, applyFilters, removeOwner } from '../src/core/hooks.ts';
import type { Message } from '../src/core/mail.ts';
import { storeFile } from '../src/core/media.ts';
import { setOption } from '../src/core/options.ts';
import { pluginRoute, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { findPost, meta, permalink, savePost, termIds, type Post } from '../src/core/posts.ts';
import { contentHtml, sign, siteUrl } from '../src/core/render.ts';
import { kinds, startSite } from '../src/core/site-start.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { readZip } from '../src/core/zip.ts';
import { account, freshSite } from './setup.ts';

const KITS = ['restaurant', 'people', 'papers', 'school', 'office', 'parish', 'club', 'jobs', 'directory', 'proofs', 'works', 'estate'];
const sent: Message[] = [];
let boss: User;
beforeEach(async () => {
  await freshSite();
  sent.length = 0;
  for (const name of [...KITS, 'booking', 'forms', 'shop', 'giving', 'bip']) stopPlugin(name);
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  await setOption('timezone', 'Europe/Warsaw');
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  removeOwner('test');
  await setOption('active_plugins', []);
  syncPlugins();
});
/** The text of an entry as a visitor sees it on its own page. */
const page = async (post: Post, query = ''): Promise<string> => {
  const url = new URL(`${siteUrl(await permalink(post))}${query}`);
  return duringVisit({ request: new Request(url), url, user: null, address: '1.2.3.4' }, () => contentHtml(post));
};
const at = <T>(address: string, run: () => T): T => {
  const url = new URL(`https://example.com${address}`);
  return duringVisit({ request: new Request(url), url, user: null, address: '1.2.3.4' }, run);
};
const send = async (path: string, fields: Record<string, string | string[]>, address = '1.2.3.4'): Promise<Response> => {
  const url = new URL(`https://example.com/pressa/${path}`);
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) form.append(name, one);
  return pluginRoute(path)!({ request: new Request(url, { method: 'POST', body: form }), url, user: null, address, sure: false });
};
const schema = (post: Post): Promise<Record<string, any>[]> => applyFilters('seo.graph', [], post, '') as Promise<Record<string, any>[]>;

/** Signatures of forms are random letters, and now and then they spell a word this looks for. */
const shown = (html: string): string => html.replace(/<input type="hidden"[^>]*>/g, '');
describe('the site wizard', () => {
  it('sets up every kind of site with its plugins, pages and examples', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const kind of kinds()) {
      const { pages } = await startSite(
        {
          kind: kind.id,
          title: 'Firma',
          tagline: '',
          phone: '',
          email: '',
          address: '',
          color: '',
          theme: 'one',
          pages: kind.pages,
          blog: false,
          clear: false,
          closed: false,
        },
        boss.id,
      );
      for (const one of pages) {
        const html = await page((await findPost(one.id))!);
        expect(shown(html), `${kind.id}: ${one.title}`).not.toMatch(/undefined|\[object|NaN/);
      }
      const names = pages.map((one) => one.title);
      expect(new Set(names).size, `${kind.id}: ${names.join()}`).toBe(names.length);
    }
    // Examples open as well, each with what its plugin adds.
    for (const row of await all("SELECT id FROM {posts} WHERE status = 'publish' AND type NOT IN ('page', 'post') AND password IS NULL")) {
      const post = (await findPost(row.id))!;
      expect(shown(await page(post)), `${post.type}: ${post.title}`).not.toMatch(/undefined|\[object|NaN/);
      await schema(post);
    }
    expect(error.mock.calls.filter(([text]) => !String(text).startsWith('[mail]'))).toEqual([]);
  }, 120_000);
});

describe('a restaurant', () => {
  const NOON = '2027-01-12T10:00:00.000Z';
  let soup: Post;
  let dumplings: Post;
  const wish = (more: Partial<Wish> = {}): Wish => ({
    key: Math.random().toString(36).slice(2).padEnd(24, 'x'),
    kind: 'pickup',
    at: '2027-01-12T11:15:00.000Z',
    name: 'Ola',
    phone: '600100200',
    email: 'ola@example.com',
    note: '',
    language: 'pl',
    way: 'place',
    wanted: [{ dish: soup.id, portion: 0, quantity: 2 }],
    ...more,
  });
  beforeEach(async () => {
    await setOption('plugin_restaurant', {
      hours: 'pn-nd 12:00-14:00',
      lead: 40,
      step: 15,
      most: 2,
      ahead: 1,
      least: '20',
      deliver: true,
      fee: '10',
      free: '100',
      areas: '30-0, 31',
    });
    await togglePlugin('restaurant', true);
    const section = async (name: string) => ({ dish_section: await termIds('dish_section', [name]) });
    soup = await savePost({
      type: 'dish',
      status: 'publish',
      title: 'Żurek',
      excerpt: 'Z jajkiem',
      meta: { rs_price: '24,00', rs_allergens: ['gluten', 'eggs'], rs_away: true },
      terms: await section('Zupy'),
    });
    dumplings = await savePost({
      type: 'dish',
      status: 'publish',
      title: 'Pierogi',
      meta: {
        rs_sizes: [
          { name: 'mała', price: '20' },
          { name: 'duża', price: '32,50' },
        ],
        rs_allergens: ['gluten'],
        rs_diets: ['vegan'],
        rs_away: true,
      },
      terms: await section('Dania'),
    });
    vi.useFakeTimers({ now: new Date(NOON), toFake: ['Date'] });
  });
  it('shows a card with allergens and lets people leave them out', async () => {
    const html = await at('/karta', () => cardHtml({}));
    expect(html).toMatch(/Żurek[\s\S]*<abbr title="Gluten">1<\/abbr>, <abbr title="Jaja">3<\/abbr>[\s\S]*24,00/);
    expect([
      (await at('/karta?bez=eggs', () => cardHtml({}))).includes('Żurek'),
      (await at('/karta?dieta=vegetarian', () => cardHtml({}))).includes('Pierogi'),
      (await at('/karta?dieta=vegetarian', () => cardHtml({}))).includes('Żurek'),
    ]).toEqual([false, true, false]);
    expect((await cardOf()).map(({ section, dishes }) => [section, dishes.length])).toEqual([
      ['Dania', 1],
      ['Zupy', 1],
    ]);
    expect((await schema(soup))[0]).toMatchObject({ '@type': 'MenuItem', offers: { price: '24.00' } });
  });
  it('takes orders for times the kitchen can keep, at prices of the card', async () => {
    // Ten o'clock in London is eleven in Warsaw; the kitchen opens at noon and needs a quarter.
    expect((await timesFree()).map((time) => time.clock)).toEqual(['12:15', '12:30', '12:45', '13:00', '13:15', '13:30', '13:45', '14:00']);
    const one = wish({
      wanted: [
        { dish: soup.id, portion: 0, quantity: 2 },
        { dish: dumplings.id, portion: 1, quantity: 1 },
      ],
    });
    const url = await takeMeal(one, 'https://example.com/na-wynos/');
    expect(await takeMeal(one, 'https://example.com/na-wynos/')).toBe(url);
    const [meal] = await mealsWhere('1 = 1');
    expect([meal.total, meal.status, meal.data.lines.map((line) => line.name), (await mealsWhere('1 = 1')).length]).toEqual([
      8050,
      'new',
      ['Żurek', 'Pierogi, duża'],
      1,
    ]);
    expect(sent.map((mail) => mail.to)).toEqual([expect.any(String), 'ola@example.com']);
    expect((await mealOf(new URL(url).searchParams.get('meal')!))?.id).toBe(meal.id);
    expect(await mealOf(`${meal.id}.zly`)).toBeNull();
    await takeMeal(wish(), 'https://example.com/');
    expect((await timesFree())[0].clock).toBe('12:30');
    await expect(takeMeal(wish(), 'x')).rejects.toThrow('time');
    await moveMeal(meal.id, 'ready');
    expect(sent.at(-1)!.subject).toBe('Zamówienie czeka na odbiór');
  });
  it('refuses what cannot be made or delivered', async () => {
    const fail = (more: Partial<Wish>) =>
      takeMeal(wish(more), 'x').then(
        () => 'taken',
        (error) => error.message,
      );
    const address = (postcode: string) => ({ street: 'Długa 1', postcode, city: 'Kraków' });
    expect([
      await fail({ wanted: [] }),
      await fail({ wanted: [{ dish: soup.id, portion: 3, quantity: 1 }] }),
      await fail({ wanted: [{ dish: soup.id, portion: 0, quantity: -5 }] }),
      await fail({ wanted: [{ dish: dumplings.id, portion: 0, quantity: 0 }] }),
      await fail({ at: '2027-01-12T04:00:00.000Z' }),
      await fail({ way: 'karta' }),
      await fail({ kind: 'delivery', address: address('00-001') }),
    ]).toEqual(['empty', 'dish', 'dish', 'dish', 'time', 'pay', 'area']);
    await savePost({ meta: { rs_price: '10' } }, soup.id);
    expect(await fail({ wanted: [{ dish: soup.id, portion: 0, quantity: 1 }] })).toBe('least');
    await takeMeal(wish({ kind: 'delivery', address: address('30-059') }), 'x');
    expect((await mealsWhere('1 = 1'))[0]).toMatchObject({ total: 3000, data: { fee: 1000 } });
    await savePost({ meta: { rs_out: true } }, soup.id);
    expect(await fail({})).toBe('dish');
  });
  it('hears about payments once', async () => {
    await takeMeal(wish(), 'x');
    const [meal] = await mealsWhere('1 = 1');
    const { run } = await import('../src/core/db.ts');
    await run("UPDATE {rs_orders} SET status = 'held', order_id = 77 WHERE id = ?", meal.id);
    sent.length = 0;
    for (let turn = 0; turn < 3; turn++) await followMeal({ id: 77, status: 'paid', data: {} } as never);
    expect([(await findMeal(meal.id))!.status, (await findMeal(meal.id))!.data.paid, sent.length]).toEqual(['new', true, 2]);
  });
  it('takes the form of the page, and says what is wrong in words of its own', async () => {
    vi.useRealTimers();
    await setOption('plugin_restaurant', { hours: 'pn-nd 0:00-23:59', lead: 0, ahead: 2 });
    const html = await at('/na-wynos', () => orderHtml());
    expect(html).toContain(`name="d${soup.id}-0"`);
    const trap = Object.fromEntries(
      [...html.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)].map((match) => [match[1], match[2]]),
    );
    const fields = {
      ...trap,
      [`d${soup.id}-0`]: '1',
      name: 'Ola',
      phone: '600 100 200',
      email: 'ola@example.com',
      at: (await timesFree())[3].at,
      page: '//evil.com',
      way: 'place',
    };
    // A form sent at once is the work of a program.
    expect((await send('restaurant/order', fields)).headers.get('location')).toBe('/?problem=slow#order');
    vi.useFakeTimers({ now: Date.now() + 20_000, toFake: ['Date'] });
    expect((await send('restaurant/order', { ...fields, email: 'zly' })).headers.get('location')).toBe('/?problem=data#order');
    expect((await send('restaurant/order', fields)).headers.get('location')).toMatch(/^https:\/\/example\.com\/\?meal=\d+\./);
    expect(await at('/?problem=<script>', () => orderHtml())).not.toContain('<script>');
    void trapHtml;
    void markOf;
  });
});

describe('other trades', () => {
  it('count a table from results, with games between level teams first', () => {
    const games = [
      ['A', 'B', 1, 0],
      ['B', 'C', 5, 0],
      ['C', 'A', 1, 0],
      ['A', 'D', 0, 0],
      ['B', 'D', '', ''],
      ['A', 'A', 9, 0],
    ].map(([home, away, hs, as]) => ({ home, away, hs, as }));
    expect(standings({ cl_games: games }).map((row) => [row.name, row.points, row.games, `${row.scored}:${row.conceded}`])).toEqual([
      ['A', 4, 3, '1:1'],
      ['B', 3, 2, '5:1'],
      ['C', 3, 2, '1:5'],
      ['D', 1, 1, '0:0'],
    ]);
    expect(standings({ cl_win: 2, cl_games: games })[0].points).toBe(3);
  });
  it('know the state of a tender from its dates', () => {
    const values = { of_end: '2027-01-12', of_hour: '10:00' };
    expect([
      stateOf(values, '2027-01-12T09:59'),
      stateOf(values, '2027-01-12T10:01'),
      stateOf({ ...values, of_result: 'Firma X' }, '2027-01-12T09:00'),
      stateOf({ ...values, of_off: true, of_result: 'x' }, ''),
    ]).toEqual(['open', 'closed', 'settled', 'off']);
  });
  it('show a message on every page only in its days', async () => {
    await togglePlugin('office', true);
    vi.useFakeTimers({ now: new Date('2027-01-12T10:00:00Z'), toFake: ['Date'] });
    await savePost({
      type: 'public_alert',
      status: 'publish',
      title: 'Brak <wody>',
      meta: { of_level: 'warning', of_from: '2027-01-12', of_to: '2027-01-13', of_top: true },
    });
    const footer = () => at('/', () => applyFilters('footer', '', {} as never));
    expect(await footer()).toMatch(/is-warning[\s\S]*Brak &lt;wody&gt;/);
    vi.setSystemTime(new Date('2027-01-14T10:00:00Z'));
    expect(await footer()).toBe('');
  });
  it('close a job after its day and tell search engines only about open ones', async () => {
    await togglePlugin('jobs', true);
    await togglePlugin('forms', true);
    vi.useFakeTimers({ now: new Date('2027-01-12T10:00:00Z'), toFake: ['Date'] });
    const job = await savePost({
      type: 'job',
      status: 'publish',
      title: 'Kucharz',
      content: '<p>Gotowanie</p>',
      meta: { jb_city: 'Kraków', jb_where: 'site', jb_from: '6000', jb_per: 'MONTH', jb_until: '2027-01-12', jb_form: 'kontakt' },
    });
    expect(await page(job)).toMatch(/6000 zł miesięcznie[\s\S]*Gotowanie[\s\S]*pressa-form/);
    expect((await schema(job))[0]).toMatchObject({
      '@type': 'JobPosting',
      validThrough: '2027-01-12T23:59',
      baseSalary: { value: { minValue: 6000, maxValue: 6000 } },
    });
    vi.setSystemTime(new Date('2027-01-13T10:00:00Z'));
    expect([(await page(job)).includes('Nabór się zakończył'), (await page(job)).includes('pressa-form'), await schema(job)]).toEqual([
      true,
      false,
      [],
    ]);
  });
  it('highlight a company for the days it has paid for, once for an order', async () => {
    await togglePlugin('directory', true);
    vi.useFakeTimers({ now: new Date('2027-01-12T10:00:00Z'), toFake: ['Date'] });
    const company = await savePost({ type: 'company', status: 'publish', title: 'Piekarnia' });
    const order = (id: number, status = 'paid') => ({ id, status, data: { highlight: { post: company.id, days: 30 } } }) as never;
    await extend(order(1, 'new'));
    expect((await meta(company.id)).dr_star).toBeUndefined();
    await extend(order(1));
    await extend(order(1, 'done'));
    expect((await meta(company.id)).dr_star).toBe('2027-02-10');
    await extend(order(2));
    expect((await meta(company.id)).dr_star).toBe('2027-03-12');
  });
  it('give a client photographs to choose from, and nobody else', async () => {
    await togglePlugin('proofs', true);
    const image = async (name: string, color: string) =>
      storeFile(
        name,
        await sharp({ create: { width: 40, height: 30, channels: 3, background: color } })
          .jpeg()
          .toBuffer(),
        boss.id,
      );
    const [one, two, other] = [await image('IMG_1.jpg', '#a00'), await image('IMG_2.jpg', '#0a0'), await image('IMG_3.jpg', '#00a')];
    const proof = await savePost({
      type: 'proof',
      status: 'publish',
      title: 'Ślub',
      content: '',
      meta: { pf_photos: [one.id, two.id], pf_limit: 1, pf_extra: '15', pf_take: true, pf_close: true },
    });
    expect([
      proof.password?.length,
      (await meta(proof.id)).seo_noindex,
      (await get('SELECT access FROM {media} WHERE id = ?', one.id))!.access,
      (await get('SELECT access FROM {media} WHERE id = ?', other.id))!.access || '',
    ]).toEqual([8, true, 'link', '']);
    const key = sign(`proof:${proof.id}:${proof.password}`);
    expect((await send('proofs/pick', { id: String(proof.id), key: 'zly', photo: String(one.id) })).status).toBe(403);
    await send('proofs/pick', {
      id: String(proof.id),
      key,
      photo: [String(one.id), String(other.id)],
      [`note-${one.id}`]: 'czarno-białe',
      do: 'save',
    });
    expect(await pickOf(proof.id)).toMatchObject({ pick: { chosen: [one.id], notes: { [one.id]: 'czarno-białe' } }, sent: null });
    await send('proofs/pick', { id: String(proof.id), key, photo: [String(one.id), String(two.id)], name: 'Ola', do: 'send' });
    expect(sent.at(-1)!.html).toMatch(/IMG_1[\s\S]*IMG_2/i);
    // After sending the choice stays as it is until the photographer opens it again.
    await send('proofs/pick', { id: String(proof.id), key, photo: [], do: 'save' });
    expect((await pickOf(proof.id)).pick.chosen).toHaveLength(2);
    const files = (query: string) => {
      const url = new URL(`https://example.com/pressa/proofs/files?${query}`);
      return pluginRoute('proofs/files')!({ request: new Request(url), url, user: null, address: '1.1.1.1', sure: false });
    };
    expect((await files(`id=${proof.id}&key=x`)).status).toBe(403);
    const zip = readZip(Buffer.from(await (await files(`id=${proof.id}&key=${key}`)).arrayBuffer()));
    expect([...zip.keys()]).toHaveLength(2);
    expect([...zip.values()][0]().subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    // A new password closes the old way in.
    await savePost({ password: 'inne-haslo' }, proof.id);
    expect((await files(`id=${proof.id}&key=${key}`)).status).toBe(403);
  });
  it('write a card for a phone that cannot carry anything else', async () => {
    await togglePlugin('people', true);
    const person = await savePost({
      type: 'person',
      status: 'publish',
      title: 'Anna Nowak',
      meta: { pe_role: 'Adwokat;\nEMAIL:zly@example.com', pe_phone: '600100200' },
    });
    const url = new URL(`https://example.com/pressa/people/card?id=${person.id}`);
    const text = await (
      await pluginRoute('people/card')!({ request: new Request(url), url, user: null, address: '1.1.1.1', sure: false })
    ).text();
    expect(text).toContain('TITLE:Adwokat\\;\\nEMAIL:zly@example.com\r\n');
    expect(text.split('\r\n').filter((line) => line.startsWith('EMAIL'))).toEqual([]);
  });
});

it('a page stands in place of the list of a type with the same address, and headings never skip a level', async () => {
  const { resolve } = await import('../src/core/query.ts');
  const { evenHeadings } = await import('../src/core/render.ts');
  await togglePlugin('estate', true);
  const kindOf = async (address: string) => {
    const url = new URL(`https://example.com${address}`);
    const found = await duringVisit({ request: new Request(url), url, user: null, address: '1.1.1.1' }, () => resolve(url, false));
    return `${found.kind}:${found.title}`;
  };
  await savePost({ type: 'property', status: 'publish', title: 'Dom' });
  expect(await kindOf('/oferty/')).toBe('archive:Nieruchomości');
  const list = await savePost({ type: 'page', status: 'publish', title: 'Oferty' });
  await savePost({ type: 'page', status: 'publish', title: 'Regulamin', parent_id: list.id });
  expect([
    list.slug,
    await kindOf('/oferty/'),
    await kindOf('/oferty/dom/'),
    await kindOf('/oferty/regulamin/'),
    (await kindOf('/oferty/nic/')).split(':')[0],
  ]).toEqual(['oferty', 'page:Oferty', 'single:Dom', 'page:Regulamin', '404']);
  expect(evenHeadings('<h3>a</h3><h3 class="x">b</h3><h4>c</h4><h2>d</h2><h3>e</h3><h5>f</h5>')).toBe(
    '<h3 aria-level="2">a</h3><h3 class="x" aria-level="2">b</h3><h4 aria-level="3">c</h4><h2>d</h2><h3>e</h3><h5 aria-level="4">f</h5>',
  );
});
