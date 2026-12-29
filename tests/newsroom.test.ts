import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  barNow,
  BAR,
  draftsOf,
  fill,
  frontAt,
  frontHtml,
  frontsOf,
  OPTION,
  partsOf,
  type Front,
  type Section,
} from '../plugins/newsroom/front.ts';
import { addNote, changeNote, changesSince, dropNote, liveHtml, notesOf } from '../plugins/newsroom/live.ts';
import { billsFor, feeOf, RATES, signsOf } from '../plugins/newsroom/pay.ts';
import { issuePdf, piecesOf } from '../plugins/newsroom/print.ts';
import { keepCoAuthors } from '../src/core/authors.ts';
import { setOption } from '../src/core/options.ts';
import { pdfText } from '../src/core/pdf.ts';
import { pluginRoute, screens, stopPlugin, syncPlugins, togglePlugin } from '../src/core/plugins.ts';
import { permalink, savePost, saveTerm, type Post } from '../src/core/posts.ts';
import { resolve } from '../src/core/query.ts';
import { contentHtml, headHtml, titleHtml } from '../src/core/render.ts';
import type { User } from '../src/core/users.ts';
import { duringVisit } from '../src/core/visit.ts';
import { account, freshSite } from './setup.ts';

let ola: User;
let jan: User;
beforeEach(async () => {
  await freshSite();
  stopPlugin('newsroom');
  await setOption('active_plugins', []);
  await setOption('site_url', 'https://example.com');
  await setOption('timezone', 'Europe/Warsaw');
  await togglePlugin('newsroom', true);
  ola = await account('ola', 'administrator');
  jan = await account('jan', 'author');
});
afterEach(async () => {
  await setOption('active_plugins', []);
  syncPlugins();
});
let hours = 0;
const text = async (title: string, more: Record<string, unknown> = {}): Promise<Post> =>
  savePost({
    type: 'post',
    status: 'publish',
    title,
    content: '<p>x</p>',
    author_id: ola.id,
    published_at: new Date(Date.now() - ++hours * 36e5).toISOString(),
    ...more,
  });
const section = (more: Partial<Section> = {}): Section => ({
  name: '',
  look: 'grid',
  count: 3,
  pins: [],
  type: '',
  term: 0,
  order: 'new',
  hours: 0,
  ...more,
});
const page = async (post: Post): Promise<string> => {
  const url = new URL(await permalink(post), 'https://example.com');
  return duringVisit({ request: new Request(url), url, user: null, address: '' }, () => contentHtml(post));
};
const titles = (lists: Post[][]): string[][] => lists.map((list) => list.map((post) => post.title));

describe('front page', () => {
  it('puts chosen texts in their places, fills the rest by rule, and repeats nothing', async () => {
    const sport = await saveTerm({ taxonomy: 'category', name: 'Sport' });
    const [a, b, c] = [await text('A'), await text('B', { terms: { category: [sport] } }), await text('C')];
    await text('D', { terms: { category: [sport] } });
    expect(
      titles(
        await fill(
          [section({ look: 'lead', count: 1, pins: [c.id] }), section({ count: 2, pins: [0, a.id] }), section({ term: sport })],
          new Date().toISOString(),
        ),
      ),
    ).toEqual([['C'], ['B', 'A'], ['D']]);
    // A chosen text that is gone leaves its place to the rule.
    await savePost({ status: 'draft' }, c.id);
    expect(titles(await fill([section({ count: 2, pins: [c.id, b.id] })], new Date().toISOString()))).toEqual([['A', 'B']]);
    expect(titles(await fill([section({ hours: 2, count: 9 })], new Date().toISOString()))).toEqual([['A']]);
  });
  it('shows tomorrow to the office and only today to everybody', async () => {
    await text('Dziś');
    const tomorrow = new Date(Date.now() + 864e5).toISOString();
    await savePost({
      type: 'post',
      status: 'publish',
      title: 'Jutro',
      author_id: ola.id,
      published_at: new Date(Date.now() + 36e5).toISOString(),
    });
    const front = (id: string, from: string, name: string): Front => ({ id, from, by: '', sections: [section({ name })] });
    await setOption(OPTION, [
      front('b', new Date(Date.now() + 2 * 36e5).toISOString(), 'Nowy'),
      front('a', '2020-01-01T00:00:00.000Z', 'Stary'),
    ]);
    expect([frontAt(new Date().toISOString())?.id, frontAt(tomorrow)?.id, frontAt('2019')]).toEqual(['a', 'b', null]);
    expect(await frontHtml(frontAt(new Date().toISOString()), new Date().toISOString())).not.toContain('Jutro');
    const next = await frontHtml(frontAt(tomorrow), tomorrow);
    expect([next.includes('Jutro'), next.includes('Nowy')]).toEqual([true, true]);
  });
  it('carries an urgent message until its hour', async () => {
    await setOption(BAR, { text: 'Uwaga', url: '', until: new Date(Date.now() + 1000).toISOString(), loud: true });
    expect(barNow()?.text).toBe('Uwaga');
    await setOption(BAR, { text: 'Uwaga', url: '', until: '2020-01-01T00:00:00.000Z', loud: true });
    expect(barNow()).toBeNull();
  });
});

