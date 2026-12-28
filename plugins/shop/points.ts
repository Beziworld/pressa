import { all, count, get, now, run, transaction } from '@/core/db';
import { option } from '@/core/options';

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
const MOST = 30;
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
  const text = query.trim().slice(0, 60);
  const postcode = /^(\d{2})-?(\d{3})$/.exec(text);
  if (text.length < 2) return [];
  if (carrier === 'inpost') {
    const common = `per_page=${MOST}&type=parcel_locker&status=Operating`;
    if (/^[A-Z]{3}[\w-]*\d\w*$/i.test(text)) {
      const one = await findPoint('inpost', text);
      return one ? [one] : [];
    }
    const found = await ask(
      `${INPOST}?${common}&${postcode ? `relative_post_code=${postcode[1]}-${postcode[2]}&max_distance=20000&limit=${MOST}` : `city=${encodeURIComponent(text)}`}`,
    );
    return (found?.items ?? []).map(fromInpost);
  }
  if (carrier !== 'orlen') return [];
  if (!postcode)
    return (
      await all('SELECT * FROM {shop_points} WHERE carrier = ? AND LOWER(city) = LOWER(?) ORDER BY street LIMIT ?', carrier, text, MOST)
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
  return row ? fromRow(row) : null;
}

const usesOrlen = (settings: Settings): boolean =>
  (Array.isArray(settings.shipping) ? settings.shipping : []).some((way: any) => way?.carrier === 'orlen');
/** Rows of the list of ORLEN, which is large, so only the needed fields are picked out of the text. */
export function readOrlen(xml: string): (string | number)[][] {
  const rows: (string | number)[][] = [];
  const decode = (text: string): string =>
    text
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
/** Takes the list of points again once a day, only when the shop sends there. */
export async function refreshPoints(force = false): Promise<number> {
  if (
    !usesOrlen(option<Settings>('plugin_shop', {})) ||
    (!force &&
      (await count(
        "SELECT COUNT(*) FROM {shop_points} WHERE carrier = 'orlen' AND updated_at > ?",
        new Date(Date.now() - 20 * 36e5).toISOString(),
      )))
  )
    return 0;
  const response = await fetch(ORLEN, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`ORLEN Paczka: HTTP ${response.status}`);
  const seen = new Set<string>();
  const rows = readOrlen(await response.text()).filter(([, code]) => !seen.has(String(code)) && !!seen.add(String(code)));
  // A list that has suddenly shrunk is a fault on the other side; the old one still leads parcels right.
  if (rows.length < Math.max(1, (await count("SELECT COUNT(*) FROM {shop_points} WHERE carrier = 'orlen'")) / 2))
    throw new Error(`ORLEN Paczka: the list of points is not complete (${rows.length})`);
  await transaction(async () => {
    await run("DELETE FROM {shop_points} WHERE carrier = 'orlen'");
    for (let at = 0; at < rows.length; at += 100) {
      const part = rows.slice(at, at + 100);
      await run(
        `INSERT INTO {shop_points} (carrier, code, name, street, city, postcode, lat, lon, about, updated_at) VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
        ...part.flatMap((row) => [...row, now()]),
      );
    }
  });
  return rows.length;
}
