import { get } from './db.ts';
import { isInstalled } from './boot.ts';
import { loadOptions } from './options.ts';
import { examine, isWatcher } from './pulse.ts';
import { VERSION } from './updates.ts';

/**
 * A short answer for a load balancer or a program that watches the site. A server that is about
 * to stop says so first, and goes on answering for a while, so nobody loses a request.
 */
const store = globalThis as unknown as { __pressaLeaving?: boolean; __pressaDrain?: boolean };
export function watchLeaving(): void {
  const wait = Number(process.env.PRESSA_DRAIN) || 0;
  if (store.__pressaDrain || wait <= 0) return;
  store.__pressaDrain = true;
  process.on('SIGTERM', () => {
    if (store.__pressaLeaving) return;
    store.__pressaLeaving = true;
    setTimeout(() => process.exit(0), Math.min(wait, 300) * 1000);
  });
}
export async function health(request?: Request): Promise<Response> {
  const say = (status: number, data: object): Response =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (store.__pressaLeaving) return say(503, { ok: false, reason: 'leaving' });
  try {
    if (await isInstalled()) await get('SELECT 1 AS answer');
    // Somebody with the key hears about every part.
    if (request?.headers.has('authorization') && (await isInstalled())) {
      await loadOptions();
      if (isWatcher(request)) {
        const parts = await examine();
        return say(parts.some((part) => !part.ok && ['database', 'files', 'disk'].includes(part.name)) ? 503 : 200, {
          ok: parts.every((part) => part.ok),
          version: VERSION,
          parts,
        });
      }
    }
    return say(200, { ok: true, version: VERSION });
  } catch {
    return say(503, { ok: false, reason: 'database' });
  }
}
