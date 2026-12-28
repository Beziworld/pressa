import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import stats from '../plugins/stats/plugin.ts';
import { renderBlocks } from '../src/core/blocks.ts';
import { all, get, insert, run } from '../src/core/db.ts';
import { addFilter, removeOwner } from '../src/core/hooks.ts';
import { setOption } from '../src/core/options.ts';
import { declareNeeds } from '../src/core/permissions.ts';
import { apiFor, stopPlugin } from '../src/core/plugins.ts';
import { permalink, savePost, type Post } from '../src/core/posts.ts';
import { resolve } from '../src/core/query.ts';
import { headHtml } from '../src/core/render.ts';
import { analyse } from '../src/core/seo/analysis.ts';
import { startSeo } from '../src/core/seo/index.ts';
import { orphans } from '../src/core/seo/links.ts';
import { hoursHtml, spansOf, type Branch } from '../src/core/seo/local.ts';
import { askLink, brokenOuter, checkAgain, checkOuter } from '../src/core/seo/outer-links.ts';
import { conflicts, fading, monthsBack, positions } from '../src/core/seo/phrases.ts';
import { joinings, linkPlan, spread } from '../src/core/seo/plan.ts';
import { judge, readFacts } from '../src/core/seo/structured.ts';
import { fold, hasJoin, isPassive, knows, sameWord } from '../src/core/seo/words.ts';
import { newsMap, sitemap } from '../src/core/sitemap.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
const entry = (data: object): Promise<Post> =>
  savePost({ type: 'post', status: 'publish', content: '', author_id: admin.id, ...data }, undefined, admin.id);
const page = async (path: string): Promise<string> => {
  const url = new URL(path, 'https://example.com');
  return headHtml({ url, query: await resolve(url) });
};
const graph = (html: string): any[] => readFacts(html).facts.map((fact) => fact.data);
beforeEach(async () => {
  await freshSite();
  startSeo();
  admin = await account('admin', 'administrator');
  await setOption('site_url', 'https://example.com');
  await setOption('site_title', 'Ogród');
});
afterEach(() => stopPlugin('stats'));

describe('places of a company', () => {
  const branch = (more: Partial<Branch> = {}): Branch => ({
    name: 'Kraków',
    kind: 'Store',
    street: 'Rynek 1',
    postcode: '31-042',
    city: 'Kraków',
    country: 'PL',
    phone: '+48 12 345',
    email: '',
    place: { lat: 50.06, lng: 19.94 },
    image: null,
    price: '$$',
    page: null,
    special: '',
    hours: { mon: '9-17', tue: '9:00-17:00', wed: '9.00 – 17.00', sat: '10:00-13:00, 14:00-16:00' },
    ...more,
  });
  it('understands hours as people write them', () => {
    expect([spansOf('9-17'), spansOf('8.30 - 12, 13:00–18:00'), spansOf('0:00-24:00'), spansOf('zamknięte'), spansOf('9-77')]).toEqual([
      [['09:00', '17:00']],
      [
        ['08:30', '12:00'],
        ['13:00', '18:00'],
      ],
      [['00:00', '23:59']],
      [],
      [],
    ]);
  });
  it('are described on their own page and all together on the front page', async () => {
    const own = await entry({ type: 'page', title: 'Sklep w Krakowie' });
    await setOption('seo', { branches: [branch({ page: own.id }), branch({ name: 'Łódź', city: 'Łódź', hours: {} })] });
    const store = graph(await page(await permalink(own))).filter((item) => item['@type'] === 'Store');
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({
      name: 'Kraków',
      url: 'https://example.com/sklep-w-krakowie/',
      address: { streetAddress: 'Rynek 1' },
      geo: { latitude: 50.06 },
    });
    expect(store[0].openingHoursSpecification).toEqual([
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday', 'Wednesday'], opens: '09:00', closes: '17:00' },
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Saturday'], opens: '10:00', closes: '13:00' },
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Saturday'], opens: '14:00', closes: '16:00' },
    ]);
    expect(
      graph(await page('/'))
        .filter((item) => item['@type'] === 'Store')
        .map((item) => item.name),
    ).toEqual(['Kraków', 'Łódź']);
    expect(judge(store[0]).problems.filter((one) => one.grade === 'bad')).toEqual([]);
  });
  it('are shown by blocks, with equal days in one line', async () => {
    await setOption('seo', { branches: [branch(), branch({ name: 'Łódź', city: 'Łódź' })] });
    const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const html = hoursHtml(branch({ special: `${tomorrow} |\n2020-01-01 | 9-10` }));
    expect(html).toContain('<dt>Poniedziałek - środa</dt><dd>9:00 - 17:00</dd>');
    expect(html).toContain('10:00 - 13:00, 14:00 - 16:00');
    expect(html.match(/hours-special/g)).toHaveLength(1);
    const post = await entry({ title: 'A' });
    const shown = await renderBlocks(
      '<div class="block-dynamic" data-block="branches" data-attrs="{&quot;which&quot;:&quot;Łódź&quot;}"></div>',
      post,
    );
    expect(shown).toContain('Łódź');
    expect(shown).not.toContain('Kraków');
  });
});

