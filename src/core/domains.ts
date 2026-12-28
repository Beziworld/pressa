import { mainLanguage, siteLanguages, splitPath } from './i18n.ts';
import { option, siteAddress } from './options.ts';

/**
 * A domain of its own for a language, such as example.de next to example.com/en/. Inside, every
 * address keeps the prefix of its language; only at the door a request loses its domain and a
 * finished page gets it back.
 */
export function domainOf(code: string): string {
  const value = option('language_domains')?.[code];
  if (!value || code === mainLanguage() || !siteLanguages().includes(code) || !URL.canParse(value)) return '';
  const { origin } = new URL(value);
  // A site in a subfolder has one address, and the main domain cannot belong to another language.
  return origin === new URL(siteAddress()).origin || new URL(siteAddress()).pathname !== '/' ? '' : origin;
}
export const hasDomains = (): boolean => siteLanguages().some((code) => !!domainOf(code));
export const languageOfHost = (host: string | null): string =>
  host
    ? (siteLanguages().find((code) => {
        const domain = domainOf(code);
        return !!domain && new URL(domain).host === host.toLowerCase();
      }) ?? '')
    : '';
/** Addresses that belong to no language. */
const SHARED = /^\/(uploads|_astro|_image|pressa|api|admin|favicon\.|plugins)(\/|$|[^/]*$)/;
export const isShared = (path: string): boolean => SHARED.test(path);
/** The address inside the application for one on the domain of a language. */
export const inward = (path: string, code: string): string =>
  isShared(path) || /^\/[^/]+\.(xml|txt)$/.test(path) ? path : `/${code}${path}`;

/** Address of a page as visitors of a domain should see it: short on its own domain and whole when it leads to another one. */
export function outward(address: string, here: string): string {
  if (!address.startsWith('/') || address.startsWith('//')) return address;
  const [path] = address.split(/[?#]/);
  if (isShared(path)) return address;
  const { language } = splitPath(path);
  const domain = domainOf(language);
  const inner = domain ? address.slice(language.length + 1) || '/' : address;
  const fixed = inner.startsWith('/') ? inner : `/${inner}`;
  if (language === here || (!here && !domain)) return fixed;
  return `${domain || siteAddress()}${fixed}`;
}
const escaped = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole addresses of pages, as in data for search engines, feeds and maps of the site. */
export function wholeAddresses(body: string): string {
  let result = body;
  for (const code of siteLanguages()) {
    const domain = domainOf(code);
    if (domain) result = result.replace(new RegExp(`${escaped(siteAddress())}/${code}(?=[/"'<\\s?#]|$)`, 'g'), domain);
  }
  return result;
}
export function outwardHtml(html: string, here: string): string {
  return wholeAddresses(html).replace(
    /(\s(?:href|action|formaction)\s*=\s*)(["'])(\/(?!\/)[^"']*)\2/gi,
    (_, name: string, quote: string, address: string) => `${name}${quote}${outward(address, here)}${quote}`,
  );
}
/** A map of the site holds the addresses of the domain it is read from. */
export function ownMap(xml: string, here: string): string {
  const origin = (here && domainOf(here)) || siteAddress();
  return wholeAddresses(xml)
    .replace(/<url><loc>([^<]*)<\/loc>[\s\S]*?<\/url>\n?/g, (whole, address: string) =>
      address === origin || address.startsWith(`${origin}/`) ? whole : '',
    )
    .replace(/<sitemap><loc>[^<]*(\/sitemap-\d+\.xml)<\/loc>/g, (_, path: string) => `<sitemap><loc>${origin}${path}</loc>`);
}
