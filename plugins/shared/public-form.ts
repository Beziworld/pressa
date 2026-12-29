import { randomBytes } from 'node:crypto';
import { judge, trapHtml, visitorKey } from '@/core/antispam';
import { get } from '@/core/db';
import { baseSlug, siteLanguages } from '@/core/i18n';
import { option } from '@/core/options';
import type { PluginApi } from '@/core/plugins';
import { escapeHtml } from '@/core/util';
import { currentVisit } from '@/core/visit';
import { go, reader, say, underTypes } from './entry';

/** Forms for visitors in small plugins: guarded against programs, limited, and giving back what was typed when something is wrong. */
export type Read = ReturnType<typeof reader>;
const HOUR = 36e5;
const TEXTS: Record<string, () => string> = {
  data: () => say('Uzupełnij wymagane pola i poprawny e-mail.'),
  slow: () => say('Formularz był otwarty bardzo krótko albo bardzo długo. Wyślij go jeszcze raz.'),
  many: () => say('Za dużo prób naraz. Spróbuj za kilka minut.'),
  mail: () => say('Nie udało się wysłać wiadomości. Spróbuj ponownie później.'),
};
export interface PublicForms {
  /** Reads what was sent and says whether to stop: `many`, `slow` or nothing. */
  open: (request: Request, address: string) => Promise<{ read: Read; problem: string }>;
  /** Back to the page with the problem; the named fields wait there for an hour. */
  refuse: (back: string, problem: string, read: Read, names: string[], spot?: string) => Promise<Response>;
  /** What the visitor typed before the problem, ready for an attribute or a text field. */
  typed: () => Promise<(name: string, otherwise?: string) => string>;
  /** The message for this page, if there is one. */
  note: () => string;
  /** Hidden fields every form needs. */
  guard: () => string;
  /** Hidden field with the page the form stands on, read as `page`. */
  origin: () => string;
  /** Keeps pages with these blocks, and entries below these addresses, out of the memory of ready pages: a form in it would grow old. */
  uncached: (blocks: string[], bases?: string[]) => void;
}
export function publicForms(api: PluginApi, purpose: string, texts: Record<string, () => string> = {}): PublicForms {
  api
    .schedule('forms', 'Porządki po formularzach', async () => {
      const ago = (hours: number): string => new Date(Date.now() - hours * HOUR).toISOString();
      await api.records.prune('draft', ago(1));
      await api.records.prune('try', ago(24));
    })
    .hourlyAt(17);
  const shown = new Set<string>();
  const asked = (name: string): string => currentVisit()?.url.searchParams.get(name) ?? '';
  return {
    open: async (request, address) => {
      const read = reader(await request.formData());
      const visitor = visitorKey(purpose, address);
      if ((await api.records.count('try', { ref: visitor, since: new Date(Date.now() - 6e5).toISOString() })) >= 6)
        return { read, problem: 'many' };
      await api.records.add('try', {}, visitor);
      return { read, problem: judge(purpose, read) === 'human' ? '' : 'slow' };
    },
    refuse: async (back, problem, read, names, spot = '') => {
      const query = new URLSearchParams({ problem });
      // Beyond the limit nothing is kept, or the limit would not protect the database.
      if (problem !== 'many') {
        const key = randomBytes(18).toString('base64url');
        await api.records.add('draft', Object.fromEntries(names.map((name) => [name, read(name, 5000)])), key);
        query.set('szkic', key);
      }
      return go(`${back}${back.includes('?') ? '&' : '?'}${query}${spot}`);
    },
    typed: async () => {
      const key = asked('szkic');
      const [draft] = /^[\w-]{24}$/.test(key)
        ? await api.records.list<Record<string, string>>('draft', {
            ref: key,
            since: new Date(Date.now() - HOUR).toISOString(),
            perPage: 1,
          })
        : [];
      return (name, otherwise = '') => escapeHtml(draft && Object.hasOwn(draft.data, name) ? draft.data[name] : otherwise);
    },
    note: () => {
      const name = asked('problem');
      const all = { ...TEXTS, ...texts };
      return Object.hasOwn(all, name) ? `<p class="kit-note" role="alert">${all[name]()}</p>` : '';
    },
    guard: () => {
      const visit = currentVisit();
      if (visit && shown.size < 1e4) shown.add(visit.url.pathname);
      return trapHtml(purpose);
    },
    origin: () => `<input type="hidden" name="page" value="${escapeHtml(currentVisit()?.url.pathname ?? '/')}">`,
    uncached: (blocks, bases = []) =>
      api.addFilter('cache.page', async (keep, url) => {
        if (!keep || shown.has(url.pathname)) return false;
        const last = decodeURI(url.pathname).split('/').filter(Boolean).at(-1) ?? '';
        if (underTypes(url, bases) && !bases.some((base) => siteLanguages().some((code) => baseSlug(base, code) === last))) return false;
        const front = option<number>('front_page', 0);
        return (
          !blocks.length ||
          !(await get(
            `SELECT 1 AS found FROM {posts} WHERE ${last ? 'slug = ?' : 'id = ?'} AND (${blocks.map(() => 'content LIKE ?').join(' OR ')})`,
            last || front || 0,
            ...blocks.map((name) => `%data-block="${name}"%`),
          ))
        );
      }),
  };
}
/** An address on this site that a form may lead back to. */
export const ownPath = (path: string): string => (/^\/(?!\/)[^\s?#\\]*$/.test(path) ? path : '/');
