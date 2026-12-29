import { all, count, get, now, run, transaction } from '@/core/db';
import { secret } from '@/core/fields';
import { mainLanguage, t } from '@/core/i18n';
import { option } from '@/core/options';
import { carrierOf, dhlPoints, postPoints } from './carriers';

/** A place where a parcel waits for its receiver. */
export interface Point {
  carrier: string;
  code: string;
  name: string;
  address: string;
  about: string;
  lat: number;
  lon: number;
  /** Metres from what was looked for. */ distance?: number;
}
type Settings = Record<string, any>;
const INPOST = 'https://api-shipx-pl.easypack24.net/v1/points';
const ORLEN = 'https://api.orlenpaczka.pl/WebServicePwRProd/WebServicePwR.asmx/GiveMeAllLocationWithAllDataWithZipCode';
/** Carriers whose points are kept in the database. */
const LISTED = ['orlen', 'dpd', 'dhl', 'post'];
const MOST = 30;
type Row = (string | number)[];
const text = (value: unknown, most = 190): string => (typeof value === 'string' ? value.trim().slice(0, most) : '');
const ask = async (url: string): Promise<any> => {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};
const fromInpost = (one: any): Point => ({
  carrier: 'inpost',
  code: String(one.name),
  name: `${one.type?.[0] === 'parcel_locker' && !one.type.includes('pok') ? 'Paczkomat' : 'PaczkoPunkt'} ${one.name}`,
  address: [one.address?.line1, one.address?.line2].filter(Boolean).join(', '),
  about: [one.location_description, one.opening_hours].filter(Boolean).join(', ').slice(0, 200),
  lat: Number(one.location?.latitude),
  lon: Number(one.location?.longitude),
  ...(Number.isFinite(one.distance) ? { distance: one.distance } : {}),
});
const fromRow = (row: any): Point => ({
  carrier: row.carrier,
  code: row.code,
  name: row.name,
  address: `${row.street}, ${row.postcode} ${row.city}`,
  about: row.about,
  lat: Number(row.lat),
  lon: Number(row.lon),
  ...(row.distance === undefined ? {} : { distance: row.distance }),
});
export function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const part =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return Math.round(12_742_000 * Math.asin(Math.sqrt(part)));
}
/** Points of the shop itself, written in the settings as "Name; address", one in a line. */
export const ownPoints = (places: unknown): Point[] =>
  String(places ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const [name, ...rest] = line.split(';').map((part) => part.trim());
      return { carrier: 'own', code: String(index + 1), name, address: rest.join(', '), about: '', lat: NaN, lon: NaN };
    });

/** Finds points near a postcode or in a town. */
export async function searchPoints(carrier: string, query: string): Promise<Point[]> {
  const wanted = query.trim().slice(0, 60);
  const postcode = /^(\d{2})-?(\d{3})$/.exec(wanted);
  if (wanted.length < 2) return [];
  if (carrier === 'inpost') {
    const common = `per_page=${MOST}&type=parcel_locker&status=Operating`;
    if (/^[A-Z]{3}[\w-]*\d\w*$/i.test(wanted)) {
      const one = await findPoint('inpost', wanted);
      return one ? [one] : [];
    }
    const found = await ask(
      `${INPOST}?${common}&${postcode ? `relative_post_code=${postcode[1]}-${postcode[2]}&max_distance=20000&limit=${MOST}` : `city=${encodeURIComponent(wanted)}`}`,
    );
    return (found?.items ?? []).map(fromInpost);
  }
  if (!LISTED.includes(carrier)) return [];
  const settings = option<Settings>('plugin_shop', {});
  // DHL only answers about the surroundings of a postcode. What it says is kept, so a chosen point can be found again.
  if (carrier === 'dhl' && postcode && carrierOf('dhl')!.ready(settings)) {
    const rows = readDhl(await dhlPoints(settings, `${postcode[1]}${postcode[2]}`));
    if (rows.length) await keep('dhl', rows, false);
  }
  if (!postcode)
    return (
      await all('SELECT * FROM {shop_points} WHERE carrier = ? AND LOWER(city) = LOWER(?) ORDER BY street LIMIT ?', carrier, wanted, MOST)
    ).map(fromRow);
  // The centre is worked out from points with the same postcode, or with the same beginning when there are none.
  for (const start of [`${postcode[1]}-${postcode[2]}`, `${postcode[1]}-${postcode[2].slice(0, 1)}`, `${postcode[1]}-`]) {
    const near = await all<{ lat: number; lon: number }>(
      'SELECT lat, lon FROM {shop_points} WHERE carrier = ? AND postcode LIKE ? LIMIT 200',
      carrier,
      `${start}%`,
    );
    if (!near.length) continue;
    const middle = {
      lat: near.reduce((sum, one) => sum + Number(one.lat), 0) / near.length,
      lon: near.reduce((sum, one) => sum + Number(one.lon), 0) / near.length,
    };
    const around = await all(
      'SELECT * FROM {shop_points} WHERE carrier = ? AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?',
      carrier,
      middle.lat - 0.2,
      middle.lat + 0.2,
      middle.lon - 0.3,
      middle.lon + 0.3,
    );
    return around
      .map((row) => fromRow({ ...row, distance: metres(middle, { lat: Number(row.lat), lon: Number(row.lon) }) }))
      .sort((a, b) => a.distance! - b.distance!)
      .slice(0, MOST);
  }
  return [];
}
/** One point by its code, or null when there is none. Throws when the carrier does not answer. */
export async function findPoint(carrier: string, code: string, places?: unknown): Promise<Point | null> {
  const clean = code.trim().toUpperCase();
  if (carrier === 'own') return ownPoints(places).find((one) => one.code === clean) ?? null;
  if (!/^[A-Z0-9-]{3,30}$/.test(clean)) return null;
  if (carrier === 'inpost') {
    const one = await ask(`${INPOST}/${encodeURIComponent(clean)}`);
    return one?.name && one.status !== 'Removed' ? fromInpost(one) : null;
  }
  const row = await get('SELECT * FROM {shop_points} WHERE carrier = ? AND code = ?', carrier, clean);
  // Somebody may know the number from the site of DHL. Whether it is right is only said when the parcel is ordered.
  if (!row && carrier === 'dhl' && /^\d{5,10}$/.test(clean))
    return { carrier, code: clean, name: `DHL ${clean}`, address: '', about: '', lat: NaN, lon: NaN };
  return row ? fromRow(row) : null;
}

