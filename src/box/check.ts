import path from 'node:path';
import sanitizeHtml from 'sanitize-html';
import { FILTERS } from '../core/package-hooks.ts';
import { Box } from './box.ts';
import type { OpenPackage } from './package.ts';
import { safeHtml } from './safe-html.ts';

/** Marks from 0 to 100 and plain remarks. They come from running the plugin, not from what its author says. */
export interface Report {
  security: number;
  speed: number;
  accessibility: number;
  remarks: string[];
  times: Record<string, number>;
  pages: Record<string, string>;
}
const KNOWN_ACTIONS = /^(post|term|comment|media|menu|theme|update|user|plugin)\.[a-z_]+$|^[a-z-]+:[a-z-]+$/;
const KNOWN_FILTERS = Object.keys(FILTERS);

/** Faults of HTML that people with a keyboard or a screen reader would meet. */
export function faults(html: string, screen = false): string[] {
  const found: string[] = [];
  const names = new Set<string>();
  const labels = new Set([...html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((match) => match[1]));
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) if (!/\balt=/.test(tag)) found.push('Obraz bez atrybutu alt.');
  // A field inside of a label is named by it.
  const outside = html.replace(/<label\b[^>]*>[\s\S]*?<\/label>/g, (label) => (/>\s*[^<\s]/.test(label) ? '' : label));
  for (const [tag, kind] of outside.matchAll(/<(input|select|textarea)\b[^>]*>/g)) {
    if (/type="(hidden|submit|button)"/.test(tag)) continue;
    const id = /\bid="([^"]+)"/.exec(tag)?.[1];
    if (!/aria-label(ledby)?="[^"]+"/.test(tag) && !(id && labels.has(id))) found.push(`Pole ${kind} bez etykiety.`);
  }
  for (const [, attributes, inside] of html.matchAll(/<(?:a|button)\b([^>]*)>([\s\S]*?)<\/(?:a|button)>/g)) {
    const text = sanitizeHtml(inside, { allowedTags: [], allowedAttributes: {} }).trim() || /\balt="([^"]+)"/.exec(inside)?.[1];
    if (!text && !/aria-label="[^"]+"|title="[^"]+"/.test(attributes)) found.push('Odnośnik albo przycisk bez nazwy.');
    else if (text && /^(tutaj|kliknij|kliknij tutaj|więcej|here|click here|more)$/i.test(text))
      found.push(`Odnośnik „${text}” nie mówi, dokąd prowadzi.`);
  }
  let level = 0;
  for (const [, next] of html.matchAll(/<h([1-6])\b/g)) {
    if (!screen && next === '1') found.push('Blok nie powinien mieć nagłówka H1, bo ma go już strona.');
    if (level && Number(next) > level + 1) found.push(`Po nagłówku H${level} jest od razu H${next}.`);
    level = Number(next);
  }
  for (const [, id] of html.matchAll(/\sid="([^"]+)"/g)) {
    if (names.has(id)) found.push(`Dwa elementy mają ten sam id: ${id}.`);
    names.add(id);
  }
  if (/<table\b(?:(?!<\/table>)[\s\S])*<tr/.test(html) && !/<th\b/.test(html) && !screen) found.push('Tabela bez nagłówków th.');
  if (/\btabindex="[1-9]/.test(html)) found.push('Dodatni tabindex zmienia kolejność klawisza Tab.');
  if (/<(marquee|blink)\b/.test(html)) found.push('Ruch, którego nie da się zatrzymać.');
  return [...new Set(found)];
}
const middle = (list: number[]): number => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
/** Runs a plugin with an empty site around it and marks what it does. */
export async function check({ manifest, files }: OpenPackage, folder: string, work: string): Promise<Report> {
  const remarks: string[] = [];
  let security = 100;
  let speed = 100;
  let accessibility = 100;
  const { needs, things } = manifest;
  const code = files.get('plugin.mjs')!.toString();
  const lose = (points: number, text: string): void => {
    security -= points;
    remarks.push(text);
  };
  if (needs.scripts) lose(25, 'Dodaje własne skrypty na strony witryny.');
  if (needs.network?.includes('*')) lose(20, 'Może łączyć się z dowolnym adresem.');
  if (needs.accounts) lose(10, 'Czyta listę kont razem z adresami e-mail.');
  if (needs.content) lose(5, 'Czyta szkice i zmienia treści.');
  if (needs.comments) lose(5, 'Czyta i zmienia wszystkie komentarze.');
  if (needs.media) lose(3, 'Dodaje pliki do biblioteki.');
  if (needs.events?.length) lose(5, `Dowiaduje się o zdarzeniach razem z danymi osób: ${needs.events.join(', ')}.`);
  if (things.tools?.length && !needs.tools) remarks.push('Narzędzia dla asystentów nie działają bez needs.tools.');
  if (things.events?.length && !needs.events?.length) remarks.push('onEvent nie działa bez listy zdarzeń w needs.events.');
  if (/\beval\s*\(|new Function\s*\(/.test(code)) lose(30, 'Uruchamia kod składany w trakcie pracy, którego nie da się sprawdzić.');
  if (code.split('\n').some((line) => line.length > 50_000)) lose(10, 'Kod jest skompresowany do jednej linii, więc trudno go przeczytać.');
  for (const [, host] of code.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi))
    if (
      !['example.com', 'www.w3.org', 'schema.org'].includes(host) &&
      !(needs.network ?? []).some((item) => item === '*' || item === host || (item.startsWith('*.') && host.endsWith(item.slice(1)))) &&
      new RegExp(`fetch\\([^)]*${host.replace(/\./g, '\\.')}`).test(code)
    ) {
      lose(5, `Łączy się z ${host}, którego nie ma w needs.network.`);
      break;
    }
  for (const { name } of things.actions) if (!KNOWN_ACTIONS.test(name)) remarks.push(`Nieznana akcja ${name}.`);
  for (const { name } of things.filters) if (!KNOWN_FILTERS.includes(name)) remarks.push(`Filtr ${name} nie działa w osobnym procesie.`);

  const asked: string[] = [];
  const box = new Box({
    folder,
    runners: path.join(work, 'runner'),
    answer: async (method) => {
      asked.push(method);
      if (method.endsWith('.list'))
        return ['posts.list', 'media.list', 'comments.list'].includes(method) ? { items: [], total: 0, pages: 0 } : [];
      if (method === 'table.find') return [];
      if (method.endsWith('.count')) return 0;
      if (method === 'fetch')
        return {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          body: Buffer.from('{}').toString('base64'),
        };
      return null;
    },
  });
  const settings = Object.fromEntries(
    (manifest.settings ?? []).flatMap((section: any) => section.fields ?? []).map((field: any) => [field.name, field.default ?? '']),
  );
  const context = { settings, texts: {}, site: { url: 'https://example.com', language: 'pl', name: 'Przykład' } };
  const times: Record<string, number> = {};
  const pages: Record<string, string> = {};
  const post = {
    id: 1,
    type: 'post',
    status: 'publish',
    title: 'Przykład',
    slug: 'przyklad',
    content: '<p>Tekst przykładowego wpisu.</p>',
    excerpt: '',
    author_id: 1,
    parent_id: null,
    featured_id: null,
    language: 'pl',
    published_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
  try {
    const begin = performance.now();
    await box.start();
    times.start = performance.now() - begin;
    const jobs: [string, string, unknown[], boolean][] = [
      ...things.blocks.map((item): [string, string, unknown[], boolean] => [
        `blok ${item.name}`,
        item.key,
        [Object.fromEntries((item.fields ?? []).map((field: any) => [field.name, field.default ?? ''])), post],
        false,
      ]),
      ...(things.widgets ?? []).map((item): [string, string, unknown[], boolean] => [
        `widget ${item.type}`,
        item.key,
        [Object.fromEntries((item.fields ?? []).map((field: any) => [field.name, field.default ?? ''])), '/'],
        false,
      ]),
      ...(things.tiles ?? []).map((item): [string, string, unknown[], boolean] => [
        `kafelek ${item.name}`,
        item.key,
        [{ user: { id: 1, name: 'Ola', role: 'administrator' } }],
        true,
      ]),
      ...things.shortcodes.map((item): [string, string, unknown[], boolean] => [`shortcode ${item.name}`, item.key, [{}, '', post], false]),
      ...things.filters
        .filter((item) => ['content', 'title'].includes(item.name))
        .map((item): [string, string, unknown[], boolean] => [
          `filtr ${item.name}`,
          item.key,
          [item.name === 'title' ? post.title : post.content, post],
          false,
        ]),
      ...things.screens.map((item): [string, string, unknown[], boolean] => [
        `ekran ${item.slug}`,
        item.key,
        [{ url: `https://example.com/admin/x/${manifest.slug}/${item.slug}`, user: { id: 1, name: 'Ola', role: 'administrator' } }],
        true,
      ]),
    ];
    for (const [name, key, args, screen] of jobs) {
      const taken: number[] = [];
      let html = '';
      try {
        for (let round = 0; round < 7; round++) {
          const at = performance.now();
          html = String((await box.call(key, args, context, 5000)) ?? '');
          taken.push(performance.now() - at);
        }
      } catch (error) {
        speed -= 20;
        remarks.push(`${name}: ${(error as Error).message}`);
        continue;
      }
      times[name] = middle(taken);
      pages[name] = html;
      if (!needs.scripts && safeHtml(html, manifest.slug).length < html.length * 0.6)
        remarks.push(`${name}: dużo HTML odpada na sicie, na przykład skrypty albo style.`);
      const limit = screen ? 300 : 50;
      if (times[name] > limit) {
        speed -= Math.min(40, Math.round((times[name] / limit) * 8));
        remarks.push(`${name}: ${Math.round(times[name])} ms, a dobrze jest poniżej ${limit} ms.`);
      }
      const bad = faults(html, screen);
      accessibility -= bad.length * 12;
      remarks.push(...bad.map((text) => `${name}: ${text}`));
    }
    if (times.start > 1500) {
      speed -= 10;
      remarks.push(`Start trwa ${Math.round(times.start)} ms.`);
    }
  } catch (error) {
    speed = 0;
    security = 0;
    accessibility = 0;
    remarks.push(`Nie wystartowała: ${(error as Error).message}`);
  } finally {
    await box.stop();
  }
  const low = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));
  return {
    security: low(security),
    speed: low(speed),
    accessibility: low(accessibility),
    remarks,
    times: Object.fromEntries(Object.entries(times).map(([name, time]) => [name, Math.round(time * 10) / 10])),
    pages,
  };
}
