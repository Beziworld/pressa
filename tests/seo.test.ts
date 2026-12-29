import { beforeEach, describe, expect, it, vi } from 'vitest';
import { suggestMeta } from '../src/core/ai.ts';
import { renderBlocks } from '../src/core/blocks.ts';
import { compareConfig, exportConfig, importConfig } from '../src/core/config.ts';
import { get, insert, run } from '../src/core/db.ts';
import { holdActions } from '../src/core/hooks.ts';
import { encrypt, setOption } from '../src/core/options.ts';
import { guardNetwork } from '../src/core/permissions.ts';
import { dataOf, formFiles, parseForm } from '../src/core/util.ts';
import { field, permalink, publishDue, savePost, saveTerm, trashPost, type Post } from '../src/core/posts.ts';
import { resolve } from '../src/core/query.ts';
import { cleanPath, findRedirect, listMissing, listRedirects, noteMissing, replaceRedirects, saveRedirect } from '../src/core/redirects.ts';
import { headHtml } from '../src/core/render.ts';
import { startSeo } from '../src/core/seo/index.ts';
import { analyse, gradeOf, titleWidth, type Subject } from '../src/core/seo/analysis.ts';
import { blockSchemas, fillTemplate } from '../src/core/seo/head.ts';
import { brokenLinks, incoming, indexLinks, orphans, phraseUsers, suggestLinks } from '../src/core/seo/links.ts';
import { fold, hasJoin, isPassive, sameWord, syllables } from '../src/core/seo/words.ts';
import type { User } from '../src/core/users.ts';
import { account, freshSite } from './setup.ts';

let admin: User;
const entry = (data: object, id?: number): Promise<Post> =>
  savePost({ type: 'post', ...(id ? {} : { status: 'publish', content: '', author_id: admin.id }), ...data }, id, admin.id);
beforeEach(async () => {
  await freshSite();
  startSeo();
  admin = await account('admin', 'administrator');
  await setOption('site_url', 'https://example.com');
  await setOption('site_title', 'Ogród');
});
const page = async (path: string) => {
  const url = new URL(path, 'https://example.com');
  return headHtml({ url, query: await resolve(url) });
};
const graph = (html: string): any[] => JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1])['@graph'];

describe('words', () => {
  it('recognizes forms of Polish, English and German words', () => {
    for (const [a, b] of [
      ['książka', 'książek'],
      ['książka', 'książce'],
      ['ogród', 'ogrodu'],
      ['pielęgnacja', 'pielęgnacji'],
      ['zimowy', 'zimowego'],
      ['kobieta', 'kobiet'],
      ['pisać', 'pisali'],
    ])
      expect(sameWord(fold(a), fold(b), 'pl'), `${a} ${b}`).toBe(true);
    for (const [a, b] of [
      ['kot', 'koc'],
      ['praca', 'pranie'],
      ['ogród', 'ogon'],
      ['dom', 'domino'],
    ])
      expect(sameWord(fold(a), fold(b), 'pl'), `${a} ${b}`).toBe(false);
    for (const [a, b] of [
      ['garden', 'gardens'],
      ['running', 'runs'],
      ['story', 'stories'],
    ])
      expect(sameWord(a, b, 'en'), `${a} ${b}`).toBe(true);
    expect(sameWord('garden', 'garage', 'en')).toBe(false);
    expect(sameWord('garten', 'gartens', 'de')).toBe(true);
  });
  it('knows the passive, joining words and syllables', () => {
    expect(isPassive('Dom został zbudowany w maju.', 'pl')).toBe(true);
    expect(isPassive('Zbudowali dom w maju.', 'pl')).toBe(false);
    expect(isPassive('The house was built in May.', 'en')).toBe(true);
    expect(isPassive('Das Haus wurde im Mai gebaut.', 'de')).toBe(true);
    expect(hasJoin('Dlatego warto zacząć wcześnie.', 'pl')).toBe(true);
    expect(hasJoin('Alergia wraca wiosną.', 'pl')).toBe(false);
    expect([syllables('niebo', 'pl'), syllables('home', 'en'), syllables('banana', 'en')]).toEqual([2, 1, 3]);
  });
});

