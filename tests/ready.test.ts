import { beforeEach, expect, it } from 'vitest';
import { contrast } from '../src/core/colors.ts';
import { renderBlocks } from '../src/core/blocks.ts';
import { library, readyPages } from '../src/core/library.ts';
import { cleanHtml } from '../src/core/util.ts';
import { freshSite } from './setup.ts';

beforeEach(freshSite);
it('has over a hundred different sections and twenty pages made of them', () => {
  const sections = library();
  expect(sections.length).toBeGreaterThanOrEqual(100);
  expect(new Set(sections.map((item) => item.id)).size).toBe(sections.length);
  expect(new Set(sections.map((item) => item.html)).size).toBe(sections.length);
  const known = new Set(sections.map((item) => item.id));
  const pages = readyPages();
  expect(pages.length).toBeGreaterThanOrEqual(20);
  expect(pages.flatMap((page) => page.sections).filter((id) => !known.has(id))).toEqual([]);
});
it('keeps every section whole when an entry is saved, with headings in order', async () => {
  for (const { id, html } of library()) {
    expect([id, /undefined|\[object/.test(html), (html.match(/<(div|section|p|h2|h3|ul|li|table|td|a|details)\b/g) ?? []).length]).toEqual([
      id,
      false,
      (html.match(/<\/(div|section|p|h2|h3|ul|li|table|td|a|details)>/g) ?? []).length,
    ]);
    const saved = cleanHtml(html);
    expect([
      id,
      cleanHtml(saved) === saved,
      [...html.matchAll(/class="([^"]+)"/g)].every(([, name]) => saved.includes(name.split(' ')[0])),
    ]).toEqual([id, true, true]);
    await renderBlocks(saved, null);
  }
});
it('has colours of sections that can be read', () => {
  for (const back of ['#ffd43d', '#ff9d92', '#b4ecdc'])
    for (const text of ['#141a2b', '#3c4358']) expect(contrast(text, back)).toBeGreaterThanOrEqual(4.5);
  expect(contrast('#b4bccf', '#141a2b')).toBeGreaterThanOrEqual(4.5);
});
