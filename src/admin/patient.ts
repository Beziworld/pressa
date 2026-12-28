import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import type { APIContext } from 'astro';
import { directionOf, language, t } from '@/core/i18n';
import { escapeHtml } from '@/core/util';

/**
 * Work that takes longer than a server in front of the application is ready to wait. Hostings end
 * a request after a minute or so, while the work goes on behind it. The browser is sent to a page
 * that asks how it is going, and from there to the result.
 */
export const PATIENCE = Number(process.env.PRESSA_PATIENCE) || 25_000;
export interface Result {
  to: string;
  notice?: { ok: boolean; text: string; undo?: number };
}
interface Work {
  done?: Result;
  said: string;
  since: number;
}
const store = globalThis as unknown as { __pressaWork?: Map<string, Work>; __pressaSaid?: AsyncLocalStorage<Work> };
const works = (): Map<string, Work> => (store.__pressaWork ??= new Map());
const current = (): AsyncLocalStorage<Work> => (store.__pressaSaid ??= new AsyncLocalStorage());
/** Says how far the work has got, for whoever waits for it. Does nothing when nobody does. */
export const tellProgress = (text: string): void => {
  const work = current().getStore();
  if (work) work.said = text;
};
/** Gives the result when it comes in time, and otherwise the address of the page to wait on. */
export async function patiently<T>(
  run: () => Promise<T>,
  later: (result: T) => Result,
  wait = PATIENCE,
): Promise<{ result: T } | { address: string }> {
  const work: Work = { said: '', since: Date.now() };
  const going = current().run(work, run);
  let timer: NodeJS.Timeout | undefined;
  const first = await Promise.race([
    going.then((result) => ({ result })),
    new Promise<null>((resolve) => {
      timer = setTimeout(resolve, wait, null);
    }),
  ]).finally(() => clearTimeout(timer));
  if (first) return first;
  const id = randomBytes(24).toString('base64url');
  for (const [name, old] of works()) if (old.since < Date.now() - 864e5) works().delete(name);
  works().set(id, work);
  void going.then(
    (result) => {
      work.done = later(result);
    },
    (error: Error) => {
      console.error('[admin]', error);
      work.done = { to: '/admin', notice: { ok: false, text: t(error.message) } };
    },
  );
  return { address: `/admin/wait?id=${id}` };
}
/** The page shown while the work goes on. It needs neither the database nor an account, because both may be just being replaced. */
export function waitPage({ url }: Pick<APIContext, 'url'>, leave: (notice: NonNullable<Result['notice']>) => void): Response {
  const id = url.searchParams.get('id') ?? '';
  const work = works().get(id);
  if (!work) return new Response(null, { status: 303, headers: { Location: '/admin', 'Cache-Control': 'no-store' } });
  if (work.done) {
    works().delete(id);
    if (work.done.notice) leave(work.done.notice);
    return new Response(null, { status: 303, headers: { Location: work.done.to, 'Cache-Control': 'no-store' } });
  }
  const minutes = Math.floor((Date.now() - work.since) / 6e4);
  return new Response(
    `<!doctype html><html lang="${language()}" dir="${directionOf(language())}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="3"><title>${escapeHtml(t('Praca trwa'))}</title><style>:root{color-scheme:light dark}body{display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;background:light-dark(#f7f8fb,#101319);color:light-dark(#151a28,#e8ebf2);font:400 17px/1.55 system-ui,sans-serif}main{max-width:520px}h1{margin:0 0 10px;font-size:30px;line-height:1.2}p{margin:0 0 10px;color:light-dark(#586176,#a1aabc)}</style></head><body><main><h1>${escapeHtml(t('Praca trwa'))}</h1><p role="status">${escapeHtml(work.said || t('To może potrwać kilka minut.'))}${minutes ? ` ${escapeHtml(t('Minęło: {count} min.', { count: minutes }))}` : ''}</p><p>${escapeHtml(t('Ta strona sama pokaże wynik. Jeśli ją zamkniesz, praca i tak się dokończy.'))}</p></main></body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } },
  );
}