describe('structured data', () => {
  it('is judged in plain words', () => {
    const texts = (data: object): string[] =>
      judge(data as never)
        .problems.filter((one) => one.grade === 'bad')
        .map((one) => one.text);
    expect(texts({ '@type': 'Product', name: 'A' })).toEqual(['Produkt musi mieć cenę, ocenę albo recenzję.']);
    expect(texts({ '@type': 'Product', name: 'A', offers: { price: '19,99', priceCurrency: 'zł' } })).toEqual([
      'Cena musi być liczbą z kropką, na przykład 19.99.',
      'Podaj walutę trzema literami, na przykład PLN.',
    ]);
    expect(texts({ '@type': 'MusicEvent', name: 'A', startDate: '10.05.2026', location: { '@type': 'Place', name: 'x' } })).toEqual([
      'Miejsce wydarzenia nie ma adresu.',
      'początek: data musi mieć postać 2026-05-10.',
    ]);
    expect(
      texts({
        '@type': 'JobPosting',
        title: 'A',
        description: 'B',
        datePosted: '2026-01-01',
        hiringOrganization: { name: 'X' },
        validThrough: '2026-01-02',
      }),
    ).toEqual(['Podaj miejsce pracy albo zaznacz pracę zdalną.', 'Termin zgłoszeń minął. Usuń ogłoszenie albo zmień datę.']);
    expect(texts({ '@type': 'Recipe', name: 'A', image: '/a.jpg' })).toEqual(['zdjęcie: adres musi zaczynać się od https://.']);
  });
  it('is found also when a part of it is damaged', () => {
    const { facts, broken } = readFacts(
      '<script type="application/ld+json">{"@type":"Recipe",}</script><script type="application/ld+json">[{"@type":"WebSite","name":"x"},{"@type":"Recipe","name":"y"}]</script>',
    );
    expect([facts.map((fact) => fact.type), broken.length]).toEqual([['Recipe', 'WebSite'], 1]);
  });
  it('made by the application itself has no errors', async () => {
    const post = await entry({
      title: 'Wpis',
      content:
        '<p>https://youtu.be/dQw4w9WgXcQ</p><div class="block-faq"><details><summary>Ile?</summary><div class="block-details-body"><p>Dwa.</p></div></details></div>',
    });
    const { facts } = readFacts(await page(await permalink(post)));
    expect(facts.map((fact) => fact.type)).toEqual(expect.arrayContaining(['Article', 'VideoObject', 'BreadcrumbList', 'Organization']));
    expect(facts.flatMap((fact) => fact.problems.filter((one) => one.grade === 'bad'))).toEqual([]);
  });
});

