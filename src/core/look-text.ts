/** Text that stands between apostrophes in a style sheet. */
export const escapeCss = (text: string): string => text.replace(/[^\p{L}\p{N} ._,-]/gu, '');
