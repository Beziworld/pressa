import { resolveTxt } from 'node:dns/promises';
import { t } from './i18n.ts';

export interface Check {
  name: 'SPF' | 'DKIM' | 'DMARC';
  state: 'ok' | 'pending' | 'bad';
  record: string;
  text: string;
  host: string;
  suggestion: string;
}
type Lookup = (name: string) => Promise<string[][]>;

/** Selectors used by popular mail services, tried when the owner does not know theirs. */
const SELECTORS = ['default', 'google', 'selector1', 'selector2', 'k1', 's1', 'mail', 'dkim', 'smtp', 'x'];
const ABSENT = ['ENOTFOUND', 'ENODATA'];

export const isDomain = (value: string): boolean =>
  /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i.test(value);

/** Reads the DNS records that decide whether mail from a domain reaches the inbox, and says what to add. */
export async function checkDomain(domain: string, selector = '', lookup: Lookup = resolveTxt): Promise<Check[]> {
  if (!isDomain(domain) || (selector && !/^[\w.-]{1,63}$/.test(selector))) throw new Error('Podaj poprawną domenę i selektor.');
  const read = async (name: string): Promise<string[]> => {
    try {
      return (await lookup(name)).map((parts) => parts.join(''));
    } catch (error: any) {
      if (ABSENT.includes(error?.code)) return [];
      throw new Error(t('Serwer DNS nie odpowiedział: {code}', { code: String(error?.code ?? '') }));
    }
  };
  return Promise.all([spf(domain, read), dkim(domain, selector, read), dmarc(domain, read)]);
}

async function spf(domain: string, read: (name: string) => Promise<string[]>): Promise<Check> {
  const found = (await read(domain)).filter((record) => /^v=spf1(\s|$)/i.test(record));
  const check = { name: 'SPF' as const, host: domain, record: found.join('\n'), suggestion: '' };
  if (!found.length)
    return {
      ...check,
      state: 'bad',
      suggestion: 'v=spf1 a mx ~all',
      text: t(
        'Domena nie mówi, które serwery mogą wysyłać jej pocztę. Dodaj rekord TXT i dopisz w nim include: podane przez dostawcę poczty.',
      ),
    };
  if (found.length > 1) return { ...check, state: 'bad', text: t('Są dwa rekordy SPF, a dozwolony jest jeden. Połącz ich zawartość.') };
  if (/\s\+?all$/i.test(found[0]))
    return { ...check, state: 'bad', text: t('Rekord pozwala każdemu wysyłać pocztę w imieniu domeny. Zmień jego koniec na ~all.') };
  if (!/\s[-~]all$|\sredirect=/i.test(found[0]))
    return { ...check, state: 'pending', text: t('Rekord nie mówi, co robić z pocztą spoza listy. Dopisz na końcu ~all.') };
  return { ...check, state: 'ok', text: t('Rekord jest poprawny. Sprawdź, czy obejmuje serwer, przez który wysyła witryna.') };
}

async function dkim(domain: string, selector: string, read: (name: string) => Promise<string[]>): Promise<Check> {
  const names = selector ? [selector] : SELECTORS;
  const answers = await Promise.all(
    names.map(async (name) => ({ name, record: (await read(`${name}._domainkey.${domain}`)).find((item) => /\bp=/.test(item)) })),
  );
  const found = answers.find((answer) => answer.record);
  const check = {
    name: 'DKIM' as const,
    host: `${found?.name ?? (selector || 'selektor')}._domainkey.${domain}`,
    record: found?.record ?? '',
    suggestion: '',
  };
  if (!found)
    return {
      ...check,
      state: selector ? 'bad' : 'pending',
      text: selector
        ? t('Pod tym selektorem nie ma klucza. Włącz podpisywanie DKIM u dostawcy poczty i dodaj rekord, który poda.')
        : t('Nie znaleźliśmy klucza pod popularnymi selektorami. Wpisz selektor podany przez dostawcę poczty.'),
    };
  if (/\bp=\s*(;|$)/.test(found.record!)) return { ...check, state: 'bad', text: t('Klucz pod tym selektorem został unieważniony.') };
  return { ...check, state: 'ok', text: t('Klucz jest opublikowany.') };
}

async function dmarc(domain: string, read: (name: string) => Promise<string[]>): Promise<Check> {
  const parents = domain
    .split('.')
    .map((_, index, parts) => parts.slice(index).join('.'))
    .filter((name) => name.includes('.'));
  let host = `_dmarc.${domain}`;
  let record = '';
  // A subdomain follows the policy of the domain above it.
  for (const name of parents) {
    record = (await read(`_dmarc.${name}`)).find((item) => /^v=DMARC1/i.test(item)) ?? '';
    if (record) {
      host = `_dmarc.${name}`;
      break;
    }
  }
  const check = { name: 'DMARC' as const, host, record, suggestion: '' };
  if (!record)
    return {
      ...check,
      state: 'bad',
      suggestion: `v=DMARC1; p=none; rua=mailto:postmaster@${domain}`,
      text: t('Gmail i Yahoo wymagają tego rekordu od nadawców. Zacznij od p=none, a po sprawdzeniu raportów zmień na quarantine.'),
    };
  if (/\bp=none\b/i.test(record))
    return {
      ...check,
      state: 'pending',
      text: t('Rekord istnieje, ale tylko obserwuje. Gdy SPF i DKIM działają, zmień p=none na p=quarantine.'),
    };
  return { ...check, state: 'ok', text: t('Rekord jest poprawny.') };
}