describe('maps for search engines', () => {
  it('list films with a picture', async () => {
    await entry({
      title: 'Film & my',
      content:
        '<p>https://www.youtube.com/watch?v=dQw4w9WgXcQ</p><figure><video src="/uploads/a.mp4" controls></video></figure><figure><video poster="/uploads/p.jpg"><source src="/uploads/b.mp4"></video><figcaption>Podpis</figcaption></figure>',
    });
    const map = await sitemap();
    expect(map).toContain(
      '<video:thumbnail_loc>https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg</video:thumbnail_loc><video:title>Film &amp; my</video:title>',
    );
    expect(map).toContain('<video:title>Podpis</video:title>');
    expect(map).toContain('<video:content_loc>https://example.com/uploads/b.mp4</video:content_loc>');
    // A film without any picture would be refused.
    expect(map).not.toContain('a.mp4');
  });
  it('list news of two days, only when asked to', async () => {
    const post = await entry({ title: 'Nowe' });
    const old = await entry({ title: 'Stare' });
    await run('UPDATE {posts} SET published_at = ? WHERE id = ?', new Date(Date.now() - 3 * 864e5).toISOString(), old.id);
    expect(await newsMap()).toBeNull();
    await setOption('seo', { news: true });
    const map = (await newsMap())!;
    expect(map).toContain(`<news:publication_date>${post.published_at}</news:publication_date><news:title>Nowe</news:title>`);
    expect(map).not.toContain('Stare');
  });
});

describe('links to other sites', () => {
  it('are broken only after two bad days, and forgotten with the text', async () => {
    const post = await entry({
      title: 'A',
      content: '<p><a href="https://dead.example/x">x</a> <a href="https://good.example/">y</a> <a href="/b/">z</a></p>',
    });
    const asked: string[] = [];
    const ask = async (url: string) => {
      asked.push(url);
      return url.includes('dead') ? { state: 'bad' as const, status: 404, note: '' } : { state: 'ok' as const, status: 200, note: '' };
    };
    expect(await checkOuter(10, ask, 0)).toBe(2);
    expect([asked.sort(), await brokenOuter()]).toEqual([['https://dead.example/x', 'https://good.example/'], []]);
    expect(await checkOuter(10, ask, 0)).toBe(0);
    await run("UPDATE {outer_links} SET next_at = '2020-01-01'");
    await checkOuter(10, ask, 0);
    const [broken] = await brokenOuter();
    expect([broken.link.url, broken.posts.map((item) => item.id)]).toEqual(['https://dead.example/x', [post.id]]);
    expect(await checkAgain(broken.link.id, async () => ({ state: 'ok', status: 200, note: '' }))).toBe('ok');
    expect(await brokenOuter()).toEqual([]);
    await savePost({ content: '' }, post.id);
    await checkOuter(10, ask, 0);
    expect(await all('SELECT id FROM {outer_links}')).toEqual([]);
  });
  it('never lead the server to its own network', async () => {
    expect((await askLink('http://127.0.0.1/')).state).toBe('unknown');
    expect((await askLink('http://169.254.169.254/latest')).state).toBe('unknown');
  });
});