it('reports live: what is new, corrected and removed reaches pages that are open', async () => {
  const post = await text('Wybory', { meta: { nr_live: true } });
  const [one, two] = [
    await addNote(post.id, { title: 'Start', html: '<p>Ruszyło<script>x()</script></p>', strong: true, author: 'Ola' }),
    await addNote(post.id, { title: '', html: '<p>Drugi</p>', strong: false, author: 'Ola' }),
  ];
  await expect(addNote(post.id, { title: '', html: '<p> </p>', strong: false, author: '' })).rejects.toThrow('Napisz');
  const html = await liveHtml(post, true);
  expect([html.includes('<script>x'), html.includes('LiveBlogPosting'), html.indexOf('Drugi') < html.indexOf('Ruszyło')]).toEqual([
    false,
    true,
    true,
  ]);
  const { last } = await changesSince(post, '2020-01-01T00:00:00.000Z');
  await new Promise((done) => {
    setTimeout(done, 5);
  });
  await changeNote(post.id, one, { title: 'Start!', html: '<p>Ruszyło</p>', strong: true });
  await dropNote(post.id, two);
  const changes = await changesSince(post, last);
  expect([changes.notes.map((note) => note.id), changes.gone, (await notesOf(post.id)).length]).toEqual([[one], [two], 1]);
  expect((await changesSince(post, changes.last)).notes).toEqual([]);
  const ask = async (id: number): Promise<number> => {
    const url = new URL(`https://example.com/pressa/newsroom/live?post=${id}&since=x`);
    return (await pluginRoute('newsroom/live')!({ request: new Request(url), url, user: null, address: '', sure: false })).status;
  };
  expect([await ask(post.id), await ask((await text('Zwykły')).id)]).toEqual([200, 404]);
});

