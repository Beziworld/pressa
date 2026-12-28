import { beforeEach, expect, it, vi } from 'vitest';
import { BUILTIN, renderBlock } from '../src/core/blocks.ts';
import { chartHtml, dataOf } from '../src/core/chart.ts';
import { count } from '../src/core/db.ts';
import { finishText } from '../src/core/finish-text.ts';
import { moreBlocks, questionsOf } from '../src/core/more-blocks.ts';
import * as outside from '../src/core/outside.ts';
import { partBlocks } from '../src/core/part-blocks.ts';
import { savePost } from '../src/core/posts.ts';
import { pollId, votes } from '../src/core/polls.ts';
import { contentHtml } from '../src/core/render.ts';
import { blockSchemas } from '../src/core/seo/head.ts';
import { socialPost } from '../src/core/social-card.ts';
import { cleanHtml } from '../src/core/util.ts';
import { GET, POST } from '../src/pages/pressa/poll.ts';
import { freshSite } from './setup.ts';

beforeEach(freshSite);
it('gives every block a name of its own', () => {
  const names = [...BUILTIN, ...moreBlocks(), ...partBlocks()].map((block) => block.name);
  expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
});
const attrs = (data: object): string => JSON.stringify(data).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const block = (name: string, data: object = {}): string =>
  `<div class="block-dynamic" data-block="${name}" data-attrs="${attrs(data)}"></div>`;
const show = async (content: string) => contentHtml(await savePost({ title: 'Wpis', status: 'publish', content }));