describe('phrases', () => {
  const asked = async (month: string, path: string, query: string, clicks: number, shown: number, place = 5): Promise<unknown> =>
    insert('st_search', { make_key: `${month}|${path}|${query}`, month, path, query, clicks, shown, place: place * 10 });
  const start = async (): Promise<void> => {
    await setOption('active_plugins', ['stats']);
    await setOption('stats_google', (await import('../src/core/options.ts')).encrypt('{"refresh":"r"}'));
    declareNeeds('stats', stats.needs);
    stats.register(apiFor('stats'));
  };
  it('compete when one question brings two pages', async () => {
    const [one, two, three] = [await entry({ title: 'Róże' }), await entry({ title: 'Róże zimą' }), await entry({ title: 'Tulipany' })];
    for (const post of [two, three]) await savePost({ meta: { seo_focus: 'sadzenie' } }, post.id);
    expect((await conflicts()).map((item) => [item.phrase, item.seen])).toEqual([['sadzenie', false]]);
    await start();
    const [, , month] = monthsBack(3);
    await asked(month, await permalink(one), 'pielęgnacja róż', 5, 100, 4);
    await asked(month, await permalink(two), 'pielęgnacja róż', 2, 80, 9);
    await asked(month, await permalink(three), 'pielęgnacja róż', 0, 3, 60);
    await asked(month, await permalink(one), 'ogród sklep', 5, 100);
    await asked(month, await permalink(two), 'ogród sklep', 5, 100);
    const found = await conflicts();
    expect(
      found.map((item) => [item.phrase, item.seen, item.pages.map((row) => [row.entry.title, row.clicks, Math.round(row.place)])]),
    ).toEqual([
      [
        'pielęgnacja róż',
        true,
        [
          ['Róże', 5, 4],
          ['Róże zimą', 2, 9],
        ],
      ],
      ['sadzenie', false, expect.anything()],
    ]);
    const list = await positions(await permalink(one), 'Pielęgnacja róż');
    expect([list![0].query, list![0].focus, list![0].months.at(-1)]).toEqual([
      'pielęgnacja róż',
      true,
      { month, clicks: 5, shown: 100, place: 4 },
    ]);
  });
  it('show texts that lose more than the whole site', async () => {
    await start();
    const [falls, holds, small] = [await entry({ title: 'Spada' }), await entry({ title: 'Trzyma' }), await entry({ title: 'Mała' })];
    expect((await fading()).source).toBeNull();
    for (const [months, values] of [
      [monthsBack(3, 4), [100, 100, 3]],
      [monthsBack(3, 1), [40, 95, 0]],
    ] as const)
      for (const month of months) {
        await asked(month, await permalink(falls), 'a', values[0], values[0] * 10, values[0] === 100 ? 3 : 8);
        await asked(month, await permalink(holds), 'b', values[1], 900);
        await asked(month, await permalink(small), 'c', values[2], 30);
      }
    const found = await fading();
    expect([
      found.source,
      found.yearly,
      found.list.map((item) => [item.entry.title, item.before, item.now, item.places?.map(Math.round)]),
    ]).toEqual(['search', false, [['Spada', 300, 120, [3, 8]]]]);
    for (const month of monthsBack(3, 13)) await asked(month, await permalink(falls), 'a', 41, 400);
    expect([(await fading()).yearly, (await fading()).list]).toEqual([true, []]);
  });
  it('fall back to views of pages', async () => {
    const post = await entry({ title: 'A' });
    const path = await permalink(post);
    const recent = monthsBack(3, 1);
    addFilter(
      'seo.visits',
      async (_, { to }) =>
        to === recent.at(-1)
          ? [
              { path, views: 10 },
              { path: '/', views: 500 },
            ]
          : to === monthsBack(3, 4).at(-1)
            ? [
                { path, views: 90 },
                { path: '/', views: 500 },
              ]
            : [],
      10,
      'probe',
    );
    const found = await fading();
    expect([found.source, found.list.map((item) => item.entry.id)]).toEqual(['visits', [post.id]]);
    removeOwner('probe');
  });
});

describe('plan of links', () => {
  it('draws the same picture every time and joins what belongs together', async () => {
    const lonely = await entry({ title: 'Przycinanie róż zimą' });
    const hub = await entry({
      title: 'Ogród',
      content: '<p>Zimą ważne jest przycinanie róż. Róż nie wolno przycinać w mróz, a przycinanie zimą wymaga ostrych narzędzi.</p>',
    });
    const leaf = await entry({ title: 'Trawnik', content: `<p><a href="${await permalink(hub)}">ogród</a></p>` });
    const plan = await linkPlan();
    expect([plan.dots.length, plan.lines, plan.dots.find((dot) => dot.id === hub.id)!.in]).toEqual([3, [{ from: leaf.id, to: hub.id }], 1]);
    expect(spread(5, [[0, 1]])).toEqual(spread(5, [[0, 1]]));
    for (const [x, y] of spread(
      150,
      Array.from({ length: 149 }, (_, index): [number, number] => [index, index + 1]),
    ))
      expect(x > 0 && x < 1000 && y > 0 && y < 640).toBe(true);
    const ideas = await joinings(await orphans());
    expect(ideas.find((item) => item.to.id === lonely.id)?.from.map((item) => item.id)).toEqual([hub.id]);
  });
});

