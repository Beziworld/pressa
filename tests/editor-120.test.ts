import { getSchema } from '@tiptap/core';
import type { DOMOutputSpec, Mark, Node as Block } from '@tiptap/pm/model';
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blockTypes, renderBlock } from '../src/core/blocks.ts';
import { insert, now } from '../src/core/db.ts';
import { linkManner, relWords } from '../src/core/link-words.ts';
import { stateRules } from '../src/core/look-states.ts';
import { lookHtml, lookVariables } from '../src/core/look.ts';
import { fieldWords, readLines, writeLines, type Lines } from '../src/core/field-lines.ts';
import { moreBlocks, questionsOf } from '../src/core/more-blocks.ts';
import { pageTouches } from '../src/core/page-touches.ts';
import { isOver, pollId, votes } from '../src/core/polls.ts';
import { renderPart } from '../src/core/parts.ts';
import { savePost, saveTerm } from '../src/core/posts.ts';
import { contentHtml } from '../src/core/render.ts';
import { sameLayout } from '../src/core/layout-lock.ts';
import { fillSlots, slotsOf } from '../src/core/slots.ts';
import { swatchesOf, swatchVariables } from '../src/core/swatches.ts';
import { activeTheme, optionFields } from '../src/core/themes.ts';
import { cleanHtml, escapeHtml } from '../src/core/util.ts';
import { widgetType } from '../src/core/widgets.ts';
import { cleanOffice } from '../src/admin/blocks/paste.ts';
import { GET as list, POST as act } from '../src/pages/admin/api/[name].ts';
import { POST } from '../src/pages/pressa/poll.ts';
import { account, freshSite } from './setup.ts';

vi.stubGlobal('document', {
  documentElement: { dataset: {}, lang: 'pl' },
  getElementById: () => null,
  querySelector: () => null,
});
const { Highlight, Spoken, Subscript, Superscript } = await import('../src/admin/blocks/marks.ts');
const { PressaTable, shiftWidths, withWidth, widthAt } = await import('../src/admin/blocks/table.ts');
const { changed, moved } = await import('../src/admin/blocks/pictures.ts');
const { languageOf } = await import('../src/admin/blocks/video.ts');
const { withWord } = await import('../src/admin/blocks/link-words.ts');
const { isAddress, linkOf } = await import('../src/admin/blocks/link-menu.ts');
const { BlockStyles, blockNodes } = await import('../src/admin/blocks/nodes.ts');
const { recentFirst, remember } = await import('../src/admin/blocks/slash.ts');
const { faultsOf } = await import('../src/admin/blocks/faults.ts');
const { differs } = await import('../src/admin/changed.ts');
const { isChanged } = await import('../src/admin/blocks/field-control.ts');
const { freeName, withWords } = await import('../src/admin/blocks/slot-control.ts');
vi.unstubAllGlobals();

const schema = getSchema([
  StarterKit,
  PressaTable,
  TableRow,
  TableHeader,
  TableCell,
  Superscript,
  Subscript,
  Highlight,
  Spoken,
  BlockStyles,
  ...blockNodes({} as any),
]);
/** What a node or a mark writes into the saved text; `0` is the place of what stands inside. */
const written = (spec: DOMOutputSpec): string => {
  const [tag, ...rest] = spec as [string, ...any[]];
  const attributes = rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0]) ? rest.shift() : {};
  const list = Object.entries(attributes)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([name, value]) => ` ${name}="${value}"`);
  return `<${tag}${list.join('')}>${rest.map((part) => (part === 0 ? '…' : Array.isArray(part) ? written(part as any) : part)).join('')}</${tag}>`;
};
const block = (name: string, attributes: Record<string, unknown> = {}, content?: Block[]): string =>
  written(schema.nodes[name].spec.toDOM!(schema.nodes[name].create(attributes, content)));
const mark = (name: string, attributes: Record<string, unknown> = {}): string => {
  const one: Mark = schema.marks[name].create(attributes);
  return written(one.type.spec.toDOM!(one, true));
};