it('numbers footnotes and makes contents, without touching code', async () => {
  const note = (text: string) => `<sup class="note" title="${text}">*</sup>`;
  const html = await show(
    `${block('toc', { depth: '3' })}<h2>Pierwszy</h2><p>A${note('Źródło: https://example.com/a?b=1&amp;c=2.')} B${note('Druga &lt;b&gt;')} C${note('Druga &lt;b&gt;')}</p><h3>Szczegół</h3><h2>Pierwszy</h2><pre><code>&lt;sup class="note" title="x"&gt; \\(a\\)</code></pre>`,
  );
  expect(html).toContain(
    '<ol><li><a href="#pierwszy">Pierwszy</a><ol><li><a href="#szczegol">Szczegół</a></li></ol></li><li><a href="#pierwszy-2">Pierwszy</a></li></ol>',
  );
  expect([...html.matchAll(/role="doc-noteref"[^>]*>(\d)</g)].map((match) => match[1])).toEqual(['1', '2', '2']);
  expect(html).toContain('<a href="https://example.com/a?b=1&amp;c=2" rel="noopener">example.com/a?b=1&amp;c=2</a>.');
  expect(html).toContain('Druga &lt;b&gt;');
  expect(html).toMatch(/\\\(a\\\)<\/code>/);
  expect(html.match(/id="zrodlo-/g)).toHaveLength(2);
  expect(await show(`<p>A${note('x')}</p>${block('notes')}<p>Koniec</p>`)).toMatch(/footnotes[\s\S]*Koniec/);
});
it('writes formulas and colours code on the server', async () => {
  const html = await show(
    '<p>Wzór \\(a^2 + b^2\\) i \\(\\zle{\\)</p><pre><code class="language-javascript">const a = "&lt;b&gt;"; // x</code></pre><pre><code>zwykły &lt;i&gt;</code></pre>',
  );
  expect(html).toContain('<msup>');
  expect(html).toContain('<span class="hljs-keyword">const</span>');
  expect(html).toContain('&lt;b&gt;');
  expect(html).not.toMatch(/<b>|<i>/);
  expect(finishText('<p>\\(\\href{javascript:alert(1)}{x}\\)</p>')).not.toContain('href="javascript');
});
it('draws charts from a table and keeps the table', async () => {
  const table =
    '<table class="has-chart-bar has-sort has-cards"><tbody><tr><th><p>Rok</p></th><th><p>Sprzedaż</p></th><th><p>Koszt</p></th></tr><tr><td><p>2025</p></td><td><p>1 200,5 zł</p></td><td><p>-300</p></td></tr><tr><td><p>2026 <strong>&lt;x&gt;</strong></p></td><td><p>brak</p></td><td><p>90</p></td></tr></tbody></table>';
  const html = await show(table);
  expect(html.match(/<path class="c\d"/g)).toHaveLength(6);
  expect(html).toContain('<title>2025, Sprzedaż: 1 200,5 zł</title>');
  expect(html).toContain('data-label="Sprzedaż"');
  expect(html).toContain('data-use="table"');
  expect(html).not.toContain('<x>');
  expect(html).toContain('Pokaż dane w tabeli');
  const pie = chartHtml('pie', dataOf([['', 'n'], ...Array.from({ length: 9 }, (_, index) => [`P${index}`, String(index + 1)])])!);
  expect(pie.match(/class="slice/g)).toHaveLength(6);
  expect(pie).toContain('Pozostałe');
  expect(
    dataOf([
      ['a', 'b'],
      ['x', 'y'],
    ]),
  ).toBeNull();
});
it('keeps what the editor writes', () => {
  for (const html of [
    '<sup class="note" title="Źródło &quot;x&quot;">*</sup>',
    '<div class="block-gallery cols-3 is-slider"></div>',
    '<section class="block-timeline"><h3>1999</h3><p>x</p></section>',
    '<table class="has-chart-line has-sort"><tbody><tr><td>1</td></tr></tbody></table>',
    '<pre><code class="language-php">x</code></pre>',
  ])
    expect(cleanHtml(html)).toBe(html);
});
it('gives search engines a recipe, a job and a review, and never lets a value out of the script', async () => {
  const read = (html: string) => JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]);
  const recipe = await show(block('recipe', { name: 'Zupa </script><b>', ingredients: 'woda\nsól', steps: 'Gotuj', cook: 90 }));
  expect(read(recipe)).toMatchObject({
    '@type': 'Recipe',
    name: 'Zupa </script><b>',
    cookTime: 'PT90M',
    recipeIngredient: ['woda', 'sól'],
  });
  expect(recipe).toContain('1 godz. 30 min');
  expect(recipe).not.toContain('</script><b>');
  const job = await show(
    block('job', { title: 'Stolarz', duties: 'Meble', city: 'Łódź', low: '6 000', high: '8000', until: '2099-01-01' }),
  );
  expect(read(job)).toMatchObject({
    '@type': 'JobPosting',
    jobLocation: { address: { addressLocality: 'Łódź' } },
    baseSalary: { value: { minValue: 6000, maxValue: 8000, unitText: 'MONTH' } },
  });
  expect(await show(block('job', { title: 'Stolarz', duties: 'Meble', city: 'Łódź', until: '2020-01-01' }))).not.toContain('ld+json');
  expect(read(await show(block('review', { item: 'Młotek', rating: 4.5, pros: 'lekki' })))).toMatchObject({
    '@type': 'Review',
    reviewRating: { ratingValue: 4.5 },
    positiveNotes: { itemListElement: [{ name: 'lekki' }] },
  });
  // Tabs look like questions in the code, but they are not.
  const faq = (look: string) =>
    `<div class="block-faq${look}"><details class="block-details"><summary>A</summary><div class="block-details-body"><p>B</p></div></details></div>`;
  expect([blockSchemas(faq(''), 'x').length, blockSchemas(faq(' is-tabs'), 'x').length]).toEqual([1, 0]);
});
it('counts one vote from an address and only in polls that are on the site', async () => {
  const answers = ['Kawa', 'Herbata'];
  const id = pollId('Co pijesz?', answers);
  const send = (answer: number, address: string, poll = id) => {
    const body = new FormData();
    body.set('poll', poll);
    body.set('answer', String(answer));
    body.set('back', '//zly.example/x');
    return POST({
      request: new Request('http://x/pressa/poll', { method: 'POST', body }),
      locals: { address },
    } as any) as Promise<Response>;
  };
  expect((await send(0, '1.1.1.1')).status).toBe(404);
  await savePost({ title: 'Ankieta', status: 'publish', content: block('poll', { question: 'Co pijesz?', answers: 'Kawa\nHerbata' }) });
  const first = await send(0, '1.1.1.1');
  expect([first.status, first.headers.get('location')]).toEqual([303, `/?poll=1#poll-${id}`]);
  await send(1, '1.1.1.1');
  await send(1, '2.2.2.2');
  await send(7, '3.3.3.3');
  expect(Object.fromEntries(await votes(id))).toEqual({ Kawa: 1, Herbata: 1 });
  const seen = async (address: string) =>
    (
      (await GET({
        url: new URL(`http://x/pressa/poll?id=${id}`),
        request: new Request('http://x/'),
        locals: { address },
      } as any)) as Response
    ).text();
  expect(await seen('1.1.1.1')).toContain('50%');
  expect(await seen('9.9.9.9')).toContain('<form');
  expect(await count("SELECT COUNT(*) FROM {plugin_records} WHERE data LIKE '%1.1.1.1%' OR ref LIKE '%1.1.1.1%'")).toBe(0);
});
it('reads questions of a quiz', () => {
  expect(questionsOf('A?\n- x\n* y\n> bo tak\nB?\n* z\nC?\n- 1\n* 2\n* 3')).toEqual([
    {
      text: 'A?',
      answers: [
        { text: 'x', right: false },
        { text: 'y', right: true },
      ],
      why: 'bo tak',
    },
    {
      text: 'C?',
      answers: [
        { text: '1', right: false },
        { text: '2', right: true },
        { text: '3', right: true },
      ],
      why: '',
    },
  ]);
});
it('keeps a social post as words after asking once', async () => {
  const spy = vi.spyOn(outside, 'fetchOutside').mockResolvedValue({
    body: Buffer.from(
      JSON.stringify({
        author_name: 'Ola',
        html: '<blockquote><p>Cześć <a href="x">świecie</a><br>druga</p>&mdash; Ola</blockquote><script src="//t.co/x.js"></script>',
      }),
    ),
    headers: {},
  });
  expect(await socialPost('https://x.com/ola/status/123')).toMatchObject({ author: 'Ola', text: 'Cześć świecie druga' });
  const html = await renderBlock('social-post', { url: 'https://x.com/ola/status/123' }, null);
  expect(html).toContain('Cześć świecie druga');
  expect(html).not.toContain('script');
  expect(spy).toHaveBeenCalledTimes(1);
  expect(await renderBlock('social-post', { url: 'https://www.instagram.com/p/abc/', text: 'Ręcznie', author: 'Jan' }, null)).toContain(
    'Instagram',
  );
  expect(spy).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});