describe('analysis', () => {
  const subject = (change: Partial<Subject> = {}): Subject => ({
    title: '',
    description: '',
    slug: '',
    html: '',
    language: 'pl',
    phrase: '',
    ...change,
  });
  const ids = (checks: { id: string }[]) => checks.map((check) => check.id);
  it('praises a text written for its phrase', () => {
    const text = (index: number) =>
      `<h2>${index % 2 ? 'Jak dbać o ogród zimą' : 'Narzędzia'}</h2>${'<p>Rośliny potrzebują osłony. Dlatego okryj je przed mrozem. Potem sprawdź korzenie. Ogród w zimie odpoczywa, ale wymaga uwagi. Najpierw usuń liście, a następnie podlej krzewy. Jeśli spadnie śnieg, strząśnij go z gałęzi.</p>'.repeat(3)}`;
    const result = analyse(
      subject({
        phrase: 'ogród zimą',
        title: 'Ogród zimą: siedem prac, które warto zrobić',
        description:
          'Sprawdź, jak przygotować ogród na zimę: osłony, podlewanie, narzędzia i kalendarz prac, dzięki którym rośliny przetrwają mróz bez strat.',
        slug: 'ogrod-zima',
        html: `<p>Ogród zimą wymaga mało pracy.</p>${[1, 2, 3, 4].map(text).join('')}<p><a href="/narzedzia/">Narzędzia</a> <a href="https://other.example/">źródło</a></p><img src="/a.jpg" alt="Ogród zimą pod śniegiem" />`,
      }),
    );
    expect(ids(result.seo)).toEqual(
      expect.arrayContaining([
        'title-start',
        'description-yes',
        'intro-yes',
        'slug-yes',
        'heads-good',
        'alt-yes',
        'inner-yes',
        'outer-yes',
        'length-good',
        'title-fits',
        'description-fits',
      ]),
    );
    expect(gradeOf(result.seoScore)).toBe('good');
    expect(gradeOf(result.readingScore)).toBe('good');
  });
  it('points out what is missing', () => {
    const long = `<p>${'To jest zdanie, które ciągnie się bez końca i dokłada kolejne słowa, choć nikt już nie pamięta, o czym było na początku tego wywodu. '.repeat(12)}</p>`;
    const result = analyse(
      subject({ phrase: 'rower górski', title: 'x', html: `<h1>Tytuł</h1>${long}<p><a href="/a/">rower górski</a></p>`, usedIn: 2 }),
    );
    expect(ids(result.seo)).toEqual(
      expect.arrayContaining(['title-none', 'description-empty', 'intro-no', 'phrase-used', 'link-competes', 'h1-in-text', 'images-no']),
    );
    expect(ids(result.reading)).toEqual(expect.arrayContaining(['sentences-long', 'paragraphs-long', 'starts-same']));
    expect(gradeOf(result.seoScore)).not.toBe('good');
    expect(ids(analyse(subject()).seo)).toContain('phrase-none');
    expect(analyse(subject()).seoScore).toBe(0);
  });
  it('takes synonyms, quotes and further phrases', () => {
    const html = '<p>Jednoślad stoi w garażu.</p>';
    expect(ids(analyse(subject({ phrase: 'rower', html })).seo)).toContain('density-none');
    expect(ids(analyse(subject({ phrase: 'rower', synonyms: ['jednoślad'], html })).seo)).not.toContain('density-none');
    expect(ids(analyse(subject({ phrase: '"jednoślady"', html })).seo)).toContain('density-none');
    expect(analyse(subject({ phrase: 'rower', related: ['garaż'], html })).related).toMatchObject([{ phrase: 'garaż' }]);
    expect(titleWidth('iii')).toBeLessThan(titleWidth('MMM'));
  });
});

