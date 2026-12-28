import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chapterFor, chapters, readChapter, searchManual } from '../src/core/manual.ts';

const LANGUAGES = ['pl', 'en', 'de'];
const names = readdirSync('manual/pl').sort();
const read = (code: string, name: string): string => readFileSync(`manual/${code}/${name}`, 'utf8');
const links = (text: string): string[] => [...text.matchAll(/\]\((\/admin[^)]*)\)/g)].map((match) => match[1]);
const texts = (code: string): Record<string, string> => JSON.parse(readFileSync(`src/lang/${code}.json`, 'utf8'));

describe('the manual', () => {
  it('says the same in every language', () => {
    for (const code of LANGUAGES) expect(readdirSync(`manual/${code}`).sort(), code).toEqual(names);
    const shape = (text: string) => ({
      heads: text.match(/^#+ /gm)?.length,
      points: text.match(/^(-|\d\.) /gm)?.length ?? 0,
      links: links(text),
      codes: [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]),
    });
    for (const name of names)
      for (const code of ['en', 'de']) expect(shape(read(code, name)), `${code}/${name}`).toEqual(shape(read('pl', name)));
  });
  it('speaks about every screen of the menu and every plugin', () => {
    const whole = names.map((name) => read('pl', name)).join('\n');
    const screens = [
      ...new Set([...readFileSync('src/admin/nav.ts', 'utf8').matchAll(/url: '(\/admin\/[^'$]+)'/g)].map((match) => match[1])),
    ];
    expect(screens.length).toBeGreaterThan(35);
    expect(screens.filter((screen) => !links(whole).includes(screen))).toEqual([]);
    const plugins = readdirSync('plugins').filter((name) => existsSync(`plugins/${name}/plugin.ts`));
    expect(plugins.filter((name) => !whole.includes(`(\`${name}\`)`))).toEqual([]);
  });
  it('leads only to screens that exist', () => {
    const exists = (url: string): boolean => {
      const path = `src/pages${url.replace(/#.*/, '')}`;
      return (
        ['.astro', '/index.astro'].some((end) => existsSync(path + end)) ||
        /^\/admin\/(settings|seo)\/[a-z]+$/.test(url) ||
        url === '/admin'
      );
    };
    for (const name of names) for (const url of links(read('pl', name))) expect(exists(url), `${name}: ${url}`).toBe(true);
  });
  it('calls plugins by the names people see', () => {
    for (const code of LANGUAGES)
      for (const slug of readdirSync('plugins').filter((name) => existsSync(`plugins/${name}/plugin.ts`))) {
        const name = new RegExp(`slug: '${slug}'[\\s\\S]{0,80}?name: '([^']+)'`).exec(
          readFileSync(`plugins/${slug}/plugin.ts`, 'utf8'),
        )![1];
        expect(read(code, '09-plugins.md'), `${code}: ${slug}`).toContain(`${code === 'pl' ? name : texts(code)[name]} (\`${slug}\`)`);
      }
  });
  it('is found by the words of people, also without Polish letters', () => {
    const list = chapters('pl');
    expect(list).toHaveLength(names.length);
    expect(searchManual('zapomniane haslo', list)[0].chapter.slug).toBe('trouble');
    expect(searchManual('klient zapłacił', list)[0].html).toMatch(/Klient zapłacił/);
    expect(searchManual('kopie zapasowe', list)[0].chapter.slug).toBe('safety');
    expect(searchManual('Barrierefreiheit', chapters('de'))[0].chapter.slug).toBe('found');
    expect([searchManual('xyzzy', list), searchManual('', list), searchManual('<script>', list)]).toEqual([[], [], []]);
    expect(chapters('uk')[0].title).toBe('First steps');
    expect([chapterFor('/admin/speed', list)?.slug, chapterFor('/admin/nowhere', list)]).toEqual(['found', undefined]);
  });
  it('gives each part a place and lets no text act as code', () => {
    const chapter = readChapter('x', '# Title\n\n## One & two\n\nText\n\n## Three');
    expect([chapter.title, chapter.parts]).toEqual([
      'Title',
      [
        { id: 'part-1', title: 'One & two' },
        { id: 'part-2', title: 'Three' },
      ],
    ]);
    expect(searchManual('text', [readChapter('y', '# A\n\nSome &lt;b&gt; text')])[0].html).toContain('&lt;b&gt;');
  });
});