/** Rows of the list of ORLEN, which is large, so only the needed fields are picked out of the text. */
export function readOrlen(xml: string): Row[] {
  const rows: Row[] = [];
  const decode = (value: string): string =>
    value
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .trim();
  for (const [, body] of xml.matchAll(/<LocationWithAllData2\b[^>]*>([\s\S]*?)<\/LocationWithAllData2>/g)) {
    const read = (name: string): string => decode(new RegExp(`<${name}>([^<]*)</${name}>`).exec(body)?.[1] ?? '');
    const [code, lat, lon] = [read('DestinationCode'), Number(read('Latitude')), Number(read('Longitude'))];
    if (!code || read('Available') !== 'T' || !lat || !lon) continue;
    const kind = { APM: 'Automat', PKN: 'Stacja ORLEN' }[read('PointType')] ?? 'Punkt';
    rows.push([
      'orlen',
      code.slice(0, 40),
      `${kind} ORLEN Paczka ${read('PSD')}`.replace('ORLEN ORLEN', 'ORLEN').slice(0, 120),
      `${read('StreetName')} ${read('BuildingNumber')}`.trim().slice(0, 190),
      read('City').slice(0, 190),
      read('Zipcode').slice(0, 10),
      lat,
      lon,
      [read('Location'), read('OpeningHours')].filter(Boolean).join(', ').slice(0, 300),
    ]);
  }
  return rows;
}
const noCash = (): string => t('bez płatności przy odbiorze', {}, mainLanguage());
/** Points of DPD: open ones that give parcels out. */
export function readDpd(items: any[]): Row[] {
  return (Array.isArray(items) ? items : []).flatMap((one): Row[] => {
    const services = String(one?.servicePudo ?? '100').split(/\s*;\s*/);
    const [lat, lon] = [Number(one?.latitude), Number(one?.longitude)];
    const code = text(one?.pudoId, 40).toUpperCase();
    if (!code || one.active === false || !services.includes('100') || !lat || !lon) return [];
    const zip = text(one.zipCode, 10).replace(/^(\d{2})(\d{3})$/, '$1-$2');
    return [
      [
        'dpd',
        code,
        `DPD Pickup ${text(one.name, 100) || code}`,
        [one.address1, one.address2, one.address3]
          .map((part) => text(part))
          .filter(Boolean)
          .join(' ')
          .slice(0, 190),
        text(one.city),
        zip,
        lat,
        lon,
        [text(one.locationHint, 200), one.servicePudo && !services.includes('101') ? noCash() : ''].filter(Boolean).join(', '),
      ],
    ];
  });
}
/** Points of DHL as its search gives them. */
export function readDhl(items: any[]): Row[] {
  return items.flatMap((one): Row[] => {
    const [lat, lon, code] = [Number(one.latitude), Number(one.longitude), text(one.sap, 40)];
    if (!code || !lat || !lon) return [];
    const place = one.address ?? {};
    return [
      [
        'dhl',
        code,
        text(one.name, 120) || text(place.name, 120) || `DHL ${code}`,
        [text(place.street), text(place.houseNumber)].filter(Boolean).join(' '),
        text(place.city),
        text(place.postcode, 10).replace(/^(\d{2})(\d{3})$/, '$1-$2'),
        lat,
        lon,
        [text(one.description, 160), String(one.cod) === 'false' ? noCash() : ''].filter(Boolean).join(', '),
      ],
    ];
  });
}
/** Offices and points of the Post that give parcels out. */
export function readPost(items: any[]): Row[] {
  return items.flatMap((one): Row[] => {
    const [lat, lon] = [Number(one.lokalizacjaGeograficzna?.szerokosc), Number(one.lokalizacjaGeograficzna?.dlugosc)];
    const code = text(one.id, 40);
    if (!code || one.punktWydaniaEPrzesylki !== 'true' || one.funkcja === 'NADAWCZA' || !lat || !lon) return [];
    return [
      [
        'post',
        code,
        [text(one.prefixNazwy, 40), text(one.nazwa, 80)].filter(Boolean).join(' ') || `Poczta ${code}`,
        [text(one.ulica), text(one.numerDomu)].filter(Boolean).join(' '),
        text(one.miejscowosc) || text(one.miejsce),
        text(one.kodPocztowy, 10).replace(/^(\d{2})(\d{3})$/, '$1-$2'),
        lat,
        lon,
        text(one.opis, 200),
      ],
    ];
  });
}
const REGIONS = Array.from({ length: 16 }, (_, index) => String((index + 1) * 2).padStart(2, '0'));
/** Where the whole list of each carrier comes from. */
const LISTS: Record<string, { name: string; ready: (settings: Settings) => boolean; read: (settings: Settings) => Promise<Row[]> }> = {
  orlen: {
    name: 'ORLEN Paczka',
    ready: () => true,
    read: async () => {
      const response = await fetch(ORLEN, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return readOrlen(await response.text());
    },
  },
  dpd: {
    name: 'DPD',
    ready: (settings) => !!secret(settings.dpd_points),
    read: async (settings) => {
      const response = await fetch(
        `https://mypudo.dpd.com.pl/api/v2/pudo/list/bycountry?countryCode=POL&key=${encodeURIComponent(secret(settings.dpd_points).trim())}`,
        { redirect: 'error', signal: AbortSignal.timeout(120_000) },
      );
      const said: any = await response.json().catch(() => null);
      if (!response.ok || !said?.pudoItems) throw new Error(said?.message ?? said?.errors?.[0]?.userMessage ?? `HTTP ${response.status}`);
      return readDpd(said.pudoItems);
    },
  },
  post: {
    name: 'Poczta Polska',
    ready: (settings) => carrierOf('post')!.ready(settings),
    read: async (settings) => {
      const rows: Row[] = [];
      for (const region of REGIONS) rows.push(...readPost(await postPoints(settings, region)));
      return rows;
    },
  },
};
/** Writes points down, in place of the old ones of the same carrier or only over those named again. */
async function keep(carrier: string, found: Row[], whole: boolean): Promise<number> {
  const seen = new Set<string>();
  const rows = found.filter(([, code]) => !seen.has(String(code)) && !!seen.add(String(code)));
  await transaction(async () => {
    if (whole) await run('DELETE FROM {shop_points} WHERE carrier = ?', carrier);
    for (let at = 0; at < rows.length; at += 100) {
      const part = rows.slice(at, at + 100);
      if (!whole)
        await run(
          `DELETE FROM {shop_points} WHERE carrier = ? AND code IN (${part.map(() => '?').join(', ')})`,
          carrier,
          ...part.map((row) => row[1]),
        );
      await run(
        `INSERT INTO {shop_points} (carrier, code, name, street, city, postcode, lat, lon, about, updated_at) VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
        ...part.flatMap((row) => [...row, now()]),
      );
    }
  });
  return rows.length;
}
/** Takes the lists of points again once a day, only of carriers the shop sends to points with. */
export async function refreshPoints(force = false): Promise<number> {
  const settings = option<Settings>('plugin_shop', {});
  const ways: any[] = Array.isArray(settings.shipping) ? settings.shipping : [];
  const day = new Date(Date.now() - 20 * 36e5).toISOString();
  // Kept points of DHL come from searches, so they are only as good as they are new.
  await run("DELETE FROM {shop_points} WHERE carrier = 'dhl' AND updated_at < ?", new Date(Date.now() - 30 * 864e5).toISOString());
  let [all_, wrong] = [0, null as Error | null];
  for (const [carrier, source] of Object.entries(LISTS)) {
    if (!ways.some((way) => way?.kind === 'point' && way.carrier === carrier) || !source.ready(settings)) continue;
    if (!force && (await count('SELECT COUNT(*) FROM {shop_points} WHERE carrier = ? AND updated_at > ?', carrier, day))) continue;
    try {
      const rows = await source.read(settings);
      // A list that has suddenly shrunk is a fault on the other side; the old one still leads parcels right.
      const had = await count('SELECT COUNT(*) FROM {shop_points} WHERE carrier = ?', carrier);
      const fresh = new Set(rows.map((row) => row[1])).size;
      if (fresh < Math.max(1, had / 2)) throw new Error(`the list of points is not complete (${fresh})`);
      all_ += await keep(carrier, rows, true);
    } catch (error) {
      // One carrier that does not answer must not keep the others waiting.
      wrong ??= new Error(`${source.name}: ${(error as Error).message}`, { cause: error });
    }
  }
  if (wrong) throw wrong;
  return all_;
}