describe('languages of the analysis', () => {
  it('knows forms, joining words and the passive in all of them', () => {
    const forms: Record<string, [string, string][]> = {
      uk: [
        ['квітка', 'квітки'],
        ['сад', 'саду'],
        ['зимовий', 'зимового'],
      ],
      cs: [
        ['zahrada', 'zahrady'],
        ['zimní', 'zimního'],
        ['pěstování', 'pěstováním'],
      ],
      fr: [
        ['jardin', 'jardins'],
        ['jardinier', 'jardiniers'],
        ['national', 'nationaux'],
      ],
      es: [
        ['jardín', 'jardines'],
        ['cuidado', 'cuidados'],
        ['hablar', 'hablando'],
      ],
      it: [
        ['giardino', 'giardini'],
        ['potatura', 'potature'],
        ['parlare', 'parlando'],
      ],
    };
    for (const [code, pairs] of Object.entries(forms)) {
      expect(knows(code)).toBe(true);
      for (const [a, b] of pairs) expect(sameWord(fold(a), fold(b), code), `${a} ${b}`).toBe(true);
    }
    const other: [string, string, string][] = [
      ['uk', 'сад', 'сало'],
      ['cs', 'zahrada', 'zahalit'],
      ['fr', 'jardin', 'jarre'],
      ['es', 'casa', 'caballo'],
      ['it', 'casa', 'cavallo'],
    ];
    for (const [code, a, b] of other) expect(sameWord(fold(a), fold(b), code), `${a} ${b}`).toBe(false);
    const passive: [string, string, string][] = [
      ['uk', 'Будинок був збудований у травні.', 'Вони збудували будинок у травні.'],
      ['cs', 'Dům byl postaven v květnu.', 'Postavili dům v květnu.'],
      ['fr', 'La maison a été construite en mai.', 'Ils ont construit la maison en mai.'],
      ['es', 'La casa fue construida en mayo.', 'Construyeron la casa en mayo.'],
      ['it', 'La casa è stata costruita a maggio.', 'Hanno costruito la casa a maggio.'],
    ];
    for (const [code, yes, no] of passive) expect([isPassive(yes, code), isPassive(no, code)], code).toEqual([true, false]);
    const joins: [string, string, string][] = [
      ['uk', 'Однак це добре.', 'Сад великий.'],
      ['cs', 'Proto to děláme.', 'Zahrada je velká.'],
      ['fr', 'C’est pourquoi nous venons.', 'Le jardin est grand.'],
      ['es', 'Sin embargo, funciona.', 'El jardín es grande.'],
      ['it', 'Tuttavia funziona.', 'Il giardino è grande.'],
    ];
    for (const [code, yes, no] of joins) expect([hasJoin(yes, code), hasJoin(no, code)], code).toEqual([true, false]);
  });
  it('gives the same set of notes as for Polish', () => {
    const html = `<p>${'Le jardin est beau. Cependant, il demande du travail chaque jour de la semaine. '.repeat(12)}</p>`;
    const result = analyse({ title: 'Jardin en hiver', description: '', slug: 'jardin', html, language: 'fr', phrase: 'jardins' });
    expect(result.seo.find((check) => check.id.startsWith('title-'))!.id).toBe('title-start');
    expect(result.reading.map((check) => check.id)).toEqual(expect.arrayContaining(['joins-good', 'passive-good']));
  });
});

it('counts people brought by assistants', async () => {
  const day = new Date().toISOString().slice(0, 10);
  const { putSums } = await import('../plugins/stats/store.ts');
  const { assistants } = await import('../plugins/stats/report.ts');
  const before = new Date(Date.now() - 35 * 864e5).toISOString().slice(0, 10);
  await putSums(before, [
    { part: 'source', sum: { name: 'ChatGPT', views: 4, people: 3, value: 0 } },
    { part: 'source', sum: { name: 'Google', views: 40, people: 30, value: 0 } },
  ]);
  expect(await assistants(before.slice(0, 7), day.slice(0, 7))).toEqual([
    { month: before.slice(0, 7), name: 'ChatGPT', people: 3, pages: [] },
  ]);
  expect(await get("SELECT COUNT(*) AS n FROM {st_sums} WHERE part = 'source'")).toMatchObject({ n: 2 });
  vi.restoreAllMocks();
});
