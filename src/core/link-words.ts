/**
 * What a link may say about itself to search engines. The list is short on purpose: other words of
 * `rel` either change how the page is opened or mean nothing on a link in a text.
 */
export const LINK_WORDS = ['nofollow', 'sponsored', 'ugc'] as const;
export const relWords = (value: unknown): string => {
  const words = String(value ?? '')
    .toLowerCase()
    .split(/\s+/);
  return LINK_WORDS.filter((word) => words.includes(word)).join(' ');
};
/** Attributes of a link besides its address. */
export const linkManner = ({ blank, rel }: { blank?: unknown; rel?: unknown }): Record<string, string> => ({
  ...(blank ? { target: '_blank' } : {}),
  ...(relWords(rel) ? { rel: relWords(rel) } : {}),
});
