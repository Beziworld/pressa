import { beforeAll, describe, expect, it } from 'vitest';
import { closestTo, wordsOfAddress } from '../src/core/closest.ts';
import { lookHtml } from '../src/core/look.ts';
import { openLine, safeCss } from '../src/core/own-css.ts';
import { savePost } from '../src/core/posts.ts';
import { activeTheme, lookVersions, restoreLook, saveLook, themeOptions } from '../src/core/themes.ts';

describe('own styles', () => {
  it('stand in their own element and cannot end it', async () => {
    const html = await lookHtml({ look_css: 'p{color:red}</style><script>x()</script>' }, activeTheme('one'));
    expect(html).toContain('<style id="look-own">p{color:red}');
    expect(html).not.toContain('</style><script>x()');
    expect(safeCss('@media (width < 600px){a>b{top:0}}')).toBe('@media (width < 600px){a>b{top:0}}');
  });
  it('point to a line without a pair', () => {
    expect(openLine('a{color:red}\n/* } */\nb{content:"}"}')).toBeNull();
    expect(openLine('a{}\nb{color:red\n')).toBe(2);
    expect(openLine('a{}\n}')).toBe(2);
    expect(openLine('a{}\n/* no end')).toBe(2);
    expect(openLine(`a{}\n\nb{content:'x\n}`)).toBe(3);
  });
  it('come back with an earlier version and have a limit', async () => {
    await saveLook('one', { look_css: 'a{top:1px}' }, 'Ola');
    await saveLook('one', { look_css: 'a{top:2px}' }, 'Ola');
    await restoreLook('one', lookVersions('one')[0].at, 'Ola');
    expect(themeOptions(undefined, activeTheme('one')).look_css).toBe('a{top:1px}');
    await expect(saveLook('one', { look_css: 'a'.repeat(50_001) }, 'Ola')).rejects.toThrow('za długi');
  });
});

describe('an address that leads nowhere', () => {
  beforeAll(async () => {
    for (const title of ['Naprawa rowerów miejskich', 'Cennik serwisu', 'Kontakt z warsztatem'])
      await savePost({ type: 'post', status: 'publish', title, content: `<p>${title}</p>` });
    await savePost({ type: 'post', status: 'draft', title: 'Naprawa szkic', content: '' });
  });

  it('gives words only for an address of a page', () => {
    expect(wordsOfAddress('/blog/naprawa-rowerow-2024/')).toEqual(['naprawa', 'rowerow']);
    expect(wordsOfAddress('/wp-login.php')).toEqual([]);
    expect(wordsOfAddress('/a/%E0%A4%A')).toEqual([]);
  });
  it('finds the same ending, a slip and one good word', async () => {
    const titles = async (path: string): Promise<string[]> => (await closestTo(path)).map((post) => post.title);
    expect(await titles('/stary/blog/cennik-serwisu')).toEqual(['Cennik serwisu']);
    expect(await titles('/naprawa')).toEqual(['Naprawa rowerów miejskich']);
    expect(await titles('/kontkat-z-warsztatem')).toContain('Kontakt z warsztatem');
    expect(await titles('/zupelnie-inne')).toEqual([]);
  });
});