describe('head', () => {
  it('fills templates and leaves no loose separators', () => {
    const values = { title: 'A', site: 'S', sep: '|', page: '' };
    expect(fillTemplate('%title% %page% %sep% %site%', values)).toBe('A | S');
    expect(fillTemplate('%category% %sep% %title% %sep% %author%', values)).toBe('A');
    expect(fillTemplate('%unknown% %title% %sep% %sep% %site%', values)).toBe('A | S');
  });
  it('describes an entry, its place and its blocks', async () => {
    const outer = await saveTerm({ taxonomy: 'category', name: 'Porady' });
    const inner = await saveTerm({ taxonomy: 'category', name: 'Zima', parent_id: outer });
    const post = await entry({
      title: 'Mróz',
      excerpt: 'Zajawka',
      terms: { category: [outer, inner] },
      meta: { seo_primary: inner, seo_title: '%title% %sep% %category%', seo_social_title: 'Społeczny' },
      content:
        '<div class="block-faq"><details class="block-details"><summary>Kiedy?</summary><div class="block-details-body"><p>W &lt;grudniu&gt;.</p></div></details></div><section class="block-howto"><h2>Osłoń</h2><ol><li><p><strong>Krok.</strong> Opis</p></li></ol></section>',
    });
    const html = await page(await permalink(post));
    expect(html).toContain('<title>Mróz - Zima</title>');
    expect(html).toContain('<meta name="description" content="Zajawka">');
    expect(html).toContain('<meta property="og:title" content="Społeczny">');
    expect(html).toContain('max-image-preview:large');
    const nodes = graph(html);
    expect(nodes.map((node) => node['@type'])).toEqual([
      'Organization',
      'WebSite',
      'WebPage',
      'BreadcrumbList',
      'Article',
      'FAQPage',
      'HowTo',
    ]);
    expect(nodes[3].itemListElement.map((item: any) => item.name)).toEqual(['Strona główna', 'Porady', 'Zima', 'Mróz']);
    expect(nodes[5].mainEntity[0].acceptedAnswer.text).toBe('W <grudniu>.');
    expect(nodes[6]).toMatchObject({ name: 'Osłoń', step: [{ name: 'Krok.' }] });
    expect(blockSchemas('<p>x</p>', 'y')).toEqual([]);
    expect(await renderBlocks('<div class="block-dynamic" data-block="breadcrumbs" data-attrs="{}"></div>', post)).toContain(
      'aria-current="page">Mróz',
    );
  });
  it('obeys what an owner says about indexing', async () => {
    const post = await entry({ title: 'Kopia', meta: { seo_noindex: true, seo_nofollow: true, seo_canonical: 'https://other.example/a' } });
    const html = await page(await permalink(post));
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).toContain('<link rel="canonical" href="https://other.example/a">');
    const term = await saveTerm({ taxonomy: 'category', name: 'Ukryta', seo: { title: 'Własny', noindex: true } });
    await entry({ title: 'W niej', terms: { category: [term] } });
    const list = await page('/kategoria/ukryta/');
    expect(list).toContain('<title>Własny</title>');
    expect(list).toContain('noindex');
    await setOption('seo', { enabled: false });
    expect(await page('/')).not.toContain('og:');
  });
  it('keeps the text of a protected entry to itself', async () => {
    const post = await entry({ title: 'Tajne', content: '<p>Sekret</p>', password: 'x' });
    expect(await page(await permalink(post))).not.toContain('Sekret');
  });
});

describe('redirects', () => {
  const target = async (path: string) => (await findRedirect(path))?.location;
  it('follow rules of people', async () => {
    await saveRedirect({ source: 'https://old.example/Stary/?x=1', target: '/nowy/' });
    await saveRedirect({ source: '/sklep/*', target: '/oferta/*', code: 302 });
    await saveRedirect({ source: '/znikło', target: '', code: 410 });
    expect(await findRedirect('/stary/', '?utm=1')).toMatchObject({ location: '/nowy/?utm=1', rule: { code: 301 } });
    expect(await target('/sklep/buty/zima')).toBe('/oferta/buty/zima');
    expect(await target('/sklepik/')).toBeUndefined();
    expect((await findRedirect('/znik%C5%82o/'))?.rule.code).toBe(410);
    for (const bad of [
      { source: '/*', target: '/a/' },
      { source: '/', target: '/a/' },
      { source: ' ', target: '', code: 410 },
      { source: '/admin/x', target: '/a/' },
      { source: '/a', target: '/a/' },
      { source: '/b', target: 'javascript:x()' },
      { source: '/stary', target: '/c/' },
      { source: '/d', target: '/e/', code: 200 },
    ])
      await expect(saveRedirect(bad), JSON.stringify(bad)).rejects.toThrow();
  });
  it('come from changed addresses without chains and circles', async () => {
    const parent = await entry({ type: 'page', title: 'Jeden' });
    await entry({ type: 'page', title: 'Dziecko', parent_id: parent.id });
    await entry({ slug: 'dwa' }, parent.id);
    expect(await target('/jeden/')).toBe('/dwa/');
    expect(await target('/jeden/dziecko/')).toBe('/dwa/dziecko/');
    await entry({ slug: 'trzy' }, parent.id);
    expect(await target('/jeden/')).toBe('/trzy/');
    await entry({ slug: 'jeden' }, parent.id);
    expect(await target('/jeden/')).toBeUndefined();
    expect(await target('/dwa/')).toBe('/jeden/');
    await entry({ type: 'page', title: 'Nowa', slug: 'dwa' });
    expect(await target('/dwa/')).toBeUndefined();
    await setOption('seo', { auto_redirects: false });
    await entry({ slug: 'cztery' }, parent.id);
    expect(await target('/jeden/')).toBeUndefined();
  });
  it('remember lost addresses, but not those of scanners', async () => {
    for (const path of ['/brak/', '/brak', '/wp-login.php', '/.env']) await noteMissing(path);
    expect(await listMissing()).toMatchObject([{ path: '/brak', hits: 2 }]);
    await saveRedirect({ source: '/brak', target: '/' });
    expect(await listMissing()).toEqual([]);
    expect(cleanPath('/%zz/')).toBe('/%zz');
  });
  it('travel in files without the automatic ones', async () => {
    await saveRedirect({ source: '/a', target: '/b/' });
    await saveRedirect({ source: '/auto', target: '/c/', auto: true });
    const files = await exportConfig();
    expect(files.redirects).toMatchObject([{ source: '/a', target: '/b/', code: 301 }]);
    await saveRedirect({ source: '/extra', target: '/d/' });
    expect(await compareConfig(files)).not.toEqual([]);
    await importConfig(files);
    expect((await listRedirects()).items.map((rule) => rule.source).sort()).toEqual(['/a', '/auto']);
    expect(await compareConfig(files)).toEqual([]);
  });
});

