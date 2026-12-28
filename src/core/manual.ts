import { marked } from 'marked';
import { language } from './i18n.ts';
import { escapeHtml } from './util.ts';

/**
 * The manual that comes with the application, so it always speaks about the version at hand and
 * opens without the internet. Each chapter is a file of the same name in every language.
 */
export interface Chapter {
  slug: string;
  title: string;
  text: string;
  html: string;
  /** Headings of the second level with the places they lead to. */ parts: { id: string; title: string }[];
}
const files: Record<string, string> = import.meta.env
  ? import.meta.glob<string>('/manual/*/*.md', { query: '?raw', import: 'default', eager: true })
  : {};
const ready = new Map<string, Chapter[]>();
const plain = (text: string): string =>
  text
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
export function readChapter(slug: string, source: string): Chapter {
  const title = /^# (.+)$/m.exec(source)?.[1].trim() ?? slug;
  const parts: Chapter['parts'] = [];
  const html = String(marked.parse(source.replace(/^# .+$/m, ''), { async: false })).replace(
    /<h2>([\s\S]*?)<\/h2>/g,
    (_, inner: string) => {
      const id = `part-${parts.length + 1}`;
      parts.push({ id, title: plain(inner) });
      return `<h2 id="${id}">${inner}</h2>`;
    },
  );
  return { slug, title, text: plain(html).replace(/\s+/g, ' ').trim(), html, parts };
}
/** Chapters in the language of the reader, or in English where that one has none. */
export function chapters(code = language()): Chapter[] {
  if (!ready.has(code)) {
    const list = Object.entries(files)
      .filter(([file]) => file.startsWith(`/manual/${code}/`))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([file, source]) => readChapter(/\/\d+-([\w-]+)\.md$/.exec(file)![1], source));
    if (!list.length && code !== 'en') return chapters('en');
    ready.set(code, list);
  }
  return ready.get(code)!;
}
const fold = (text: string): string => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/ß/g, 'ss');
export interface Hit {
  chapter: Chapter;
  html: string;
}
/** Chapters that hold every word, those with a word in a heading first, each with a passage around it. */
export function searchManual(question: string, list = chapters()): Hit[] {
  const words = fold(question)
    .split(/\s+/)
    .filter((word) => word.length > 1)
    .slice(0, 8);
  if (!words.length) return [];
  return list
    .map((chapter) => {
      const [text, heads] = [fold(chapter.text), fold([chapter.title, ...chapter.parts.map((part) => part.title)].join(' '))];
      if (!words.every((word) => text.includes(word) || heads.includes(word))) return null;
      // The passage in which most of the words stand together says the most.
      const places = words.flatMap((word) => {
        const found: number[] = [];
        for (let place = text.indexOf(word); place >= 0 && found.length < 50; place = text.indexOf(word, place + 1)) found.push(place);
        return found;
      });
      const near = (place: number): number => words.filter((word) => text.slice(place, place + 160).includes(word)).length;
      const at = Math.max(0, (places.sort((a, b) => near(b) - near(a) || a - b)[0] ?? 0) - 60);
      // Folding keeps the length of Polish and most German letters, so the place is right or a little off.
      const passage = chapter.text.slice(at, at + 220);
      return { chapter, html: `${at ? '… ' : ''}${escapeHtml(passage)} …`, score: words.filter((word) => heads.includes(word)).length };
    })
    .filter((hit) => hit !== null)
    .sort((a, b) => b.score - a.score);
}
/** The chapter that speaks about a screen, for the help beside it. */
export const chapterFor = (path: string, list = chapters()): Chapter | undefined =>
  list
    .filter((chapter) => chapter.html.includes(`href="${path}"`))
    .sort((a, b) => Number(a.slug === 'start') - Number(b.slug === 'start'))[0];
