import { LINK_WORDS, relWords } from '@/core/link-words';

/** The words of `rel` after one of them has been turned on or off. */
export const withWord = (rel: string, word: (typeof LINK_WORDS)[number], on: boolean): string =>
  relWords(on ? `${rel} ${word}` : rel.replace(new RegExp(`\\b${word}\\b`), ''));
