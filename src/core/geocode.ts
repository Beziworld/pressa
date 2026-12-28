import { get, insert, json, now, run } from './db.ts';
import { option } from './options.ts';

/**
 * Turns an address into a place on the map with Nominatim, the search of OpenStreetMap. The
 * server asks, so the service never sees who looks for what. Its rules allow one question a
 * second and want answers to be kept, so every answer is kept for half a year.
 */
export interface Spot {
  lat: number;
  lng: number;
  label: string;
}
const store = globalThis as unknown as { __pressaGeo?: { queue: Promise<unknown>; waiting: number } };
const state = () => (store.__pressaGeo ??= { queue: Promise.resolve(), waiting: 0 });
const KEEP = 180 * 864e5;
export const service = (): string => String(option('geo_service', '') || 'https://nominatim.openstreetmap.org');

export async function locate(address: string): Promise<Spot | null> {
  const text = address.trim().replace(/\s+/g, ' ').slice(0, 190);
  const pair = /^(-?\d{1,2}(?:\.\d+)?)[,;\s]+(-?\d{1,3}(?:\.\d+)?)$/.exec(text);
  if (pair && Math.abs(Number(pair[1])) <= 90 && Math.abs(Number(pair[2])) <= 180)
    return { lat: Number(pair[1]), lng: Number(pair[2]), label: text };
  if (text.length < 2) return null;
  const key = text.toLowerCase();
  const known = await get("SELECT id, data, created_at FROM {plugin_records} WHERE plugin = 'core' AND kind = 'geo' AND ref = ?", key);
  if (known && known.created_at > new Date(Date.now() - KEEP).toISOString()) return json<Spot | null>(known.data, null);
  const { waiting } = state();
  // A crowd of questions would make everybody wait, so those beyond the line are told to come back.
  if (waiting > 8) throw new Error('Za dużo pytań naraz. Spróbuj za chwilę.');
  state().waiting++;
  const turn = state().queue.then(async () => {
    const response = await fetch(
      `${service()}/search?${new URLSearchParams({ q: text, format: 'jsonv2', limit: '1', 'accept-language': option('language') })}`,
      { headers: { 'User-Agent': 'Pressa CMS (https://github.com/Beziworld/pressa)' }, signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) throw new Error('Wyszukiwarka adresów nie odpowiada. Spróbuj za chwilę.');
    const [first] = (await response.json()) as { lat: string; lon: string; display_name: string }[];
    const spot = first
      ? {
          lat: Math.round(Number(first.lat) * 1e6) / 1e6,
          lng: Math.round(Number(first.lon) * 1e6) / 1e6,
          label: String(first.display_name).slice(0, 300),
        }
      : null;
    if (known) await run('DELETE FROM {plugin_records} WHERE id = ?', known.id);
    await insert('plugin_records', { plugin: 'core', kind: 'geo', ref: key, data: JSON.stringify(spot), created_at: now() });
    return spot;
  });
  // The next question waits until a second has passed since this one.
  state().queue = turn
    .catch(() => undefined)
    .then(
      () =>
        new Promise((resolve) => {
          setTimeout(resolve, process.env.VITEST ? 0 : 1000);
        }),
    );
  return turn.finally(() => {
    state().waiting--;
  });
}