describe('links', () => {
  it('know who leads where, what is lonely and what is broken', async () => {
    const goal = await entry({ title: 'Cel' });
    const source = await entry({
      title: 'Źródło',
      content: `<p><a href="/cel/">a</a><a href="/cel/">b</a><a href="/nic/">c</a><a href="/uploads/2020/01/x.jpg">d</a><a href="https://other.example/">e</a><a href="#x">f</a></p>`,
    });
    expect(await incoming(goal.id)).toBe(1);
    expect((await brokenLinks()).map((item) => item.url)).toEqual(['/nic/', '/uploads/2020/01/x.jpg']);
    expect((await orphans()).map((post) => post.id)).toEqual([source.id]);
    await saveRedirect({ source: '/nic', target: '/cel/' });
    await indexLinks(source);
    expect(await brokenLinks()).toHaveLength(1);
    await trashPost(source.id);
    expect(await incoming(goal.id)).toBe(0);
  });
  it('are suggested by topic, with key content first', async () => {
    await entry({ title: 'Przepis na chleb' });
    await entry({ title: 'Pielęgnacja róż' });
    const key = await entry({ title: 'Wszystko o różach', meta: { seo_focus: 'pielęgnacja róż', seo_cornerstone: true } });
    const found = await suggestLinks(
      { id: 0, language: 'pl' },
      '<p>Róże lubią słońce. Pielęgnacja róży zaczyna się wiosną, a różom szkodzi mróz.</p>',
    );
    expect(found.map((item) => item.title)).toEqual(['Wszystko o różach', 'Pielęgnacja róż']);
    expect(
      await suggestLinks({ id: 0, language: 'pl' }, `<p>Róże i pielęgnacja róż <a href="${await permalink(key)}">x</a></p>`),
    ).toHaveLength(1);
    expect(await phraseUsers('PIELĘGNACJA róż', 0)).toMatchObject([{ id: key.id }]);
  });
  it('store scores with the entry', async () => {
    const post = await entry({ title: 'Ocena', meta: { seo_focus: 'ocena' }, content: '<p>Ocena tekstu.</p>' });
    expect(await field<number>('_seo_score', post)).toBeGreaterThan(0);
    await entry({ meta: { seo_focus: '' } }, post.id);
    expect(await field<number>('_seo_score', post)).toBe(0);
  });
});