describe('texts', () => {
  it('stay in the drawer until the embargo is over', async () => {
    const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    const post = await savePost({
      type: 'post',
      title: 'Raport',
      content: '<p>Tajne</p>',
      status: 'publish',
      author_id: ola.id,
      meta: { nr_embargo_day: day, nr_embargo_time: '12:00' },
    });
    expect([post.status, post.published_at!.slice(0, 10)]).toEqual(['future', day]);
    expect(await contentHtml(post)).toContain('Embargo do:');
    // A later date of publication stays, and an earlier one is moved.
    expect((await savePost({ status: 'publish', published_at: '2099-01-01T00:00:00.000Z' }, post.id)).published_at).toBe(
      '2099-01-01T00:00:00.000Z',
    );
    expect((await savePost({ status: 'publish', published_at: new Date().toISOString() }, post.id)).status).toBe('future');
    const known = await text('Znany');
    expect((await savePost({ meta: { nr_embargo_day: day } }, known.id)).status).toBe('publish');
  });
  it('have a line over the title, corrections and a warning of age', async () => {
    const post = await text('Tekst', {
      published_at: '2015-05-05T10:00:00.000Z',
      meta: { nr_kicker: 'Reportaż <x>', nr_corrections: [{ day: '2026-01-02', text: 'Było 5, jest 6.' }] },
    });
    expect(await titleHtml(post)).toBe('<span class="nr-kicker">Reportaż &lt;x&gt;</span> Tekst');
    const html = await page(post);
    expect(html).toMatch(/ma ponad 1\d lat.*Zobacz sprostowania.*Było 5, jest 6\./s);
    const url = new URL(await permalink(post), 'https://example.com');
    expect(await headHtml({ url, query: await resolve(url) })).toContain('"CorrectionComment","text":"Było 5, jest 6."');
  });
  it('make a series in the order of dates or of numbers', async () => {
    const term = await saveTerm({ taxonomy: 'seria', name: 'Szlaki' });
    const [late, middle, early] = [
      await text('Trzecia', { terms: { seria: [term] } }),
      await text('Druga', { terms: { seria: [term] } }),
      await text('Pierwsza', { terms: { seria: [term] } }),
    ];
    expect((await partsOf(term)).map((post) => post.title)).toEqual(['Pierwsza', 'Druga', 'Trzecia']);
    expect(await page(middle)).toMatch(/część 2 z 3.*Pierwsza.*Trzecia/s);
    for (const [post, part] of [
      [late, 1],
      [middle, 2],
      [early, 3],
    ] as const)
      await savePost({ meta: { nr_part: part } }, post.id);
    expect((await partsOf(term)).map((post) => post.title)).toEqual(['Trzecia', 'Druga', 'Pierwsza']);
  });
});

it('pays by the page, by the text and as agreed, and divides what two have written', async () => {
  const month = '2026-03';
  const make = (title: string, more: Record<string, unknown> = {}): Promise<Post> =>
    text(title, { published_at: `${month}-10T10:00:00.000Z`, content: `<p>${'a'.repeat(1800 - title.length - 1)}</p>`, ...more });
  const one = await make('A');
  await make('B', { author_id: jan.id });
  const both = await make('C');
  await keepCoAuthors(both.id, [jan.id]);
  await make('D', { meta: { nr_fee: '100,01' } });
  expect(signsOf(one)).toBe(1800);
  expect([
    feeOf({ kind: 'page', amount: 5000 }, 900),
    feeOf({ kind: 'thousand', amount: 1000 }, 1500),
    feeOf({ kind: 'text', amount: 700 }, 9),
  ]).toEqual([2500, 1500, 700]);
  await setOption(RATES, { usual: { kind: 'page', amount: 5000 }, people: { [jan.id]: { kind: 'text', amount: 20000 } } });
  const bills = await billsFor(month);
  expect(bills.map((bill) => [bill.name, bill.lines.length, bill.fee])).toEqual(
    [
      [jan.name, 2, 20000 + 10000],
      [ola.name, 3, 5000 + 2500 + 10001],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );
  expect(await billsFor('2026-04')).toEqual([]);
});

it('sets an issue for print with every word of the texts', async () => {
  expect(piecesOf('<h2>A &amp; B</h2><p>x<br>y</p><ul><li>1</li></ul><blockquote><p>c</p></blockquote><script>z</script>')).toEqual([
    { kind: 'h', text: 'A & B' },
    { kind: 'p', text: 'x y' },
    { kind: 'li', text: '1' },
    { kind: 'quote', text: 'c' },
  ]);
  const words = Array.from({ length: 2600 }, (_, index) => `słowo${index}`);
  const long = await text('Długi', {
    content: `<h2>Wstęp</h2><p>${words.slice(0, 1300).join(' ')}</p><p>${words.slice(1300).join(' ')}</p>`,
    excerpt: 'Zajawka',
  });
  const read = (await pdfText(await issuePdf([long, await text('Drugi')], { title: 'Numer 1', about: '', columns: 3 }))).replace(
    /\s+/g,
    ' ',
  );
  for (const part of ['Numer 1', 'Długi', 'Drugi', 'Zajawka', 'Wstęp']) expect(read).toContain(part);
  const found = new Set(read.match(/słowo\d+/g));
  expect(words.filter((word) => !found.has(word))).toEqual([]);
});

it('gives aggregators whole texts of one section', async () => {
  const term = await saveTerm({ taxonomy: 'category', name: 'Sport' });
  await text('Mecz & gol', { terms: { category: [term] }, content: '<p><a href="/inne/">Cały</a> tekst]]></p>' });
  await text('Ukryty', { terms: { category: [term] }, meta: { seo_noindex: true } });
  await text('Polityka');
  const ask = async (query: string): Promise<Response> => {
    const url = new URL(`https://example.com/pressa/newsroom/feed${query}`);
    return pluginRoute('newsroom/feed')!({ request: new Request(url), url, user: null, address: '', sure: false });
  };
  const feed = await (await ask('?category=sport')).text();
  expect([
    feed.includes('Mecz &amp; gol'),
    feed.includes('Polityka'),
    feed.includes('Ukryty'),
    feed.includes('href="https://example.com/inne/"'),
    (await ask('?category=nic')).status,
  ]).toEqual([true, false, false, true, 404]);
});

const screen = (slug: string) => screens().find((item) => item.plugin === 'newsroom' && item.slug === slug)!;
const context = (query = '', user = ola) => {
  const url = new URL(`https://example.com/admin/x/newsroom/screen${query}`);
  return { url, user, params: url.searchParams };
};
const press = async (slug: string, action: string, fields: Record<string, string>): Promise<unknown> => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return screen(slug).actions![action](form, context());
};
const visitFront = (query: string, user: User | null): Promise<string> => {
  const url = new URL(`https://example.com/${query}`);
  return duringVisit({ request: new Request(url), url, user, address: '' }, () =>
    contentHtml({
      id: 0,
      type: 'page',
      content: '<div class="block-dynamic" data-block="newsroom-front" data-attrs="{}"></div>',
    } as unknown as Post),
  );
};

