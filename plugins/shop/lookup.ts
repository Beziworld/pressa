import { gunzipSync } from 'node:zlib';
import { today } from './catalog';
import { isNip } from './money';

let towns: Map<string, string[]> | undefined;
/** Towns with a Polish postcode. The list comes with the shop, so no address of a customer is sent anywhere. */
export async function townsOf(postcode: string): Promise<string[]> {
  const code = postcode.replace(/\D/g, '');
  if (code.length !== 5) return [];
  if (!towns) {
    const text = gunzipSync(Buffer.from((await import('./lists/postcodes.gz?inline')).default.split(',')[1], 'base64')).toString();
    const [names, codes] = text.split('\n\n').map((part) => part.split('\n'));
    towns = new Map(
      codes.map((line) => {
        const [key, ...list] = line.split(' ');
        return [key, list.map((one) => names[Number.parseInt(one, 16)])];
      }),
    );
  }
  return towns.get(code) ?? [];
}

export interface Firm {
  name: string;
  street: string;
  postcode: string;
  city: string;
  country: string;
  /** Registered for trade within the Union. */ union: boolean;
}
/** Takes "DŁUGA 5, 00-001 WARSZAWA" or the same in two lines apart. */
export function splitAddress(text: string): { street: string; postcode: string; city: string } {
  const clean = text
    .replace(/\s*\n\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  const found = /^(.*?)[, ]+(\d{2}-\d{3})\s+(.+)$/.exec(clean);
  return found
    ? { street: found[1].replace(/,$/, '').trim(), postcode: found[2], city: found[3].trim() }
    : { street: clean, postcode: '', city: '' };
}
/** Registers write in capitals, which looks like shouting on an invoice. */
const calm = (text: string): string =>
  text === text.toUpperCase()
    ? text
        .toLowerCase()
        .replace(/(^|[\s"„(./-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
        .replace(/\b(Sp\. ?Z ?O\. ?O\.|Spółka Z Ograniczoną Odpowiedzialnością|S\. ?A\.)/giu, (one) =>
          /^s\. ?a\.$/i.test(one) ? 'S.A.' : /^sp\./i.test(one) ? 'sp. z o.o.' : 'sp. z o.o.',
        )
    : text;
const ask = async (url: string, limit: number): Promise<any> => {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(limit), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};
const known = new Map<string, { /** By a clock nobody can set. */ until: number; firm: Promise<Firm | null> }>();

/** Whether a tax number is registered for trade within the Union, and to whom. Null when the register says no; throws when it does not answer. */
export async function askVies(country: string, number: string): Promise<Firm | null> {
  const prefix = country === 'GR' ? 'EL' : country;
  const data = await ask(
    `https://ec.europa.eu/taxation_customs/vies/rest-api/ms/${encodeURIComponent(prefix)}/vat/${encodeURIComponent(number.replace(/[^A-Z0-9]/gi, '').replace(new RegExp(`^${prefix}`, 'i'), ''))}`,
    9000,
  );
  if (data.isValid !== true) {
    if (data.userError && !['INVALID', 'INVALID_INPUT', 'VALID'].includes(data.userError)) throw new Error(`VIES: ${data.userError}`);
    return null;
  }
  const place = data.address && data.address !== '---' ? splitAddress(String(data.address)) : { street: '', postcode: '', city: '' };
  return {
    name: data.name === '---' ? '' : calm(String(data.name ?? '')),
    street: calm(place.street),
    postcode: place.postcode,
    city: calm(place.city),
    country,
    union: true,
  };
}
async function find(nip: string): Promise<Firm | null> {
  // The list of the Ministry knows every VAT payer; the one of the Union only those who trade abroad.
  const own = await ask(`https://wl-api.mf.gov.pl/api/search/nip/${nip}?date=${today()}`, 5000).catch(() => undefined);
  const subject = own?.result?.subject;
  if (subject) {
    const place = splitAddress(String(subject.workingAddress ?? subject.residenceAddress ?? ''));
    return {
      name: calm(String(subject.name ?? '')),
      street: calm(place.street),
      postcode: place.postcode,
      city: calm(place.city),
      country: 'PL',
      union: false,
    };
  }
  return askVies('PL', nip).then((firm) => firm && { ...firm, union: true });
}
/** Data of a Polish company by its tax number, from public registers. Kept for a day, because registers limit questions. */
export async function firmOf(value: string): Promise<Firm | null> {
  const nip = value.replace(/^PL/i, '').replace(/\D/g, '');
  if (!isNip(nip)) return null;
  const before = known.get(nip);
  if (before && before.until > performance.now()) return before.firm;
  if (known.size > 2000) known.clear();
  const firm = find(nip);
  known.set(nip, { until: performance.now() + 864e5, firm });
  firm.catch(() => known.delete(nip));
  return firm;
}