describe('after the review', () => {
  it('keeps unpublished entries of others out of the list of a phrase', async () => {
    const writer = await account('writer', 'author');
    await entry({ title: 'Szkic szefa', status: 'draft', meta: { seo_focus: 'plan' } });
    await entry({ title: 'Jawny', meta: { seo_focus: 'plan' } });
    expect((await phraseUsers('plan', 0, writer)).map((item) => item.title)).toEqual(['Jawny']);
    expect(await phraseUsers('plan', 0, admin)).toHaveLength(2);
  });
  it('hides the excerpt of a protected entry from every template', async () => {
    const post = await entry({
      title: 'T',
      excerpt: 'Poufne',
      password: 'x',
      meta: { seo_title: '%title% %description%', seo_description: '%description%', seo_social_description: '%description% %excerpt%' },
    });
    expect(await page(await permalink(post))).not.toContain('Poufne');
  });
  it('follows a change of the category in the address', async () => {
    await setOption('permalink', '/%category%/%slug%/');
    const [a, b] = [await saveTerm({ taxonomy: 'category', name: 'Aaa' }), await saveTerm({ taxonomy: 'category', name: 'Bbb' })];
    const post = await entry({ title: 'Wpis', terms: { category: [a, b] } });
    await entry({ meta: { seo_primary: b } }, post.id);
    expect((await findRedirect('/aaa/wpis/'))?.location).toBe('/bbb/wpis/');
  });
  it('refuses rules that close a circle and follows the others to the end', async () => {
    const goal = await entry({ title: 'Cel' });
    await saveRedirect({ source: '/a', target: '/b/' });
    await expect(saveRedirect({ source: '/b', target: '/a/' })).rejects.toThrow();
    await saveRedirect({ source: '/b', target: '/cel/' });
    await expect(saveRedirect({ source: '/cel/*', target: '/a/*' })).rejects.toThrow();
    await saveRedirect({ source: '/koniec', target: '', code: 410 });
    await saveRedirect({ source: '/donikad', target: '/nic/' });
    await entry({ title: 'Źródło', content: '<p><a href="/a/">a</a><a href="/koniec/">b</a><a href="/donikad/">c</a></p>' });
    expect(await incoming(goal.id)).toBe(1);
    expect((await brokenLinks()).map((item) => item.url)).toEqual(['/donikad/', '/koniec/']);
  });
  it('finds circles through stars, the domain and queries, and never follows one', async () => {
    await saveRedirect({ source: '/old/*', target: '/new/*' });
    await expect(saveRedirect({ source: '/new/shoes', target: '/old/shoes' })).rejects.toThrow();
    await expect(saveRedirect({ source: '/abs', target: 'https://example.com/abs' })).rejects.toThrow();
    await expect(saveRedirect({ source: '/test', target: '?page=2' })).rejects.toThrow();
    await saveRedirect({ source: '/new/gone', target: '', code: 410 });
    await saveRedirect({ source: '/start', target: '/old/gone' });
    expect((await findRedirect('/old/a/b'))?.location).toBe('/new/a/b');
    await expect(saveRedirect({ source: '/dots', target: '/section/../dots/' })).rejects.toThrow();
    // The site sends /inne/wpis/ to the proper address, where the rule waits.
    await entry({ title: 'Wpis' });
    await saveRedirect({ source: '/wpis', target: '/inne/wpis/' });
    expect(await findRedirect('/wpis/')).toBeNull();
    // A set that reached the database another way must not send anybody around.
    for (const [source, target] of [
      ['/x', '/y/'],
      ['/y', 'https://example.com/x/'],
      ['/z', '/x/'],
    ])
      await insert('redirects', { source, target, code: 301, auto: 0, hits: 0, created_at: '' });
    await setOption('redirects_version', 'test');
    for (const path of ['/x/', '/y/', '/z/']) expect(await findRedirect(path)).toBeNull();
  });
  it('keeps a rule for the front page that came with settings from files', async () => {
    await replaceRedirects([
      { source: '/', target: '/start/', code: 302 },
      { source: '/c', target: '/d/', code: 301 },
    ]);
    expect((await findRedirect('/'))?.location).toBe('/start/');
    await expect(
      replaceRedirects([
        { source: '/c', target: '/d/', code: 301 },
        { source: '/d', target: '/c/', code: 301 },
      ]),
    ).rejects.toThrow();
    expect(await listRedirects()).toMatchObject({ total: 2 });
  });
  it('tells links to this site by its full address from links elsewhere', async () => {
    await saveRedirect({ source: '/r1', target: 'https://example.com/nothing/' });
    await saveRedirect({ source: '/r2', target: 'https://other.example/' });
    await entry({ title: 'Z linkami', content: '<p><a href="/r1/">a</a><a href="/r2/">b</a></p>' });
    expect((await brokenLinks()).map((item) => item.url)).toEqual(['/r1/']);
  });
  it('gives every deferred save its own former address', async () => {
    const post = await entry({ title: 'Raz' });
    await holdActions(async () => {
      await entry({ slug: 'dwa' }, post.id);
      await entry({ slug: 'trzy' }, post.id);
    });
    expect((await findRedirect('/raz/'))?.location).toBe('/trzy/');
    expect((await findRedirect('/dwa/'))?.location).toBe('/trzy/');
  });
  it('announces an entry published by the schedule, past the network guard', async () => {
    await setOption('seo', { indexnow: true });
    const sent = vi.fn(async (_: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)).urlList);
      return new Response();
    });
    const bodies: string[][] = [];
    const store = globalThis as any;
    const before = [globalThis.fetch, store.__pressaFetch];
    [globalThis.fetch, store.__pressaFetch] = [sent as unknown as typeof fetch, undefined];
    // The guard wraps the stub, so a listener with a wrong owner would be stopped before it.
    guardNetwork();
    expect(globalThis.fetch).not.toBe(sent);
    const post = await entry({ title: 'Potem', published_at: '2099-01-01T00:00:00.000Z' });
    expect(post.status).toBe('future');
    await saveRedirect({ source: '/potem', target: '', code: 410 });
    await run("UPDATE {posts} SET published_at = '2020-01-01T00:00:00.000Z'");
    await publishDue();
    try {
      await vi.waitFor(() => expect(bodies).toEqual([['https://example.com/potem/']]));
    } finally {
      [globalThis.fetch, store.__pressaFetch] = before;
    }
    expect(await findRedirect('/potem/')).toBeNull();
  });
  it('reads settings written by an earlier version', async () => {
    const { settings } = await exportConfig();
    expect(await compareConfig({ settings: { ...dataOf(settings), ai_provider: '', ai_url: '', ai_model: '' } })).toEqual([]);
  });
  it('takes numbered names from hostings that take forms apart', () => {
    const form = new FormData();
    for (const [name, value] of [
      ['ids[0]', '4'],
      ['ids[1]', '5'],
      ['terms[category][0]', '7'],
      ['rows[r0][a]', 'x'],
    ])
      form.append(name, value);
    form.append('files[0]', new File(['a'], 'a.txt'));
    form.append('files[1]', new File(['b'], 'b.txt'));
    expect(parseForm(form)).toMatchObject({ ids: ['4', '5'], terms: { category: ['7'] }, rows: [{ a: 'x' }] });
    expect(formFiles(form, 'files').map((file) => file.name)).toEqual(['a.txt', 'b.txt']);
  });
});