describe('an unfinished arrangement', () => {
  const rows = (names: string[]): Record<string, string> =>
    Object.fromEntries([
      ['count', String(names.length)],
      ...names.flatMap((name, index) => [
        [`s_${index}_name`, name],
        [`s_${index}_count`, '1'],
      ]),
    ]);
  it('stays in a draft until somebody publishes it', async () => {
    await text('Pierwszy');
    await text('Drugi');
    const id = 'aaaaaaaaaa';
    await press('front', 'save', { id, ...rows(['Stara']) });
    expect(frontsOf()).toHaveLength(1);
    await press('front', 'add', { id, ...rows(['Stara']) });
    await press('front', 'up-1', { id, ...rows(['Stara', 'Nowa']) });
    expect(frontsOf()[0].sections.map((item) => item.name)).toEqual(['Stara']);
    expect(draftsOf()[0].sections.map((item) => item.name)).toEqual(['Nowa', 'Stara']);
    expect(await screen('front').render(context())).toContain('nr_draft');

    expect(await visitFront(`?nr_draft=${id}`, ola)).toContain('Nowa');
    expect(await visitFront(`?nr_draft=${id}`, jan)).not.toContain('Nowa');
    expect(await visitFront(`?nr_draft=${id}`, null)).not.toContain('Nowa');

    await press('front', 'save', { id, ...rows(['Nowa', 'Stara']) });
    expect(frontsOf()[0].sections.map((item) => item.name)).toEqual(['Nowa', 'Stara']);
    expect(draftsOf()).toEqual([]);
  });

  it('of tomorrow is a separate one, and may be thrown away', async () => {
    const id = 'bbbbbbbbbb';
    await press('front', 'draft', { id, from: '2031-05-01T08:00', ...rows(['Jutro']) });
    expect(frontsOf()).toEqual([]);
    expect(await screen('front').render(context())).toContain('value="2031-05-01T08:00"');
    await press('front', 'discard', { id });
    expect(draftsOf()).toEqual([]);
    await expect(press('front', 'drop-0', { id, ...rows(['Jedna']) })).rejects.toThrow('co najmniej jedną część');
  });

  it('finds a text of any age for a place', async () => {
    const old = await text('Z archiwum', { published_at: '2009-01-02T10:00:00.000Z' });
    await press('front', 'draft', { id: 'cccccccccc', ...rows(['A']), s_0_pin_0: String(old.id) });
    const html = await screen('front').render(context());
    expect(html).toContain('data-pick="posts"');
    expect(html).toContain('Z archiwum');
    expect(draftsOf()[0].sections[0].pins).toEqual([old.id]);
  });
});