describe('links', () => {
  it('say only known things to search engines', () => {
    expect(relWords('NoFollow evil sponsored nofollow')).toBe('nofollow sponsored');
    expect(linkManner({ blank: true, rel: 'nofollow' })).toMatchObject({ target: '_blank' });
    expect(withWord('nofollow', 'sponsored', true)).toBe('nofollow sponsored');
    expect(withWord('nofollow sponsored', 'nofollow', false)).toBe('sponsored');
    expect(cleanHtml('<a href="/a" target="_blank" rel="sponsored opener">a</a>')).toBe(
      '<a href="/a" target="_blank" rel="noopener sponsored">a</a>',
    );
  });
  it('are told apart from words to look for', () => {
    expect(['https://a.pl', 'mailto:a@b.pl', '/kontakt/', '#cennik'].every(isAddress)).toBe(true);
    expect(isAddress('kontakt')).toBe(false);
    expect(linkOf({ href: '/a', target: '_blank', rel: 'noopener nofollow' })).toEqual({ href: '/a', blank: true, rel: 'nofollow' });
  });
});

describe('marks in a sentence', () => {
  it('write narrow markup that a saved text may keep', () => {
    expect(mark('superscript')).toBe('<sup>…</sup>');
    expect(mark('subscript')).toBe('<sub>…</sub>');
    expect(mark('highlight')).toBe('<mark>…</mark>');
    expect(mark('highlight', { tone: 'own2' })).toBe('<mark class="mark-own2">…</mark>');
    expect(mark('highlight', { tone: 'x" onclick="' })).toBe('<mark>…</mark>');
    expect(mark('spoken', { lang: 'en-GB' })).toBe('<span lang="en-GB">…</span>');
    expect(mark('spoken', { lang: 'ar' })).toBe('<span lang="ar" dir="rtl">…</span>');
    expect(mark('spoken', { lang: '"><b>' })).toBe('<span>…</span>');
    const html = 'm<sup>2</sup> H<sub>2</sub>O <mark class="mark-own2">x</mark> <span lang="ar" dir="rtl">y</span>';
    expect(cleanHtml(html)).toBe(html);
    expect(cleanHtml('<mark onclick="x()" style="color:red">x</mark>')).toBe('<mark>x</mark>');
  });
  it('come along from a word processor', () => {
    expect(cleanOffice('<p>m<sup>2</sup>, H<span style="vertical-align:sub">2</span>O</p>').html).toBe(
      '<p>m<sup>2</sup>, H<sub>2</sub>O</p>',
    );
  });
});