it('asks for ideas within the limit', async () => {
  await setOption('ai_provider', 'anthropic');
  await setOption('ai_key', encrypt('k'));
  const answer = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      stop_reason: 'end_turn',
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ideas: [
              { title: ' A ', description: 'B' },
              { title: '', description: 'x' },
            ],
          }),
        },
      ],
      usage: { input_tokens: 1, output_tokens: 2 },
    }),
  );
  const ask = () => suggestMeta({ title: 'T', html: `<p>${'słowo '.repeat(40)}</p>`, phrase: 'f', language: 'pl' }, admin);
  expect(await ask()).toEqual([{ title: 'A', description: 'B' }]);
  await setOption('ai_limit', 100);
  await expect(ask()).rejects.toThrow(/limit/);
  expect(answer).toHaveBeenCalledTimes(1);
  answer.mockRestore();
  expect(await get('SELECT COUNT(*) AS n FROM {ai_usage}')).toMatchObject({ n: 1 });
  await run('DELETE FROM {ai_usage}');
});

it('leads from the former address of categories to the new one, and the other way round after it is taken back', async () => {
  await setOption('category_base', 'dzialy');
  expect(await findRedirect('/kategoria/porady/')).toBeNull();
  await setOption('category_base', 'kategoria');
  await replaceRedirects([]);
  await saveTerm({ taxonomy: 'category', name: 'Porady' });
  await setOption('category_base', 'dzialy');
  expect(await findRedirect('/kategoria/porady/')).toMatchObject({ location: '/dzialy/porady' });
  await setOption('category_base', 'kategoria');
  expect(await findRedirect('/kategoria/porady/')).toBeNull();
  expect(await findRedirect('/dzialy/porady/')).toMatchObject({ location: '/kategoria/porady' });
});
