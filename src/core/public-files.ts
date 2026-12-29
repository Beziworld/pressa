import { siteLanguages, t } from './i18n.ts';
import { option, siteAddress } from './options.ts';

/**
 * Two short files other programs look for in fixed places: `ads.txt`, which names the companies
 * that may sell the advertising space of the site, and `security.txt` (RFC 9116), which tells
 * people who have found a hole whom to write to. Both exist only when the owner has filled them in.
 */
const LONGEST = 200_000;
const DOMAIN = /^(?=.{1,253}$)([a-z\d]([a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]{0,61}[a-z\d]$/i;
const VARIABLE = /^(contact|subdomain|inventorypartnerdomain|ownerdomain|managerdomain)\s*=\s*\S/i;

const linesOf = (value: string): string[] => value.replace(/^\uFEFF/, '').split(/\r?\n/);
/** Number of the first line of ads.txt that no program would understand, or 0. */
export function wrongAdsLine(value: string): number {
  return (
    linesOf(value).findIndex((line) => {
      const said = line.replace(/#.*$/, '').trim();
      if (!said || VARIABLE.test(said)) return false;
      const [domain, account, kind, ...rest] = said
        .split(';')[0]
        .split(',')
        .map((part) => part.trim());
      return !DOMAIN.test(domain) || !account || !/^(direct|reseller)$/i.test(kind ?? '') || rest.length > 1;
    }) + 1
  );
}

/** A way to reach somebody in the form the standard asks for: a bare e-mail or phone number gets its scheme. Empty when it is none of these. */
export function contactOf(value: string): string {
  const said = value.trim();
  if (/^(mailto:)?[^\s@:<>]+@[^\s@:<>]+\.[^\s@:<>]+$/i.test(said)) return `mailto:${said.replace(/^mailto:/i, '')}`;
  if (/^(tel:)?\+?\d[\d\s().-]{4,30}$/i.test(said)) return `tel:${said.replace(/^tel:/i, '').replace(/[^\d+]/g, '')}`;
  return isSafeAddress(said) ? said : '';
}
/** Addresses in security.txt have to lead through an encrypted connection. */
const isSafeAddress = (value: string): boolean => /^https:\/\/\S+$/i.test(value) && URL.canParse(value);
const contacts = (value: string): string[] =>
  linesOf(value)
    .map((line) => line.trim())
    .filter(Boolean);

const ADDRESSES = ['security_policy', 'security_thanks', 'security_key'] as const;
/** Refuses files that programs would reject. Settings that are not being changed count with their present values. */
export function checkPublicFiles(data: Record<string, any>): void {
  const { ads_txt: ads } = data;
  if (typeof ads === 'string') {
    if (ads.length > LONGEST) throw new Error('Plik ads.txt jest za długi.');
    const wrong = wrongAdsLine(ads);
    if (wrong)
      throw new Error(
        t('Wiersz {number} pliku ads.txt ma zły zapis. Poprawny: domena, identyfikator, DIRECT albo RESELLER.', { number: wrong }),
      );
  }
  if (!Object.keys(data).some((name) => name.startsWith('security_'))) return;
  const said = (name: 'security_contact' | 'security_expires' | (typeof ADDRESSES)[number]): string =>
    String(data[name] ?? option(name) ?? '').trim();
  const list = contacts(said('security_contact'));
  for (const line of list)
    if (!contactOf(line))
      throw new Error(t('Nie rozumiemy kontaktu „{contact}”. Podaj e-mail, telefon albo adres z https.', { contact: line.slice(0, 100) }));
  for (const name of ADDRESSES)
    if (said(name) && !isSafeAddress(said(name))) throw new Error('Adresy w pliku security.txt muszą zaczynać się od https://.');
  // The date is looked at only while the file is being changed, so an old one does not stop other settings.
  if (!list.length || !('security_contact' in data || 'security_expires' in data)) return;
  const until = expiresAt(said('security_expires'));
  if (!until) throw new Error('Podaj datę, do której plik security.txt jest ważny. Bez niej programy go odrzucą.');
  if (until.getTime() <= Date.now() && data.security_expires !== option('security_expires'))
    throw new Error('Data ważności pliku security.txt już minęła.');
}
/** The file is valid to the end of the chosen day. */
const expiresAt = (day: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const date = new Date(`${day}T23:59:59Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day) ? date : null;
};
/** End of the validity of security.txt, or null when there is no such file. */
export const securityUntil = (): Date | null =>
  contacts(option('security_contact')).length ? expiresAt(option('security_expires')) : null;

export function securityText(): string {
  const list = contacts(option('security_contact')).map(contactOf).filter(Boolean);
  const until = securityUntil();
  if (!list.length || !until) return '';
  const line = (name: string, value: string): string => (value ? `${name}: ${value}\n` : '');
  const site = siteAddress().replace(/\/+$/, '');
  return [
    ...list.map((contact) => line('Contact', contact)),
    line('Expires', until.toISOString().replace('.000', '')),
    line('Encryption', option('security_key')),
    line('Policy', option('security_policy')),
    line('Acknowledgments', option('security_thanks')),
    line('Preferred-Languages', siteLanguages().join(', ')),
    // A site in a folder cannot answer for the file in the root of the domain, where programs look.
    /^https:/i.test(site) && !inFolder() ? line('Canonical', `${site}/.well-known/security.txt`) : '',
  ].join('');
}
export const adsText = (): string => (option('ads_txt').trim() ? `${linesOf(option('ads_txt').trim()).join('\n')}\n` : '');

/** Whether the site is in a folder of a domain. Programs look for these files only in the root. */
export const inFolder = (): boolean => new URL(siteAddress()).pathname.replace(/\/+$/, '') !== '';
/** The top address of security.txt is the older one, still allowed by the standard. */
const FILES: Record<string, () => string> = {
  '/ads.txt': adsText,
  '/.well-known/security.txt': securityText,
  '/security.txt': securityText,
};
/** Answers one of these addresses, also while the site is closed to visitors; null when there is nothing to give. */
export function publicFile(path: string, method = 'GET'): Response | null {
  if (!Object.hasOwn(FILES, path) || !['GET', 'HEAD'].includes(method)) return null;
  const text = FILES[path]();
  return text
    ? new Response(text, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    : null;
}
