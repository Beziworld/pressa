import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BoxComment, BoxMedia, BoxPost, BoxRow, BoxTerm } from './api.ts';
import { Box } from './box.ts';
import { mergeHtml } from './merge-html.ts';
import { build } from './pack.ts';
import { safeHtml } from './safe-html.ts';
import type { Manifest } from './package.ts';

/** Everything a plugin has done to the site around it, open to be looked at and changed by a test. */
export interface FakeSite {
  settings: Record<string, any>;
  posts: BoxPost[];
  tables: Record<string, BoxRow[]>;
  records: { id: number; kind: string; ref: string; data: any; created_at: string }[];
  mail: { to: string; subject: string; html: string }[];
  files: Record<string, Buffer>;
  jobs: { kind: string; label: string; data: any }[];
  terms: BoxTerm[];
  /** Categories of entries, by the number of the entry. */ links: Record<number, number[]>;
  media: BoxMedia[];
  comments: BoxComment[];
  notice: { type: string; text: string } | null;
  sent: { channel: string; label: string; data: any }[];
  language: string;
  /** Answers to requests over the network, by the address or its beginning. */ network: Record<
    string,
    (request: { url: string; method: string; body: string }) => Response | Promise<Response>
  >;
}
export interface TestedPlugin {
  manifest: Manifest;
  site: FakeSite;
  block: (name: string, attributes?: Record<string, unknown>, post?: Partial<BoxPost> | null) => Promise<string>;
  shortcode: (name: string, attributes?: Record<string, string>, content?: string) => Promise<string>;
  filter: (name: string, value: unknown, ...rest: unknown[]) => Promise<any>;
  action: (name: string, ...args: unknown[]) => Promise<void>;
  screen: (slug: string, query?: string) => Promise<string>;
  send: (slug: string, action: string, form: Record<string, string>) => Promise<string | null>;
  route: (path: string, init?: { method?: string; body?: string; headers?: Record<string, string>; query?: string }) => Promise<Response>;
  task: (name: string) => Promise<unknown>;
  widget: (type: string, settings?: Record<string, unknown>, path?: string) => Promise<string>;
  tile: (name: string) => Promise<string>;
  live: (name: string, argument?: string, visit?: { signedIn?: boolean; path?: string }) => Promise<string>;
  tool: (name: string, args?: Record<string, unknown>) => Promise<any>;
  event: (name: string, data?: Record<string, unknown>) => Promise<void>;
  channel: (name: string, data: unknown) => Promise<any>;
  stop: () => Promise<void>;
}
const match = (row: BoxRow, where: Record<string, any> = {}): boolean =>
  Object.entries(where).every(([key, wanted]) =>
    Array.isArray(wanted)
      ? wanted.includes(row[key])
      : wanted && typeof wanted === 'object'
        ? Object.entries(wanted).every(([sign, one]: [string, any]) =>
            sign === 'has'
              ? String(row[key]).toLowerCase().includes(String(one).toLowerCase())
              : sign === '>'
                ? row[key] > one
                : sign === '>='
                  ? row[key] >= one
                  : sign === '<'
                    ? row[key] < one
                    : sign === '<='
                      ? row[key] <= one
                      : row[key] !== one,
          )
        : (row[key] ?? null) === wanted,
  );

/**
 * Starts a plugin in the same closed process as on a real site, with a small site kept in memory
 * around it. A test needs neither Pressa nor a database, and what is refused there is refused here.
 */
