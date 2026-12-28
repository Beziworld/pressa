/**
 * Support for a site installed in a subfolder, such as example.com/blog. The hosting entry
 * point removes the folder from incoming addresses and names it in a request header, so routes,
 * stored content and links stay free of it; pages leave with the folder added to their links.
 */
export const BASE_HEADER = 'x-pressa-base';
const VALID = /^(\/[\w.~-]+)+$/;

/** The folder the site lives in, without a trailing slash, or an empty string at the root. */
export function requestBase(request: Request): string {
  const value = request.headers.get(BASE_HEADER) ?? '';
  return VALID.test(value) ? value : '';
}

/** Adds the folder to a root-relative address that does not carry it yet. */
export function withBase(base: string, address: string): string {
  if (!base || !address.startsWith('/') || address.startsWith('//')) return address;
  const path = address.split(/[?#]/)[0];
  return path === base || path.startsWith(`${base}/`) ? address : base + address;
}

/** Moves every root-relative link, source, form target and style address of a page into the folder. */
export function rebaseHtml(html: string, base: string): string {
  if (!base) return html;
  const one = (address: string): string => withBase(base, address);
  return html
    .replace(/<html\b(?![^>]*\sdata-base=)/i, `<html data-base="${base}"`)
    .replace(
      /(\s(?:href|src|action|formaction|poster|data-[\w-]+)\s*=\s*)(["'])(\/(?!\/)[^"']*)\2/gi,
      (_, name: string, quote: string, address: string) => `${name}${quote}${one(address)}${quote}`,
    )
    .replace(
      /(\s(?:srcset|imagesrcset)\s*=\s*)(["'])([^"']*)\2/gi,
      (_, name: string, quote: string, list: string) =>
        `${name}${quote}${list
          .split(',')
          .map((part) => part.replace(/^(\s*)(\S+)/, (__, space: string, address: string) => space + one(address)))
          .join(',')}${quote}`,
    )
    .replace(/url\((["']?)(\/(?!\/)[^"')]*)\1\)/g, (_, quote: string, address: string) => `url(${quote}${one(address)}${quote})`);
}