describe('colours of the site', () => {
  const options = { swatch_1: '#7a1fa2', swatch_1_name: 'Śliwka', swatch_2: 'red;}', swatch_3: '#fff59d' };
  it('are named by their place and readable', () => {
    expect(swatchesOf(options)).toEqual([
      { key: 'own1', name: 'Śliwka', color: '#7a1fa2' },
      { key: 'own3', name: '#fff59d', color: '#fff59d' },
    ]);
    const variables = swatchVariables(options, '#10131c');
    expect(variables['--on-own1']).toMatch(/^#f/i);
    expect(variables['--on-own3']).not.toBe(variables['--on-own1']);
    expect(variables['--ink-own1']).toMatch(/^light-dark\(#7a1fa2, #/);
    expect(variables).not.toHaveProperty('--own2');
  });
  it('reach every page with the look of the site', () => {
    expect(lookVariables(options, activeTheme())['--own1']).toBe('#7a1fa2');
    expect(lookVariables({}, activeTheme())).not.toHaveProperty('--own1');
  });
});

describe('tables', () => {
  const cell = (): Block => schema.nodes.tableCell.create(null, schema.nodes.paragraph.create());
  const rows = [schema.nodes.tableRow.create(null, [cell(), cell()])];
  it('keep widths with their columns', () => {
    expect(withWidth(null, 3, 1, '30')).toBe(',30,');
    expect(withWidth(',30,', 3, 1, '')).toBeNull();
    expect(withWidth(null, 2, 0, '33')).toBeNull();
    expect(shiftWidths('20,30', 1, 1)).toBe('20,,30');
    expect(shiftWidths('20,30', 0, -1)).toBe('30');
    expect(shiftWidths(null, 0, 1)).toBeNull();
    expect(widthAt('20,30', 1)).toBe('30');
    expect(widthAt('20,30', 5)).toBe('');
  });
  it('write a caption and columns that a saved text may keep', () => {
    const html = block('table', { caption: 'Cennik', widths: '20,' }, rows);
    expect(html).toContain('<caption>Cennik</caption><colgroup><col class="col-20"></col><col></col></colgroup>');
    expect(cleanHtml('<table><caption>Cennik</caption><colgroup><col class="col-20"></colgroup></table>')).toContain('<col class="col-20"');
    expect(block('table', {}, rows)).not.toContain('caption');
  });
});

describe('blocks', () => {
  it('without new settings look as they always did', () => {
    expect(block('video', { src: '/a.mp4', tracks: [{ src: '/a.vtt' }] })).toContain(
      '<track kind="captions" src="/a.vtt" label="Napisy" default=""></track>',
    );
    expect(block('button', { href: '/a/' })).toBe('<a class="block-button" href="/a/">…</a>');
    expect(block('button', { href: '/a/', blank: true })).toContain('target="_blank"');
  });
  it('a button has a size, an icon and the whole width', () => {
    const html = block('button', { href: '/a/', size: 'lg', icon: 'arrow', fill: 'stretched', rel: 'nofollow' });
    for (const part of ['size-lg', 'has-icon-arrow', 'is-stretched', 'rel="nofollow"']) expect(html).toContain(part);
    expect(block('button', { href: 'javascript:alert(1)' })).toContain('href="#"');
  });
  it('a film has a poster, plays again and speaks several languages', () => {
    const html = block('video', {
      src: '/a.mp4',
      poster: '/p.webp',
      loop: true,
      tracks: [
        { src: '/a.pl.vtt', lang: 'pl' },
        { src: '/a.de.vtt', lang: 'de' },
      ],
    });
    expect(html).toContain('poster="/p.webp" loop=""');
    expect(html).toContain('srclang="pl" label="Polski" default=""');
    expect(html).toContain('srclang="de" label="Deutsch">');
    expect(['/film.de.vtt?v=1', '/film_en-gb.srt', '/film.vtt', '/film-de-dcdc3d.vtt', '/jak-to-dcdc3d.vtt'].map(languageOf)).toEqual([
      'de',
      'en-GB',
      '',
      'de',
      '',
    ]);
  });
  it('pictures of a gallery change places and are replaced', () => {
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a'], 0, 1)).toEqual(['a']);
    expect(changed([{ src: 'a', caption: 'x' }], 0, { src: 'b' })).toEqual([{ src: 'b', caption: 'x' }]);
    expect(block('gallery', { images: [{ src: '/a.webp', alt: 'Kot' }], look: 'mosaic', zoom: 'zoom' })).toMatch(
      /is-mosaic.*has-zoom|has-zoom.*is-mosaic/,
    );
  });
});

describe('a page in a browser', () => {
  beforeEach(freshSite);
  const attrs = (data: object): string => JSON.stringify(data).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const dynamic = (name: string, data: object = {}): string =>
    `<div class="block-dynamic" data-block="${name}" data-attrs="${attrs(data)}"></div>`;
  it('opens pictures large, but not those that are links', async () => {
    const figure = '<figure class="block-image has-zoom"><img src="/uploads/a.webp" alt="x"><figcaption></figcaption></figure>';
    expect(await pageTouches(figure)).toMatch(/^<figure class="block-image has-zoom" data-use="zoom" data-zoom="\{&quot;open&quot;/);
    const row = '<div class="block-gallery is-slider has-zoom" data-use="slider" data-words="{}"><img src="/a.webp" alt=""></div>';
    expect(await pageTouches(row)).toContain('data-use="slider zoom"');
    const compare = row.replaceAll('slider', 'compare');
    expect(await pageTouches(compare)).toBe(compare);
    expect(await pageTouches('<p class="has-zoom">x</p>')).toBe('<p class="has-zoom">x</p>');
  });
  it('offers to copy code', async () => {
    expect(await pageTouches('<pre data-language="PHP"><code>x</code></pre>')).toMatch(
      /^<pre data-language="PHP" data-use="copy" data-copy="[^"]*Kopiuj[^"]*"><code>x<\/code><\/pre>$/,
    );
  });
  it('tells the kind and the size of a file from the library', async () => {
    const link = (file: string): string => `<div class="block-file"><a href="/uploads/${file}" download="">Cennik</a></div>`;
    await insert('media', {
      file: '2026/05/cennik.pdf',
      name: 'cennik.pdf',
      mime: 'application/pdf',
      bytes: 2_500_000,
      alt: '',
      title: '',
      caption: '',
      created_at: now(),
    });
    expect(await pageTouches(link('2026/05/cennik.pdf'))).toMatch(/>Cennik <small>PDF, 2[.,]4\sMB<\/small><\/a>/);
    expect(await pageTouches(link('2026/05/nie-ma.pdf'))).toBe(link('2026/05/nie-ma.pdf'));
  });
  it('closes a poll after its last day', async () => {
    expect(isOver('2026-05-31', new Date('2026-05-31T20:00:00Z'))).toBe(false);
    expect(isOver('2026-05-31', new Date('2026-05-31T22:30:00Z'))).toBe(true);
    expect([isOver(''), isOver('wczoraj')]).toEqual([false, false]);
    const data = { question: 'Kawa?', answers: 'Tak\nNie', until: '2020-01-01' };
    const post = await savePost({ title: 'A', status: 'publish', content: dynamic('poll', data) });
    const html = await contentHtml(post);
    expect(html).not.toContain('<form');
    expect(html).toContain('Głosowanie skończyło się');
    const body = new FormData();
    const id = pollId('Kawa?', ['Tak', 'Nie']);
    body.set('poll', id);
    body.set('answer', '0');
    await POST({ request: new Request('http://x/pressa/poll', { method: 'POST', body }), locals: { address: '1.1.1.1' } } as any);
    expect([...(await votes(id))]).toEqual([]);
    const open = await renderBlock('poll', { question: 'Kawa?', answers: 'Tak\nNie', until: '2999-01-01' }, null);
    expect(open).toContain('<form');
    expect(open).toContain('Głosowanie trwa do');
  });
  it('keeps the blocks used lately on top', () => {
    const infos = ['a', 'b', 'c'].map((name) => ({ name }));
    expect(recentFirst(infos, ['c', 'gone']).map((info) => info.name)).toEqual(['c', 'a', 'b']);
    expect(remember(['a', 'b', 'c', 'd'], 'c')).toEqual(['c', 'a', 'b', 'd']);
    expect(remember(['a', 'b', 'c', 'd'], 'e')).toEqual(['e', 'a', 'b', 'c']);
  });
});

describe('lists of a block edited as fields', () => {
  const text = (name: string) => ({ name, label: name, type: 'text' as const });
  const bar: Lines = { fields: [text('title'), text('place'), text('text')] };
  it('read lines written by hand and write them the same', () => {
    const lines = 'Biuro | Rynek 1 | 9-17\nMagazyn | Polna 3\nSam';
    expect(readLines(lines, bar)[1]).toEqual({ title: 'Magazyn', place: 'Polna 3', text: '' });
    expect(writeLines(readLines(lines, bar), bar)).toBe(lines);
    expect(writeLines([{ title: 'A | B\nC', place: '', text: 'x' }, {}], bar)).toBe('A, B C |  | x');
    const space: Lines = { format: 'space', fields: [text('url'), text('label')] };
    expect(readLines('https://a.pl Nasz profil\nhttps://b.pl', space)).toEqual([
      { url: 'https://a.pl', label: 'Nasz profil' },
      { url: 'https://b.pl', label: '' },
    ]);
    expect(writeLines([{ url: 'https://a.pl', label: 'Nasz profil' }], space)).toBe('https://a.pl Nasz profil');
    const each: Lines = { fields: [text('text')] };
    expect(writeLines(readLines('sól | pieprz\n\nwoda', each), each)).toBe('sól | pieprz\nwoda');
    expect(readLines(null, bar)).toEqual([]);
  });
  it('keep questions of a quiz', () => {
    const quiz: Lines = { format: 'quiz', fields: [] };
    const source = 'A?\n- x\n* y\n> bo tak\nB?\n* z\n- w';
    expect(writeLines(readLines(source, quiz), quiz)).toBe(source);
    expect(questionsOf(writeLines([{ question: '- minus?', answers: [{ text: 'a', right: true }, { text: 'b' }] }], quiz))).toEqual([
      {
        text: 'minus?',
        answers: [
          { text: 'a', right: true },
          { text: 'b', right: false },
        ],
        why: '',
      },
    ]);
  });
  it('come back unchanged from every ready block that has them', () => {
    const lists = moreBlocks().flatMap((item) => item.fields.filter((field) => field.lines && field.default));
    expect(lists.length).toBeGreaterThan(1);
    for (const field of lists) expect(writeLines(readLines(field.default, field.lines!), field.lines!)).toBe(field.default);
  });
  it('are said in the language of the panel, also inside', () => {
    const said = fieldWords({ ...text('a'), lines: { button: 'b', fields: [text('c')] } }, (word) => word.toUpperCase());
    expect([said.label, said.lines!.button, said.lines!.fields[0].label]).toEqual(['A', 'B', 'C']);
  });
});

describe('names of chosen things', () => {
  beforeEach(freshSite);
  const ask = async (user: unknown, query: string) => {
    const url = new URL(`http://x/admin/api/chosen?${query}`);
    return (await list({ params: { name: 'chosen' }, url, locals: { user } } as any)) as Response;
  };
  it('are given to writers, without drafts of others', async () => {
    const admin = await account('ada', 'administrator');
    const author = await account('olek', 'author');
    const open = await savePost({ title: 'Jawny', status: 'publish', content: '' });
    const secret = await savePost({ title: 'Szkic', status: 'draft', content: '', author_id: admin.id });
    const query = `kind=posts&ids=${open.id},${secret.id},x,999`;
    expect((await (await ask(author, query)).json()).items).toEqual([{ id: open.id, label: 'Jawny' }]);
    expect((await (await ask(admin, query)).json()).items).toHaveLength(2);
    expect((await ask(null, query)).status).toBe(403);
  });
});

describe('categories a link may lead to', () => {
  beforeEach(freshSite);
  it('are found by a part of the name, for people who write', async () => {
    await saveTerm({ taxonomy: 'category', name: 'Porady dla domu' });
    const ask = async (user: unknown, words: string) =>
      (await list({
        params: { name: 'terms' },
        url: new URL(`http://x/admin/api/terms?q=${encodeURIComponent(words)}`),
        locals: { user },
      } as any)) as Response;
    const author = await account('olek', 'author');
    const { items } = await (await ask(author, 'DOMU')).json();
    expect(items).toMatchObject([{ label: 'Porady dla domu', link: expect.stringContaining('porady-dla-domu') }]);
    expect((await (await ask(author, 'd')).json()).items).toEqual([]);
    expect((await ask(null, 'domu')).status).toBe(403);
  });
});

describe('blocks for the page of an entry', () => {
  beforeEach(freshSite);
  const on = (post: any, name: string, data: Record<string, unknown> = {}) =>
    renderPart(
      { post: { ...post, id: 0, content: `<div data-block="${name}" data-attrs="${escapeHtml(JSON.stringify(data))}"></div>` } } as any,
      {
        context: { url: new URL('http://x/a/'), query: { kind: 'single', post } } as any,
        options: {},
      } as any,
    );
  const at = (day: number) => `2026-03-0${day}T10:00:00.000Z`;
  const entry = (title: string, day: number, more = {}) =>
    savePost({ title, status: 'publish', content: '', published_at: at(day), ...more });
  it('lead to the entries before and after, also when both came at the same moment', async () => {
    const [first, second, third] = [await entry('Raz', 1), await entry('Dwa <b>', 2), await entry('Trzy', 2)];
    await savePost({ title: 'Szkic', status: 'draft', content: '' });
    await entry('Strona', 2, { type: 'page' });
    const names = async (post: any) =>
      [...(await on(post, 'entry-neighbours')).matchAll(/class="is-(\w+)".*?<\/small>(.*?)<\/span>/g)].map(
        ([, side, title]) => `${side} ${title}`,
      );
    expect(await names(first)).toEqual(['next Dwa &lt;b&gt;']);
    expect(await names(second)).toEqual(['previous Raz', 'next Trzy']);
    expect(await names(third)).toEqual(['previous Dwa &lt;b&gt;']);
    expect(await names(await savePost({ title: 'Nowy', status: 'draft', content: '', published_at: null } as any))).toEqual([]);
    expect(await on(first, 'entry-neighbours', { same: true })).not.toContain('<nav');
  });
  it('share a published entry with plain links', async () => {
    const post = await entry('"Tytuł" & <b>', 1);
    const html = await on(post, 'entry-share', { linkedin: false });
    expect(html).toContain('sharer.php?u=http');
    expect(html).toContain('data-title="&quot;Tytuł&quot; &amp; &lt;b&gt;"');
    expect(html).toContain('subject=%22Tytu%C5%82%22%20%26%20%3Cb%3E&amp;body=');
    expect(html).not.toContain('linkedin.com');
    expect(html).toMatch(/data-share="copy" hidden/);
    expect(await on(await savePost({ title: 'S', status: 'draft', content: '' }), 'entry-share')).not.toContain('sharer');
  });
  it('tell the day of a change only when it is another day', async () => {
    const old = await entry('Stary', 1);
    expect(await on(old, 'entry-updated')).toContain('Zaktualizowano <time');
    expect(await on(old, 'entry-updated', { text: 'Zmiana <i>' })).toContain('Zmiana &lt;i&gt;');
    expect(await on(await savePost({ title: 'Dziś', status: 'publish', content: '' }), 'entry-updated')).not.toContain('<time');
  });
  it('list terms of any group', async () => {
    const post = await entry('A', 1);
    const term = { taxonomy: 'tag', name: 'Sól & woda', slug: 'sol', description: '', parent_id: null, language: 'pl', uuid: 'u-1' };
    await insert('term_links', { post_id: post.id, term_id: await insert('terms', term) });
    expect(await on(post, 'entry-terms', { taxonomy: 'tag' })).toMatch(
      /<ul aria-label="Tagi" class="tags"><li><a href="[^"]+">Sól &amp; woda<\/a>/,
    );
    expect(await on(post, 'entry-terms', { taxonomy: 'tag', layout: 'line', label: 'W:' })).toContain('<span>W:</span>');
    expect(await on(post, 'entry-terms', { taxonomy: 'nieznana' })).not.toContain('<a');
  });
});

describe('lists shared by blocks and widgets', () => {
  beforeEach(freshSite);
  it('have the same fields and show the same', async () => {
    const post = await savePost({ title: 'Wpis', status: 'publish', content: '', published_at: '2026-03-01T10:00:00.000Z' });
    const term = { taxonomy: 'category', name: 'Nowe', slug: 'nowe', description: '', parent_id: null, language: 'pl', uuid: 'u-2' };
    await insert('term_links', { post_id: post.id, term_id: await insert('terms', term) });
    for (const name of ['terms', 'archives'] as const) {
      const widget = widgetType(name)!;
      const block = blockTypes().find((item) => item.name === name)!;
      expect(widget.fields.slice(1).map((field) => field.name)).toEqual(block.fields.map((field) => field.name));
      const inside = (html: string) => [...html.matchAll(/<li>(.*?)<\/li>/g)].map((match) => match[1]);
      const shown = inside(await renderBlock(name, { count: true }, null));
      expect(shown.length).toBeGreaterThan(0);
      expect(inside(await widget.render({ taxonomy: 'category', count: true, limit: 20 }, '/'))).toEqual(shown);
    }
    expect(await renderBlock('terms', { taxonomy: 'nieznana' }, null)).not.toContain('<li>');
  });
});

describe('patterns with content of their own in each place', () => {
  beforeEach(freshSite);
  const source =
    '<h2 data-slot="Tytuł">Cena <strong>dziś</strong></h2><p data-slot="Opis" class="size-lg">a<br>b</p>' +
    '<p>Stałe</p><a class="block-button" data-slot="Guzik" href="/a/">Kup</a>' +
    '<figure class="block-image" data-slot="Zdjęcie"><img src="/uploads/a.webp" alt="stare" loading="lazy"><figcaption>Podpis</figcaption></figure>';
  const use = (id: number, words?: unknown) =>
    `<div class="block-dynamic" data-block="pattern" data-attrs="${escapeHtml(JSON.stringify({ id, ...(words ? { words } : {}) }))}"></div>`;
  it('tells which places can be changed', () => {
    expect(slotsOf(source).map(({ slot, kind, text, href, src, alt }) => [slot, kind, text, href, src, alt])).toEqual([
      ['Tytuł', 'text', 'Cena dziś', '', '', ''],
      ['Opis', 'long', 'a\nb', '', '', ''],
      ['Guzik', 'button', 'Kup', '/a/', '', ''],
      ['Zdjęcie', 'image', '', '', '/uploads/a.webp', 'stare'],
    ]);
    expect(slotsOf('<p>x</p>')).toEqual([]);
  });
  it('changes only the content, and never lets code in', () => {
    const plain = source.replace(/ data-slot="[^"]*"/g, '');
    expect(fillSlots(source, [])).toBe(plain);
    expect(fillSlots(source, 'zło')).toBe(plain);
    const html = fillSlots(source, [
      { slot: 'Tytuł', text: '<script>x</script>' },
      { slot: 'Opis', text: 'raz\ndwa' },
      { slot: 'Guzik', text: 'Dalej', href: 'javascript:alert(1)' },
      { slot: 'Zdjęcie', src: '/uploads/b.webp" onerror="x' },
      { slot: 'Inne', text: 'nic' },
    ]);
    expect(html).toContain('<h2>&lt;script&gt;x&lt;/script&gt;</h2><p class="size-lg">raz<br>dwa</p><p>Stałe</p>');
    expect(html).toContain('<a class="block-button" href="/a/">Dalej</a>');
    expect(html).toContain('<img src="/uploads/b.webp&quot; onerror=&quot;x" alt="" loading="lazy"><figcaption>Podpis');
  });
  it('shows it on the page, keeps the rest shared and survives a save', async () => {
    expect(cleanHtml(source)).toContain('<h2 data-slot="Tytuł">');
    expect(cleanHtml('<div data-slot="x">a</div>')).toBe('<div>a</div>');
    const pattern = await savePost({ type: 'pressa__pattern', status: 'publish', title: 'Oferta', content: source });
    const words = [{ slot: 'Tytuł', text: 'Moja > cena' }];
    const page = await savePost({ status: 'publish', title: 'A', content: `${use(pattern.id, words)}${use(pattern.id)}` });
    const html = await contentHtml(page);
    expect(html).toContain('<h2>Moja &gt; cena</h2>');
    expect(html).toContain('<h2>Cena <strong>dziś</strong></h2>');
    expect(html).not.toContain('data-slot');
    await savePost({ content: '<h3 data-slot="Tytuł">Nowy</h3>' }, pattern.id);
    expect(await contentHtml(page)).toContain('<h3>Moja &gt; cena</h3>');
  });
  it('writes the content of places out when a pattern becomes ordinary blocks', async () => {
    const inner = await savePost({ type: 'pressa__pattern', status: 'publish', title: 'W', content: '<p data-slot="X">wzór</p>' });
    const outer = await savePost({
      type: 'pressa__pattern',
      status: 'publish',
      title: 'Z',
      content: `<h2 data-slot="T">T</h2>${use(inner.id, [{ slot: 'X', text: '"id":9 > w środku' }])}`,
    });
    const user = await account('olek', 'author');
    const form = new FormData();
    form.set('id', String(outer.id));
    form.set('words', JSON.stringify([{ slot: 'T', text: 'Mój' }]));
    const send = async () =>
      (await act({ params: { name: 'pattern-text' }, request: { formData: async () => form }, locals: { user } } as any)) as Response;
    expect((await (await send()).json()).html).toBe('<h2>Mój</h2><p>&quot;id&quot;:9 &gt; w środku</p>');
    form.set('words', '{');
    expect((await send()).status).toBe(422);
    form.set('id', '999');
    expect((await send()).status).toBe(404);
  });
  it('counts as content where the layout is locked', () => {
    expect(sameLayout(use(5), use(5, [{ slot: 'T', text: 'x' }]))).toBe(true);
    expect(sameLayout(use(5), use(6))).toBe(false);
  });
  it('remembers only what a place has changed', () => {
    const one = withWords([], 'T', { text: 'a' });
    expect(one).toEqual([{ slot: 'T', text: 'a' }]);
    expect(withWords(one, 'T', { text: '' })).toEqual([]);
    expect(freeName('Tytuł', ['Tytuł', 'Tytuł 2'])).toBe('Tytuł 3');
  });
});

describe('answers of buttons, links and menus', () => {
  it('add nothing but the press when nothing is chosen, and keep to known values', () => {
    expect(stateRules({ look_press: false })).toBe('');
    expect(stateRules({ look_press: false, look_hover_button: 'x}', look_focus: 'red}', look_focus_width: 99 })).toBe('');
    expect(stateRules({})).toMatch(/^@media \(prefers-reduced-motion:no-preference\)\{.*:active/);
  });
  it('follow the choice and keep the words of a button readable', () => {
    const css = stateRules({
      look_hover_color: '#ffe600',
      look_hover_link: 'none',
      look_hover_menu: 'line',
      look_focus: '#c00000',
      look_focus_width: 3,
    });
    expect(css).toMatch(/background:#ffe600;border-color:#ffe600;color:#(?!fff)/);
    expect(css).toContain('.site-nav a:hover{text-decoration:underline');
    expect(css).toContain('outline-color:#c00000;outline-width:3px');
    expect(css.split('{').length).toBe(css.split('}').length);
  });
  it('stand in the look of every theme', async () => {
    const theme = activeTheme('one');
    expect(optionFields(theme).map((field) => field.name)).toContain('look_hover_button');
    expect(await lookHtml({ look_hover_button: 'lift' }, theme)).toContain('translateY(-2px)');
  });
  it('tell a changed value from the start of a field', () => {
    expect(differs('#2145D6', '#2145d6')).toBe(false);
    expect(differs('100', 100)).toBe(false);
    expect(differs('', null)).toBe(false);
    expect(differs(true, false)).toBe(true);
    expect(differs('pill', '')).toBe(true);
    const field = { name: 'a', label: 'a', type: 'number' as const, default: 3 };
    expect([isChanged(field, 3), isChanged(field, undefined), isChanged(field, 5)]).toEqual([false, false, true]);
  });
});

describe('remarks beside blocks', () => {
  const html = (node: Block): string => {
    if (node.type.name === 'image') return `<img src="${node.attrs.src}" alt="${node.attrs.alt}">`;
    if (node.type.name === 'table') return '<table><tr><td>a</td></tr><tr><td>b</td></tr></table>';
    const link = node.firstChild?.marks.find((one) => one.type.name === 'link');
    return `<p>${link ? `<a href="${link.attrs.href}">${node.textContent}</a>` : node.textContent}</p>`;
  };
  const make = (...content: object[]) => schema.nodeFromJSON({ type: 'doc', content });
  const words = (text: string, more: object = {}) => ({ content: [{ type: 'text', text, ...more }] });
  const ids = (doc: Block) =>
    faultsOf(doc, html).map(({ pos, checks }) => [doc.nodeAt(pos)!.type.name, checks.map((check) => check.id).join()]);
  it('stand at the block with the fault and say nothing about good ones', () => {
    const doc = make(
      { type: 'heading', attrs: { level: 2 }, ...words('Oferta') },
      { type: 'paragraph', ...words('Dobre zdanie.') },
      { type: 'heading', attrs: { level: 4 }, ...words('Cennik') },
      { type: 'heading', attrs: { level: 4 }, ...words('Dostawa') },
      { type: 'image', attrs: { src: '/a.webp', alt: '' } },
      { type: 'group', content: [{ type: 'paragraph', ...words('tutaj', { marks: [{ type: 'link', attrs: { href: '/a' } }] }) }] },
      { type: 'paragraph', ...words('słowo '.repeat(151).trim()) },
    );
    expect(ids(doc)).toEqual([
      ['heading', 'a11y-heading-skip'],
      ['image', 'a11y-alt-none'],
      ['paragraph', 'a11y-link-vague'],
      ['paragraph', 'paragraphs-long'],
    ]);
    expect(faultsOf(doc, html)[0].checks[0].values).toEqual({ example: 'Cennik', level: 4, wanted: 3 });
  });
  it('leave an empty text and code alone', () => {
    expect(ids(make({ type: 'paragraph' }))).toEqual([]);
    expect(ids(make({ type: 'codeBlock', ...words('<img src="a">') }))).toEqual([]);
  });
});