export async function startPlugin(folder: string, start: Partial<FakeSite> = {}): Promise<TestedPlugin> {
  const work = mkdtempSync(path.join(tmpdir(), 'pressa-kit-'));
  const { files, manifest } = await build(folder, work);
  const place = path.join(work, 'plugin');
  for (const [name, data] of files) {
    mkdirSync(path.dirname(path.join(place, name)), { recursive: true });
    writeFileSync(path.join(place, name), data);
  }
  const { needs, things } = manifest;
  const site: FakeSite = {
    settings: {},
    posts: [],
    tables: Object.fromEntries(Object.keys(manifest.tables ?? {}).map((name) => [name, []])),
    records: [],
    mail: [],
    files: {},
    jobs: [],
    terms: [],
    links: {},
    media: [],
    comments: [],
    notice: null,
    sent: [],
    language: 'pl',
    network: {},
    ...start,
  };
  const defaults = Object.fromEntries(
    (manifest.settings ?? [])
      .flatMap((section: any) => section.fields ?? [])
      .filter((field: any) => field.default !== undefined)
      .map((field: any) => [field.name, field.default]),
  );
  site.settings = { ...defaults, ...site.settings };
  let turn = 0;
  const next = (list: { id: number }[]): number => Math.max(0, ...list.map((item) => item.id)) + 1;
  const demand = (kind: 'mail' | 'files' | 'accounts' | 'content' | 'schedule' | 'media' | 'comments'): void => {
    if (!needs[kind]) throw new Error(`Wtyczka nie zadeklarowała needs.${kind}.`);
  };
  const rows = (name: string): BoxRow[] => {
    const found = site.tables[name];
    if (!found) throw new Error(`Wtyczka nie ma tabeli ${name}.`);
    return found;
  };
  const cells = (name: string, values: Record<string, unknown>): Record<string, unknown> => {
    for (const key of Object.keys(values))
      if (key !== 'id' && !(key in manifest.tables![name].columns)) throw new Error(`Tabela ${name} nie ma kolumny ${key}.`);
    return values;
  };
  const work_: Record<string, (...args: any[]) => unknown> = {
    'settings.save': (values) => {
      Object.assign(site.settings, values);
    },
    'job.add': (kind, label, data) => {
      demand('schedule');
      site.jobs.push({ kind, label, data });
      return site.jobs.length;
    },
    'job.report': () => null,
    'site.changed': () => undefined,
    notice: (notice) => {
      site.notice = notice;
    },
    send: (channel, label, data) => site.sent.push({ channel, label, data }),
    'terms.list': (taxonomy) => site.terms.filter((item) => item.taxonomy === taxonomy),
    'terms.of': (post) => site.terms.filter((item) => site.links[post]?.includes(item.id)),
    'terms.save': (data, id) => {
      demand('content');
      const found = site.terms.find((item) => item.id === id);
      if (found) return Object.assign(found, data);
      const term: BoxTerm = {
        id: next(site.terms),
        taxonomy: 'category',
        name: '',
        slug: '',
        description: '',
        parent_id: null,
        language: 'pl',
        posts: null,
        url: 'https://example.com/',
        ...data,
      };
      site.terms.push(term);
      return term;
    },
    'terms.assign': (post, taxonomy, ids) => {
      demand('content');
      const others = (site.links[post] ?? []).filter((id) => site.terms.find((item) => item.id === id)?.taxonomy !== taxonomy);
      site.links[post] = [...others, ...ids];
    },
    'terms.remove': (id) => {
      demand('content');
      site.terms = site.terms.filter((item) => item.id !== id);
    },
    'media.list': (query) => {
      const items = site.media.filter((item) => item.mime.startsWith(query?.kind ?? '') && item.name.includes(query?.search ?? ''));
      return { items, total: items.length, pages: 1 };
    },
    'media.get': (id) => site.media.find((item) => item.id === id) ?? null,
    'media.add': (name, data, about) => {
      demand('media');
      const id = next(site.media);
      const file: BoxMedia = {
        id,
        name,
        mime: /\.(png|jpe?g|webp)$/i.test(name) ? 'image/png' : 'application/octet-stream',
        bytes: Buffer.from(data, 'base64').length,
        width: null,
        height: null,
        alt: '',
        title: name,
        caption: '',
        created_at: new Date().toISOString(),
        url: `https://example.com/uploads/${id}/${name}`,
        small: null,
        ...about,
      };
      site.media.push(file);
      return file;
    },
    'media.update': (id, data) => {
      demand('media');
      const found = site.media.find((item) => item.id === id);
      if (!found) throw new Error('Nie znaleziono pliku.');
      return Object.assign(found, data);
    },
    'comments.list': (query) => {
      const status = query?.status ?? 'approved';
      if (status !== 'approved') demand('comments');
      const items = site.comments.filter((item) => item.status === status && (!query?.post || item.post_id === query.post));
      return { items, total: items.length, pages: 1 };
    },
    'comments.add': (data) => {
      demand('comments');
      const comment: BoxComment = {
        id: next(site.comments),
        post_id: data.post_id,
        parent_id: data.parent_id ?? null,
        author: data.author,
        content: data.content,
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      site.comments.push(comment);
      return comment;
    },
    'comments.status': (id, status) => {
      demand('comments');
      const found = site.comments.find((item) => item.id === id);
      if (found) found.status = status;
    },
    'comments.remove': (id) => {
      demand('comments');
      site.comments = site.comments.filter((item) => item.id !== id);
    },
    'records.add': (kind, data, ref) => {
      const id = ++turn;
      site.records.push({ id, kind, ref: ref ?? '', data, created_at: new Date().toISOString() });
      return id;
    },
    'records.list': (kind, options) =>
      site.records.filter((item) => item.kind === kind && (options?.ref === undefined || item.ref === options.ref)).reverse(),
    'records.count': (kind) => site.records.filter((item) => item.kind === kind).length,
    'records.remove': (id) => {
      site.records = site.records.filter((item) => item.id !== id);
    },
    'records.prune': (kind, before) => {
      site.records = site.records.filter((item) => item.kind !== kind || item.created_at >= before);
    },
    'table.insert': (name, values) => {
      const id = Math.max(0, ...rows(name).map((row) => row.id)) + 1;
      rows(name).push({
        ...Object.fromEntries(Object.keys(manifest.tables![name].columns).map((key) => [key, null])),
        ...cells(name, values),
        id,
      });
      return id;
    },
    'table.find': (name, where, options) => {
      const { order = 'id', down = false, limit = 100, offset = 0 } = options ?? {};
      return rows(name)
        .filter((row) => match(row, cells(name, where ?? {})))
        .sort((a, b) => (a[order] > b[order] ? 1 : a[order] < b[order] ? -1 : 0) * (down ? -1 : 1))
        .slice(offset, offset + limit);
    },
    'table.count': (name, where) => rows(name).filter((row) => match(row, cells(name, where ?? {}))).length,
    'table.update': (name, where, values) => {
      const found = rows(name).filter((row) => match(row, cells(name, where)));
      for (const row of found) Object.assign(row, cells(name, values));
      return found.length;
    },
    'table.remove': (name, where) => {
      const before = rows(name).length;
      site.tables[name] = rows(name).filter((row) => !match(row, cells(name, where)));
      return before - site.tables[name].length;
    },
    'files.read': (name) => {
      demand('files');
      return site.files[name]?.toString('base64') ?? null;
    },
    'files.write': (name, data) => {
      demand('files');
      site.files[name] = Buffer.from(data, 'base64');
    },
    'files.list': () => {
      demand('files');
      return Object.keys(site.files);
    },
    'files.remove': (name) => {
      demand('files');
      delete site.files[name];
    },
    users: () => {
      demand('accounts');
      return [{ id: 1, name: 'Ola', role: 'administrator', email: 'ola@example.com' }];
    },
    mail: (message) => {
      demand('mail');
      site.mail.push(message);
    },
    'posts.get': (id) => site.posts.find((post) => post.id === id) ?? null,
    'posts.list': (query) => {
      const items = site.posts.filter(
        (post) => [query?.type ?? 'post'].flat().includes(post.type) && (query?.status ?? 'publish') === post.status,
      );
      return { items, total: items.length, pages: 1 };
    },
    'posts.save': (data, id) => {
      demand('content');
      const now = new Date().toISOString();
      const found = site.posts.find((post) => post.id === id);
      if (found) return Object.assign(found, data, { updated_at: now });
      const post = {
        id: Math.max(0, ...site.posts.map((item) => item.id)) + 1,
        type: 'post',
        status: 'draft',
        title: '',
        slug: '',
        content: '',
        excerpt: '',
        author_id: 1,
        parent_id: null,
        featured_id: null,
        language: 'pl',
        published_at: null,
        updated_at: now,
        ...data,
      } as BoxPost;
      site.posts.push(post);
      return post;
    },
    fetch: async ({ url, method, body }) => {
      const host = new URL(url).hostname;
      if (!(needs.network ?? []).some((item) => item === '*' || item === host || (item.startsWith('*.') && host.endsWith(item.slice(1)))))
        throw new Error(`Wtyczka nie zadeklarowała połączenia z ${host}.`);
      const answer = Object.entries(site.network).find(([address]) => url.startsWith(address))?.[1];
      if (!answer) throw new Error(`Test nie ma odpowiedzi dla ${url}.`);
      const response = await answer({ url, method, body: body ? Buffer.from(body, 'base64').toString() : '' });
      return {
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()).toString('base64'),
      };
    },
  };
  const box = new Box({
    folder: place,
    runners: path.join(work, 'runner'),
    answer: async (method, args) => {
      if (!work_[method]) throw new Error('Nieznana operacja.');
      return work_[method](...args);
    },
    log: (text) => console.log(text),
  });
  const texts = (): Record<string, string> => {
    const file = files.get(`lang/${site.language}.json`);
    return file ? JSON.parse(file.toString()) : {};
  };
  const call = <T = any>(key: string | undefined, name: string, args: unknown[]): Promise<T> => {
    if (!key) throw new Error(`Wtyczka nie dodała: ${name}.`);
    return box.call<T>(
      key,
      args,
      { settings: site.settings, texts: texts(), site: { url: 'https://example.com', language: site.language, name: 'Test' } },
      10_000,
    );
  };
  // What a visitor gets, after the same sieve as on a site.
  const clean = async (html: Promise<unknown>): Promise<string> => {
    const text = String((await html) ?? '');
    return needs.scripts ? text : safeHtml(text, manifest.slug);
  };
  const user = { id: 1, name: 'Ola', role: 'administrator' };
  const screenUrl = (slug: string, query = ''): string => `https://example.com/admin/x/${manifest.slug}/${slug}${query && `?${query}`}`;
  return {
    manifest,
    site,
    block: (name, attributes = {}, post = null) => {
      const found = things.blocks.find((item) => item.name === name);
      const given = Object.fromEntries(
        (found?.fields ?? []).filter((field: any) => field.default !== undefined).map((field: any) => [field.name, field.default]),
      );
      return clean(call(found?.key, `blok ${name}`, [{ ...given, ...attributes }, post]));
    },
    shortcode: (name, attributes = {}, content = '') =>
      clean(call(things.shortcodes.find((item) => item.name === name)?.key, `shortcode ${name}`, [attributes, content, null])),
    filter: async (name, value, ...rest) => {
      let now = value;
      for (const item of things.filters.filter((one) => one.name === name)) {
        const made = await call(item.key, `filtr ${name}`, [now, ...rest]);
        now = typeof made === 'string' && typeof now === 'string' && !needs.scripts ? mergeHtml(now, made, manifest.slug) : made;
      }
      return now;
    },
    action: async (name, ...args) => {
      for (const item of things.actions.filter((one) => one.name === name)) await call(item.key, `akcja ${name}`, args);
    },
    screen: (slug, query) =>
      clean(call(things.screens.find((item) => item.slug === slug)?.key, `ekran ${slug}`, [{ url: screenUrl(slug, query), user }])),
    send: (slug, action, form) =>
      call(things.screens.find((item) => item.slug === slug)?.actions[action], `operacja ${action}`, [
        { form: Object.entries(form), url: screenUrl(slug), user },
      ]),
    route: async (address, { method = 'GET', body, headers = {}, query = '' } = {}) => {
      const answer = await call(things.routes.find((item) => item.path === address)?.key, `trasa ${address}`, [
        {
          url: `https://example.com/pressa/${manifest.slug}/${address}${query && `?${query}`}`,
          method,
          headers,
          body: body === undefined ? null : Buffer.from(body).toString('base64'),
          user: null,
          address: '127.0.0.1',
        },
      ]);
      return new Response([204, 304].includes(answer.status) ? null : Buffer.from(answer.body, 'base64'), {
        status: answer.status,
        headers: answer.headers,
      });
    },
    widget: (type, settings = {}, address = '/') => {
      const found = things.widgets?.find((item) => item.type === type);
      const given = Object.fromEntries(
        (found?.fields ?? []).filter((field: any) => field.default !== undefined).map((field: any) => [field.name, field.default]),
      );
      return clean(call(found?.key, `widget ${type}`, [{ ...given, ...settings }, address]));
    },
    tile: (name) => clean(call(things.tiles?.find((item) => item.name === name)?.key, `kafelek ${name}`, [{ user }])),
    live: (name, argument = '', { signedIn = false, path: address = '/' } = {}) =>
      clean(
        call(things.live?.find((item) => item.name === name)?.key, `część ${name}`, [
          { user: signedIn ? user : null, path: address },
          argument,
        ]),
      ),
    tool: async (name, args = {}) => {
      if (!needs.tools) throw new Error('Wtyczka nie zadeklarowała needs.tools.');
      return call(things.tools?.find((item) => item.name === name)?.key, `narzędzie ${name}`, [args, { user }]);
    },
    event: async (name, data = {}) => {
      if (!needs.events?.includes(name)) throw new Error(`Wtyczka nie zadeklarowała zdarzenia ${name}.`);
      for (const { key } of things.events ?? []) await call(key, `zdarzenie ${name}`, [name, data]);
    },
    channel: (name, data) => call(things.channels?.find((item) => item.name === name)?.key, `kanał ${name}`, [data]),
    task: (name) => call(things.tasks.find((item) => item.name === name)?.key, `zadanie ${name}`, []),
    stop: async () => {
      await box.stop();
      rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}