describe('a month of pay', () => {
  const rate = { usual: { kind: 'text' as const, amount: 10000 }, people: {} };
  it('begins and ends at midnight of the clocks of the site', async () => {
    await setOption(RATES, rate);
    await text('Pierwszy marca', { published_at: '2026-02-28T23:30:00.000Z' });
    await text('Pierwszy kwietnia', { published_at: '2026-03-31T22:30:00.000Z' });
    const march = (await billsFor('2026-03')).flatMap((bill) => bill.lines.map((line) => line.post.title));
    expect(march).toEqual(['Pierwszy marca']);
    const url = new URL('https://example.com/pressa/newsroom/pay?month=2026-03');
    const csv = await (await pluginRoute('newsroom/pay')!({ request: new Request(url), url, user: ola, address: '', sure: true })).text();
    expect(csv).toContain('2026-03-01');
  });

  it('offers a rate to everybody who writes', async () => {
    expect(await screen('pay').render(context())).toContain(`name="u${jan.id}_amount"`);
  });

  it('stays as it was after it has been closed', async () => {
    await setOption(RATES, rate);
    const post = await text('Tekst', { published_at: '2026-03-10T10:00:00.000Z' });
    await press('pay', 'close', { month: '2026-03' });
    await expect(press('pay', 'close', { month: '2026-03' })).rejects.toThrow('już zamknięty');
    await savePost({ meta: { nr_fee: '500' } }, post.id);
    await text('Dopisany', { published_at: '2026-03-11T10:00:00.000Z' });
    const url = new URL('https://example.com/pressa/newsroom/pay?month=2026-03');
    const csv = async (): Promise<string> =>
      (await pluginRoute('newsroom/pay')!({ request: new Request(url), url, user: ola, address: '', sure: true })).text();
    expect(await csv()).toContain('100,00');
    expect(await csv()).not.toContain('Dopisany');
    const html = await screen('pay').render(context('?month=2026-03'));
    expect(html).toContain('Miesiąc zamknięty');
    expect(html).toMatch(/600,00/);
    await press('pay', 'open', { month: '2026-03' });
    expect(await csv()).toContain('Dopisany');
    await expect(press('pay', 'close', { month: '2099-01' })).rejects.toThrow('jeszcze trwa');
    await expect(press('pay', 'close', { month: '2025-01' })).rejects.toThrow('nie ma czego');
    await expect(press('pay', 'close', { month: 'x' })).rejects.toThrow('Wybierz miesiąc');
  });
});

it('gives the feed of a category even when a tag has the same address', async () => {
  const tag = await saveTerm({ taxonomy: 'tag', name: 'Sport', slug: 'sport' });
  const category = await saveTerm({ taxonomy: 'category', name: 'Sport', slug: 'sport' });
  await text('Oznaczony', { terms: { tag: [tag] } });
  await text('Z działu', { terms: { category: [category] } });
  const url = new URL('https://example.com/pressa/newsroom/feed?category=sport');
  const feed = await (await pluginRoute('newsroom/feed')!({ request: new Request(url), url, user: null, address: '', sure: false })).text();
  expect(feed).toContain('Z działu');
  expect(feed).not.toContain('Oznaczony');
});
