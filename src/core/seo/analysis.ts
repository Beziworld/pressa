import { fold, hasJoin, isPassive, knows, meaning, sameWord, syllables, words } from './words.ts';

/**
 * Judges an entry the way an editor would before publishing: whether people will find it and
 * whether they will read it. Everything comes in as text, so the editor runs it on every change
 * and the server on every save, with the same result.
 */
export type Grade = 'good' | 'ok' | 'bad' | 'info';
/** `id` names the text shown to people and `values` fill it in. */
export interface Check {
  id: string;
  grade: Grade;
  values?: Record<string, string | number>;
}
export interface Subject {
  title: string;
  description: string;
  slug: string;
  html: string;
  language: string;
  phrase: string;
  synonyms?: string[];
  related?: string[];
  cornerstone?: boolean;
  host?: string;
  usedIn?: number;
}
export interface Phrase {
  phrase: string;
  checks: Check[];
  score: number;
}
export interface Result {
  seo: Check[];
  reading: Check[];
  related: Phrase[];
  seoScore: number;
  readingScore: number;
  words: number;
  minutes: number;
}

export const TITLE_WIDTH = 580;
export const DESCRIPTION = [120, 156] as const;
/** Width of a title in search results, in pixels, from average widths of letters in Arial 20 px. */
export function titleWidth(text: string): number {
  let width = 0;
  for (const letter of text)
    width += /[ijlI.,:;'|!]/.test(letter)
      ? 5
      : /[frt()\-\s]/.test(letter)
        ? 6.6
        : /[mwMW]/.test(letter)
          ? 16.5
          : /\p{Lu}/u.test(letter)
            ? 13.8
            : 10.8;
  return Math.round(width);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
const decode = (text: string): string =>
  text.replace(
    /&(#?\w+);/g,
    (whole, name: string) => ENTITIES[name] ?? (/^#\d+$/.test(name) ? String.fromCodePoint(Number(name.slice(1))) : whole),
  );
const strip = (html: string): string =>
  decode(html.replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
const attribute = (tag: string, name: string): string => decode(tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '');

interface Parts {
  blocks: { tag: string; text: string }[];
  links: { href: string; text: string }[];
  images: string[];
}
function read(html: string): Parts {
  const clean = html.replace(/<(pre|script|style)\b[\s\S]*?<\/\1>/g, '').replace(/\[[^\]\s][^\]]*\]/g, '');
  return {
    blocks: [
      ...clean.matchAll(/<(h[1-6]|p|li|summary|td|th|figcaption)\b[^>]*>([\s\S]*?)(?=<\/\1>|<(?:h[1-6]|p|ul|ol|li|table|div|section)\b)/g),
    ]
      .map(([, tag, body]) => ({ tag, text: strip(body) }))
      .filter((block) => block.text),
    links: [...clean.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
      .map(([, tag, body]) => ({ href: attribute(` ${tag}`, 'href'), text: strip(body) }))
      .filter((link) => link.href && !link.href.startsWith('#')),
    images: [...clean.matchAll(/<img\b[^>]*>/g)].map(([tag]) => attribute(tag, 'alt')),
  };
}
/** Sentences end with a mark followed by a capital letter, so abbreviations and numbers do not cut them. */
const sentencesOf = (text: string): string[] =>
  text
    .split(/(?<=[.!?…]["”')]?)\s+(?=["„“'(]?[\p{Lu}\p{N}])/u)
    .map((item) => item.trim())
    .filter((item) => words(item).length);

/** Counts places where a phrase occurs: every word that matters has a form of its own in the same sentence. A phrase in quotes must occur as it is. */
function finder(phrase: string, synonyms: string[], code: string): (text: string) => number {
  const variants = [phrase, ...synonyms]
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const exact = item.match(/^["„”](.+)["”]$/)?.[1];
      if (exact) {
        const wanted = words(fold(exact)).join(' ');
        return (text: string): number => ` ${words(fold(text)).join(' ')} `.split(` ${wanted} `).length - 1;
      }
      const wanted = meaning(item, code);
      return (text: string): number =>
        sentencesOf(text).reduce((sum, sentence) => {
          const found = words(fold(sentence));
          return sum + (wanted.length ? Math.min(...wanted.map((word) => found.filter((other) => sameWord(word, other, code)).length)) : 0);
        }, 0);
    });
  return (text) => variants.reduce((sum, count) => sum + count(text), 0);
}

const POINTS: Record<Grade, number> = { good: 9, ok: 6, bad: 3, info: 0 };
const score = (checks: Check[]): number => {
  const counted = checks.filter((check) => check.grade !== 'info');
  return counted.length ? Math.round((counted.reduce((sum, check) => sum + POINTS[check.grade], 0) / (counted.length * 9)) * 100) : 0;
};
export const gradeOf = (value: number): Grade => (value > 70 ? 'good' : value > 40 ? 'ok' : value > 0 ? 'bad' : 'info');

function phraseChecks(subject: Subject, phrase: string, synonyms: string[], parts: Parts, total: number): Check[] {
  const count = finder(phrase, synonyms, subject.language);
  const body = parts.blocks.filter((block) => !/^h[1-6]$/.test(block.tag));
  const heads = parts.blocks.filter((block) => /^h[2-3]$/.test(block.tag));
  const found = parts.blocks.reduce((sum, block) => sum + count(block.text), 0);
  const density = total ? (found / total) * 100 * Math.max(1, meaning(phrase, subject.language).length * 0.7) : 0;
  // In a few sentences every use looks like a lot, so repetition counts from a longer text on.
  const many = density > 3.5 && found > 3 && total >= 100;
  const inTitle = count(subject.title) > 0;
  const start =
    inTitle &&
    count(
      words(subject.title)
        .slice(0, meaning(phrase, subject.language).length + 2)
        .join(' '),
    ) > 0;
  const checks: Check[] = [
    { id: inTitle ? (start ? 'title-start' : 'title-late') : 'title-none', grade: inTitle ? (start ? 'good' : 'ok') : 'bad' },
    { id: count(subject.description) ? 'description-yes' : 'description-no', grade: count(subject.description) ? 'good' : 'bad' },
    { id: count(body[0]?.text ?? '') ? 'intro-yes' : 'intro-no', grade: count(body[0]?.text ?? '') ? 'good' : 'bad' },
    found
      ? {
          id: many ? 'density-high' : density < 0.4 ? 'density-low' : 'density-good',
          grade: many ? 'bad' : density < 0.4 ? 'ok' : 'good',
          values: { found },
        }
      : { id: 'density-none', grade: 'bad' },
  ];
  const slug = subject.slug.replace(/-/g, ' ');
  checks.push({ id: count(slug) ? 'slug-yes' : 'slug-no', grade: count(slug) ? 'good' : 'ok' });
  if (heads.length) {
    const share = heads.filter((head) => count(head.text)).length / heads.length;
    checks.push(
      share === 0
        ? { id: 'heads-none', grade: 'bad' }
        : share > 0.75 && heads.length > 2
          ? { id: 'heads-many', grade: 'ok' }
          : { id: 'heads-good', grade: 'good' },
    );
  }
  if (parts.images.length)
    checks.push({
      id: parts.images.some((alt) => count(alt)) ? 'alt-yes' : 'alt-no',
      grade: parts.images.some((alt) => count(alt)) ? 'good' : 'ok',
    });
  if (total >= 300 && found > 1) {
    const size = Math.ceil(parts.blocks.length / 3);
    const thirds = [0, 1, 2].map((index) => parts.blocks.slice(index * size, (index + 1) * size).some((block) => count(block.text)));
    const spread = thirds.filter(Boolean).length;
    checks.push({ id: spread === 3 ? 'spread-good' : 'spread-poor', grade: spread === 3 ? 'good' : spread === 2 ? 'ok' : 'bad' });
  }
  if (parts.links.some((link) => fold(link.text) === fold(phrase))) checks.push({ id: 'link-competes', grade: 'bad' });
  return checks;
}

export function analyse(subject: Subject): Result {
  const code = subject.language;
  const parts = read(subject.html);
  const text = parts.blocks.map((block) => block.text);
  const total = text.reduce((sum, block) => sum + words(block).length, 0);
  const phrase = subject.phrase.trim();
  const seo: Check[] = [];
  if (!phrase) seo.push({ id: 'phrase-none', grade: 'bad' });
  else {
    const size = meaning(phrase, code).length;
    seo.push(
      size > 6 ? { id: 'phrase-long', grade: 'bad' } : size > 4 ? { id: 'phrase-long', grade: 'ok' } : { id: 'phrase-good', grade: 'good' },
    );
    if (subject.usedIn) seo.push({ id: 'phrase-used', grade: subject.usedIn > 1 ? 'bad' : 'ok', values: { count: subject.usedIn } });
    seo.push(...phraseChecks(subject, phrase, subject.synonyms ?? [], parts, total));
  }
  const width = titleWidth(subject.title);
  seo.push(
    !subject.title
      ? { id: 'title-empty', grade: 'bad' }
      : width > TITLE_WIDTH
        ? { id: 'title-wide', grade: 'ok' }
        : width < 220
          ? { id: 'title-short', grade: 'ok' }
          : { id: 'title-fits', grade: 'good' },
  );
  const length = subject.description.length;
  seo.push(
    !length
      ? { id: 'description-empty', grade: 'bad' }
      : length > DESCRIPTION[1]
        ? { id: 'description-long', grade: 'ok', values: { length } }
        : length < DESCRIPTION[0]
          ? { id: 'description-short', grade: 'ok', values: { length } }
          : { id: 'description-fits', grade: 'good' },
  );
  const wanted = subject.cornerstone ? 900 : 300;
  seo.push({
    id: total >= wanted ? 'length-good' : 'length-short',
    grade: total >= wanted ? 'good' : total >= wanted * 0.66 ? 'ok' : 'bad',
    values: { words: total, wanted },
  });
  const outside = (href: string): boolean => /^https?:\/\//.test(href) && href.split('/')[2] !== subject.host;
  const inner = parts.links.filter((link) => !outside(link.href) && !/^(mailto|tel):/.test(link.href)).length;
  seo.push(
    { id: inner ? 'inner-yes' : 'inner-no', grade: inner ? 'good' : 'bad' },
    {
      id: parts.links.some((link) => outside(link.href)) ? 'outer-yes' : 'outer-no',
      grade: parts.links.some((link) => outside(link.href)) ? 'good' : 'ok',
    },
  );
  if (!parts.images.length) seo.push({ id: 'images-no', grade: 'ok' });
  if (parts.blocks.some((block) => block.tag === 'h1')) seo.push({ id: 'h1-in-text', grade: 'ok' });

  const reading = readingChecks(parts, total, code);
  const related = (subject.related ?? [])
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 5)
    .map((item): Phrase => {
      const checks = phraseChecks(subject, item, [], parts, total);
      return { phrase: item, checks, score: score(checks) };
    });
  return {
    seo,
    reading,
    related,
    seoScore: phrase || total ? score(seo) : 0,
    readingScore: total ? score(reading) : 0,
    words: total,
    minutes: Math.max(1, Math.round(total / 200)),
  };
}

function readingChecks(parts: Parts, total: number, code: string): Check[] {
  const paragraphs = parts.blocks.filter((block) => block.tag === 'p').map((block) => block.text);
  const sentences = parts.blocks.filter((block) => block.tag === 'p' || block.tag === 'li').flatMap((block) => sentencesOf(block.text));
  if (total < 50 || !sentences.length) return [{ id: 'reading-little', grade: 'info' }];
  const share = (items: unknown[]): number => Math.round((items.length / sentences.length) * 100);
  const step = (value: number, good: number, ok: number): Grade => (value <= good ? 'good' : value <= ok ? 'ok' : 'bad');
  const checks: Check[] = [];
  const long = share(sentences.filter((sentence) => words(sentence).length > 20));
  checks.push({ id: long > 25 ? 'sentences-long' : 'sentences-good', grade: step(long, 25, 30), values: { share: long } });
  const heavy = paragraphs.filter((text) => words(text).length > 150).length;
  checks.push({
    id: heavy ? 'paragraphs-long' : 'paragraphs-good',
    grade: heavy ? (heavy > 1 ? 'bad' : 'ok') : 'good',
    values: { count: heavy },
  });
  let run = 0;
  let longest = 0;
  for (const block of parts.blocks) {
    run = /^h[1-6]$/.test(block.tag) ? 0 : run + words(block.text).length;
    longest = Math.max(longest, run);
  }
  if (total > 300 || parts.blocks.some((block) => /^h[2-6]$/.test(block.tag)))
    checks.push({ id: longest > 300 ? 'heads-rare' : 'heads-often', grade: longest > 350 ? 'bad' : longest > 300 ? 'ok' : 'good' });
  let same = 1;
  let repeated = 1;
  let first = '';
  for (const sentence of sentences) {
    const word = fold(words(sentence)[0]);
    same = word === first ? same + 1 : 1;
    first = word;
    repeated = Math.max(repeated, same);
  }
  checks.push({ id: repeated > 2 ? 'starts-same' : 'starts-varied', grade: repeated > 2 ? 'bad' : 'good', values: { count: repeated } });
  if (knows(code)) {
    if (total > 150) {
      const joined = share(sentences.filter((sentence) => hasJoin(sentence, code)));
      checks.push({
        id: joined < 30 ? 'joins-few' : 'joins-good',
        grade: joined >= 30 ? 'good' : joined >= 20 ? 'ok' : 'bad',
        values: { share: joined },
      });
    }
    const passive = share(sentences.filter((sentence) => isPassive(sentence, code)));
    checks.push({ id: passive > 10 ? 'passive-much' : 'passive-good', grade: step(passive, 10, 15), values: { share: passive } });
  }
  // Index of the years of school a text asks for: long sentences and words of four syllables or more raise it.
  const all = sentences.flatMap(words);
  const hard = all.filter((word) => syllables(word, code) >= (['en', 'fr'].includes(code) ? 3 : 4)).length;
  const fog = Math.round(0.4 * (all.length / sentences.length + (hard / all.length) * 100));
  checks.push({
    id: fog <= 9 ? 'fog-easy' : fog <= 13 ? 'fog-medium' : 'fog-hard',
    grade: fog <= 11 ? 'good' : fog <= 15 ? 'ok' : 'bad',
    values: { fog },
  });
  return checks;
}
