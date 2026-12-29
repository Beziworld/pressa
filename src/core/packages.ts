import { requestOutside, type Outgoing } from './outside.ts';
import { badReason, badVersion } from './bad-versions.ts';
import { touchContent } from './page-cache.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Box, type CallContext } from '../box/box.ts';
import { findCage, type Cage, type CageReport } from '../box/cage.ts';
import { mergeHtml } from '../box/merge-html.ts';
import { fits, newer, open, type Manifest, type OpenPackage, type PackageNeeds } from '../box/package.ts';
import { safeHtml } from '../box/safe-html.ts';
import { dataDir, get, now, run, upsert } from './db.ts';
import { withDefaults } from './fields.ts';
import type { Actions, Filters } from './hooks.ts';
import { ACTIONS, FILTERS } from './package-hooks.ts';
import { dataOf, isData, type Data } from './util.ts';
import { libraryNeed, libraryWork, type LibraryNeed } from './package-library.ts';
import { Refused } from './outbox.ts';
import { alsoFrom, language, t } from './i18n.ts';
import { sendMail } from './mail.ts';
import { option, setOption } from './options.ts';
import { dropTables, syncTables, tableApi } from './own-tables.ts';
import { allowsHost, asOwner, demand, describeNeeds } from './permissions.ts';
import { apiFor, findPlugin, settingsFields, stopPlugin, syncPlugins, type Plugin, type RequestContext, type Tile } from './plugins.ts';
import { findPost, queryPosts, savePost, type Post, type PostInput, type QueryArgs } from './posts.ts';
import { MORE } from './queue.ts';
import { siteUrl } from './render.ts';
import type { KnownCapability } from './roles.ts';
import { contentTypes } from './types.ts';
import { installedThemes, WAITING } from './theme-store.ts';
import { VERSION } from './updates.ts';
import type { Tool } from './mcp.ts';
import { can, type User } from './users.ts';
import { isShut, mayRead, openPart } from './closed.ts';
import { currentVisit } from './visit.ts';
import { openText, shownNow } from './when.ts';

/**
 * Plugins installed in the panel from a signed file. Their code never runs inside of the
 * application: each has a process that can reach neither the disk nor the network, and everything
 * it wants goes through this module, which knows what the administrator has agreed to.
 */
export interface Installed {
  manifest: Manifest;
  key: string;
  at: string;
  previous: string;
  /** Versions the administrator was told about when agreeing to a new owner of the key. */ translations?: Record<
    string,
    Record<string, string>
  >;
}
export const installed = (): Record<string, Installed> => option<Record<string, Installed>>('packages', {});
export const isPackaged = (slug: string): boolean => Object.hasOwn(installed(), slug);

interface Running {
  box: Box;
  version: string;
  folder: string;
}
const store = globalThis as unknown as { __pressaBoxes?: Map<string, Running>; __pressaPackages?: { from: unknown; list: Plugin[] } };
const boxes = (): Map<string, Running> => (store.__pressaBoxes ??= new Map());
/** Code of plugins. It may stand on a volume of its own, which the container for plugins reads without seeing the data of the site. */
const packageDir = (): string => {
  const { PACKAGES_DIR } = process.env;
  if (!PACKAGES_DIR) return dataDir('packages');
  mkdirSync(PACKAGES_DIR, { recursive: true });
  return PACKAGES_DIR;
};
const folderOf = (slug: string, version: string): string => path.join(packageDir(), slug, version);
const runners = (): string => path.join(packageDir(), '_runner');

/** Files of a version, taken out of the database when this server does not have them yet. */
async function filesOf(slug: string, version: string): Promise<string> {
  const folder = folderOf(slug, version);
  if (existsSync(path.join(folder, 'plugin.mjs'))) return folder;
  const row = await get<{ archive: string; previous: string | null }>('SELECT archive, previous FROM {packages} WHERE slug = ?', slug);
  for (const text of [row?.archive, row?.previous])
    if (text) {
      const found = open(Buffer.from(text, 'base64'));
      if (found.manifest.version === version) {
        unpack(found, folder);
        return folder;
      }
    }
  throw new Error('Brakuje plików tej wtyczki. Zainstaluj ją ponownie.');
}
function unpack({ files }: OpenPackage, folder: string): void {
  // Written beside and moved into place, so two processes never see half of a plugin.
  const draft = `${folder}.${randomUUID()}`;
  for (const [name, data] of files) {
    mkdirSync(path.dirname(path.join(draft, name)), { recursive: true });
    writeFileSync(path.join(draft, name), data);
  }
  try {
    renameSync(draft, folder);
  } catch (error) {
    rmSync(draft, { recursive: true, force: true });
    if (!existsSync(folder)) throw error;
  }
}
const MOST_ANSWER = 10 * 1048576;
const FILE = /^[\w-][\w.-]{0,100}$/;
const seenPost = (post: Post): Record<string, unknown> => ({
  id: post.id,
  type: post.type,
  status: post.status,
  title: post.title,
  slug: post.slug,
  content: post.content,
  excerpt: post.excerpt,
  author_id: post.author_id,
  parent_id: post.parent_id,
  featured_id: post.featured_id,
  language: post.language,
  published_at: post.published_at,
  updated_at: post.updated_at,
});
/** The text of an entry for a plugin without the consent to content: what everybody may read. */
const openContent = (post: Post): string => openText(isShut(post) ? (post.password ? '' : openPart(post.content)) : post.content);
const knownPost = (post: Post, needs: PackageNeeds): Record<string, unknown> =>
  seenPost(needs.content ? post : { ...post, content: openContent(post) });
/** An entry for a plugin that adds something to a page: with the text its present visitor may read, because what the plugin prints goes to that visitor. */
async function shownPost(post: Post): Promise<Record<string, unknown>> {
  const { password, content } = post;
  const whole = !password && (await mayRead(post, currentVisit()?.user));
  return seenPost({ ...post, content: shownNow(whole ? content : password ? '' : openPart(content)) });
}
const isPost = (value: unknown): value is Post => isData(value) && 'uuid' in value && 'content' in value;
const seenUser = (user: User | null): Record<string, unknown> | null => (user ? { id: user.id, name: user.name, role: user.role } : null);

const WRITES = /^(records\.(add|remove|prune)|table\.(insert|update|remove)|files\.(write|remove))$/;
const written = new Set<string>();
/**
 * Work ordered by a person of the panel or by the clock. When the plugin has changed its data in
 * it, finished pages kept for visitors are made again. Visits alone do not cause this, because a
 * plugin that counts them would empty the store all the time; `api.changed()` is for those that need it.
 */
async function acting<T>(slug: string, work: () => Promise<T>): Promise<T> {
  written.delete(slug);
  try {
    return await work();
  } finally {
    if (written.delete(slug)) await touchContent();
  }
}

/** What a process may ask for. The needs are checked here and not on its side, where they could be passed by. */
function answerer(slug: string, needs: () => PackageNeeds) {
  const api = apiFor(slug);
  const folder = (): string => {
    demand('files', slug);
    return dataDir('plugins', slug, 'files');
  };
  const file = (name: unknown): string => {
    if (typeof name !== 'string' || !FILE.test(name)) throw new Error('Nazwa pliku może mieć litery, cyfry, kropki i myślniki.');
    return path.join(folder(), name);
  };
  const may = (kind: LibraryNeed): void => {
    if (!needs()[kind])
      throw new Error(t('Wtyczka {name} nie zadeklarowała, że potrzebuje: {what}.', { name: slug, what: libraryNeed(kind) }));
  };
  const work: Record<string, (...args: unknown[]) => unknown> = {
    'settings.save': (values) => api.saveSettings(dataOf(values)),
    'job.add': (kind, label, data) => api.addJob(String(kind), String(label), data),
    'job.report': () => null,
    'site.changed': () => touchContent(),
    ...libraryWork(needs, may),
    notice: (notice) => {
      if (!notice) return api.notice(null);
      const { type, text, values, link } = dataOf(notice);
      api.notice({
        type: (['error', 'warning', 'success', 'info'] as const).find((one) => one === type) ?? 'info',
        text: String(text ?? '').slice(0, 500),
        ...(isData(values)
          ? { values: Object.fromEntries(Object.entries(values).map(([name, one]) => [name, typeof one === 'number' ? one : String(one)])) }
          : {}),
        ...(isData(link) ? { link: { screen: String(link.screen ?? ''), label: String(link.label ?? '').slice(0, 100) } } : {}),
      });
    },
    send: (channel, label, data) => api.send(String(channel), String(label).slice(0, 200), data),
    'records.add': (kind, data, ref) => api.records.add(String(kind), data, String(ref ?? '')),
    'records.list': (kind, options) => api.records.list(String(kind), dataOf(options)),
    'records.count': (kind, options) => api.records.count(String(kind), dataOf(options)),
    'records.remove': (id) => api.records.remove(Number(id)),
    'records.prune': (kind, before) => api.records.prune(String(kind), String(before)),
    'table.insert': (name, values) => tableApi(slug, String(name)).insert(dataOf(values)),
    'table.find': (name, where, options) => tableApi(slug, String(name)).find(dataOf(where), dataOf(options)),
    'table.count': (name, where) => tableApi(slug, String(name)).count(dataOf(where)),
    'table.update': (name, where, values) => tableApi(slug, String(name)).update(dataOf(where), dataOf(values)),
    'table.remove': (name, where) => tableApi(slug, String(name)).remove(dataOf(where)),
    'files.list': () => readdirSync(folder()),
    'files.read': (name) => (existsSync(file(name)) ? readFileSync(file(name)).toString('base64') : null),
    'files.remove': (name) => {
      rmSync(file(name), { force: true });
    },
    'files.write': (name, data) => {
      const bytes = Buffer.from(String(data), 'base64');
      const total = readdirSync(folder()).reduce((sum, one) => sum + statSync(path.join(folder(), one)).size, 0);
      if (bytes.length + total > 200 * 1048576) throw new Error('Wtyczka zajęła już 200 MB.');
      writeFileSync(file(name), bytes);
    },
    users: async () => (await api.users()).map((user) => ({ ...seenUser(user), email: user.email })),
    mail: async (letter) => {
      const { to, subject, html, text, replyTo } = dataOf(letter);
      demand('mail', slug);
      await sendMail({
        to: String(to),
        subject: String(subject).slice(0, 300),
        html: safeHtml(String(html ?? '')),
        ...(text ? { text: String(text) } : {}),
        ...(replyTo ? { replyTo: String(replyTo) } : {}),
      });
    },
    'posts.list': async (query) => {
      const { type = 'post', search, term, page = 1, perPage = 20, order, status } = dataOf(query);
      const names = contentTypes().map((item) => item.name);
      const wanted = [type]
        .flat()
        .map(String)
        .filter((name) => names.includes(name));
      if (!wanted.length) throw new Error('Nieznany typ treści.');
      if (status && status !== 'publish') may('content');
      const found = await queryPosts({
        type: wanted,
        search,
        term,
        page,
        perPage: Math.min(100, Number(perPage) || 20),
        order,
        ...(status && status !== 'publish' ? { status } : {}),
        open: !needs().content,
      } as QueryArgs);
      return {
        items: found.posts.map((post) => knownPost(post, needs())),
        total: found.total,
        pages: found.pages,
      };
    },
    'posts.get': async (id) => {
      const post = await findPost(Number(id));
      if (!post || !contentTypes().some((item) => item.name === post.type)) return null;
      if (!needs().content && (post.status !== 'publish' || post.password || post.closed)) return null;
      return knownPost(post, needs());
    },
    'posts.save': async (data, id) => {
      may('content');
      const { type, title, content, excerpt, status, slug: address, language: code, meta, terms, featured_id, published_at } = dataOf(data);
      const current = id ? await findPost(Number(id)) : null;
      const kind = current?.type ?? String(type ?? 'post');
      if (!contentTypes().some((item) => item.name === kind)) throw new Error('Nieznany typ treści.');
      const given = Object.fromEntries(
        Object.entries({ title, content, excerpt, status, slug: address, language: code, meta, terms, featured_id, published_at }).filter(
          ([, value]) => value !== undefined,
        ),
      );
      return seenPost(await savePost({ ...(current ? {} : { type: kind }), ...given } as PostInput, current?.id));
    },
    fetch: async (request) => {
      const { url, method, headers, body, redirect } = dataOf(request) as Omit<Outgoing, 'body'> & { url?: unknown; body?: string };
      const allow = (host: string): void => {
        if (!allowsHost(needs().network ?? [], host)) throw new Error(t('Wtyczka nie może łączyć się z adresem {host}.', { host }));
      };
      const answer = await requestOutside(String(url), {
        method: String(method ?? 'GET').toUpperCase(),
        headers: headers ?? {},
        redirect,
        limit: MOST_ANSWER,
        allow,
        ...(body ? { body: Buffer.from(body, 'base64') } : {}),
      });
      return {
        ...answer,
        headers: Object.fromEntries(
          Object.entries(answer.headers).filter(([name]) => !['content-encoding', 'content-length', 'transfer-encoding'].includes(name)),
        ),
        body: answer.body.toString('base64'),
      };
    },
  };
  return async (method: string, args: unknown[]): Promise<unknown> => {
    if (!Object.hasOwn(work, method)) throw new Error('Nieznana operacja.');
    if (WRITES.test(method)) written.add(slug);
    return asOwner(slug, async () => work[method](...args));
  };
}

/** How well this server closes packaged plugins in, found out by a trial. */
export const cageReport = (): Promise<CageReport> => findCage(runners());
export const isClosedOnly = (): boolean => option('packages_closed');
/** The result of the trial in plain words, for the screens of the panel. */
export function cageText({ level, limits }: CageReport): { tone: 'ok' | 'pending' | 'bad'; short: string; text: string } {
  const more = limits ? ` ${t('System pilnuje też ich pamięci i procesora.')}` : '';
  return level === 'system'
    ? {
        tone: 'ok',
        short: t('zamknięta przez system'),
        text: `${t('Ten serwer zamyka wtyczki przez system. W próbie obcy program nie dostał się ani do sieci, ani do cudzych plików, nawet z pominięciem zabezpieczeń Node.js.')}${more}`,
      }
    : level === 'node'
      ? {
          tone: 'pending',
          short: t('zamknięta przez Node.js'),
          text: `${t('Ten serwer nie pozwala zamknąć wtyczek przez system. Sieci, plików i programów pilnuje sam Node.js: w próbie obcy program do nich nie doszedł, ale luka w Node.js mogłaby mu to umożliwić.')}${more}`,
        }
      : {
          tone: 'bad',
          short: t('zamknięta tylko częściowo'),
          text: `${t('Na tym serwerze złośliwa wtyczka mogłaby wysyłać dane do sieci. Zmień Node.js na wersję 26 albo włącz zamknięcie przez system.')}${more}`,
        };
}
/** The wall for a plugin. The owner may ask that nothing runs without one made by the system. */
async function allowedCage(): Promise<Cage> {
  const { cage, level } = await cageReport();
  if (option('packages_closed') && level !== 'system')
    throw new Error('Ten serwer nie zamyka wtyczek przez system, a ustawienia tego wymagają.');
  return cage;
}
const FALLS = 3;
/** Calls a function of a plugin in its process, starting the process when needed. */
async function call<T>(slug: string, key: string, args: unknown[], wait: number): Promise<T> {
  const mine = installed()[slug];
  if (!mine) throw new Error('Nie ma takiej wtyczki.');
  let running = boxes().get(slug);
  if (running && running.version !== mine.manifest.version) {
    running.box.stop();
    boxes().delete(slug);
    running = undefined;
  }
  if (!running) {
    const { version } = mine.manifest;
    const folder = await filesOf(slug, version);
    // Another visit may have started it while the files were looked for.
    running = boxes().get(slug) ?? {
      version,
      folder,
      box: new Box({
        folder,
        runners: runners(),
        answer: answerer(slug, () => installed()[slug]?.manifest.needs ?? {}),
        log: (text) => console.log(`[${slug}]`, text),
        cage: allowedCage,
      }),
    };
    boxes().set(slug, running);
  }
  const code = language();
  const context: CallContext = {
    settings: apiFor(slug).settings(),
    texts: textsOf(slug, code),
    site: { url: siteUrl(''), language: code, name: option('site_title') },
  };
  try {
    return await running.box.call<T>(key, args, context, wait);
  } finally {
    if (running.box.falls.length >= FALLS) {
      const box = running.box;
      box.falls = [];
      void rest(slug).catch((error) => console.error('[packages]', error));
    }
  }
}
/** Texts of a package in a language: those of its author, and over them those that came later from the community. */
const read = new Map<string, Record<string, string>>();
function textsOf(slug: string, code: string): Record<string, string> {
  const mine = installed()[slug];
  if (!mine) return {};
  const file = path.join(folderOf(slug, mine.manifest.version), 'lang', `${code}.json`);
  if (!read.has(file)) {
    let texts = {};
    try {
      texts = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      /* This language is not in the package. */
    }
    read.set(file, texts);
  }
  return { ...read.get(file), ...mine.translations?.[code] };
}
/** All texts of packaged plugins, for labels that the panel and the site print themselves. */
export const packageText = (text: string, code: string): string | undefined => {
  for (const slug of Object.keys(installed())) {
    const found = textsOf(slug, code)[text];
    if (found) return found;
  }
  return undefined;
};

alsoFrom((text, code) => packageText(text, code));

/** A plugin that keeps falling goes back to its previous version when it was updated a moment ago, and otherwise rests. */
async function rest(slug: string): Promise<void> {
  const mine = installed()[slug];
  if (!mine) return;
  if (mine.previous && Date.now() - Date.parse(mine.at) < 864e5) {
    await goBackPackage(slug);
    await setOption('packages_told', {
      ...option<Record<string, string>>('packages_told', {}),
      [slug]: t('Nowa wersja wtyczki {name} przewracała się, więc wróciła poprzednia.', { name: mine.manifest.name }),
    });
    return;
  }
  await setOption(
    'active_plugins',
    option('active_plugins').filter((item) => item !== slug),
  );
  await setOption('packages_told', {
    ...option<Record<string, string>>('packages_told', {}),
    [slug]: t('Wtyczka {name} przewróciła się kilka razy z rzędu, więc jest wyłączona.', { name: mine.manifest.name }),
  });
  syncPlugins();
}
export const packageNews = (): [string, string][] => Object.entries(option<Record<string, string>>('packages_told', {}));
export const forgetNews = async (slug: string): Promise<void> => {
  const { [slug]: _, ...others } = option<Record<string, string>>('packages_told', {});
  await setOption('packages_told', others);
};

const page = (context: Data): Data => {
  const { kind = '', title = '', post } = dataOf(context.query);
  return { url: context.url instanceof URL ? context.url.href : '', kind, title, post: dataOf(post).id ?? null };
};
const HEADERS = ['content-type', 'cache-control', 'location', 'content-disposition', 'retry-after'];
/** A plugin of the application that passes everything on to the process of the packaged one. */
function pluginOf(slug: string, { manifest }: Installed): Plugin {
  const { things, needs } = manifest;
  const html = (text: unknown): string => (needs.scripts ? String(text ?? '') : safeHtml(String(text ?? ''), slug));
  return {
    slug,
    name: manifest.name,
    version: manifest.version,
    author: manifest.author,
    description: manifest.description,
    needs,
    provides: manifest.provides,
    settings: manifest.settings,
    register(api) {
      const later = (work: Promise<unknown>): void => void work.catch((error) => console.error(`[${slug}]`, error.message));
      for (const { name, key } of things.actions)
        if (Object.hasOwn(ACTIONS, name) || /^[a-z-]+:[a-z-]+$/.test(name))
          api.addAction(name as keyof Actions & string, (...all: unknown[]) => {
            const args = needs.content ? all : all.map((one) => (isPost(one) ? { ...one, content: openContent(one) } : one));
            later(call(slug, key, ACTIONS[name]?.(args, needs) ?? args.map(plainArgument), 10_000));
          });
      for (const { name, priority, key } of things.filters) {
        const shape = FILTERS[name];
        if (!shape || (shape.scripts && !needs.scripts) || (shape.content && !needs.content)) continue;
        api.addFilter(
          name as keyof Filters & string,
          async (value: unknown, ...rest: unknown[]) => {
            const made = await call<unknown>(
              slug,
              key,
              [
                value,
                ...(await Promise.all(
                  rest.map((one) => (isPost(one) ? shownPost(one) : isData(one) && one.query ? page(one) : plainArgument(one))),
                )),
              ],
              1500,
            );
            return shape.accept(made, value, (text) => (needs.scripts ? text : mergeHtml(String(value), text, slug))) as never;
          },
          priority,
        );
      }
      for (const { name, key } of things.shortcodes)
        api.addShortcode(name, async (attributes, content, post) =>
          html(await call(slug, key, [attributes, content, post ? await shownPost(post) : null], 3000)),
        );
      for (const { key, ...block } of things.blocks)
        api.addBlock({
          ...block,
          fields: block.fields ?? [],
          render: async (attributes: Data, post: Post | null) =>
            html(await call(slug, key, [attributes, post ? await shownPost(post) : null], 3000)),
        } as Parameters<typeof api.addBlock>[0]);
      for (const { key, actions, ...screen } of things.screens)
        api.addScreen({
          ...screen,
          slug: screen.slug,
          label: String(screen.label ?? screen.slug),
          render: async ({ url, user }) => safeHtml(await call(slug, key, [{ url: url.href, user: seenUser(user) }], 10_000), slug),
          actions: Object.fromEntries(
            Object.entries(actions).map(([name, one]) => [
              name,
              async (form, { url, user }) => {
                const said = await acting(slug, () =>
                  call<string | null>(
                    slug,
                    one,
                    [
                      {
                        form: [...form].filter((pair): pair is [string, string] => typeof pair[1] === 'string'),
                        url: url.href,
                        user: seenUser(user),
                      },
                    ],
                    20_000,
                  ),
                );
                return said ? String(said).slice(0, 500) : undefined;
              },
            ]),
          ),
        });
      for (const { path: address, foreign, key } of things.routes)
        api.addRoute(address, async (context) => routeAnswer(slug, key, context, !!needs.scripts), { foreign });
      if (needs.schedule)
        for (const { name, label, cron, key } of things.tasks)
          api.schedule(name, label, () => acting(slug, () => call(slug, key, [], 5 * 6e4))).cron(cron);
      if (needs.schedule)
        for (const { kind, key } of things.jobs)
          api.handleJob(kind, async ({ id, data, state, until }) => {
            const answer = await acting(slug, () => call<unknown>(slug, key, [{ id, data, state, until }], 9e4));
            const { state: next, more } = dataOf(answer);
            if (isData(next)) Object.assign(state, next);
            return more ? MORE : typeof answer === 'string' ? answer : undefined;
          });
      for (const { title, fields, where } of things.fields) api.addPostFields(title, fields, where);
      for (const type of things.types) if (type?.name && !contentTypes().some((item) => item.name === type.name)) api.addType(type);
      for (const item of things.taxonomies) api.addTaxonomy(item);
      for (const item of things.capabilities)
        api.addCapability({ name: `${slug}-${String(item.name)}`, label: String(item.label ?? item.name), help: item.help });
      for (const { name, label, key } of things.postActions)
        api.addPostAction({
          name,
          label,
          run: async (post, user) =>
            String((await acting(slug, () => call(slug, key, [knownPost(post, needs), seenUser(user)], 20_000))) ?? t('Gotowe.')),
        });
      for (const { key, ...command } of things.commands ?? [])
        api.addCommand({
          name: String(command.name),
          label: String(command.label ?? command.name),
          words: String(command.words ?? ''),
          icon: command.icon,
          url: command.url,
          capability: command.capability as KnownCapability | undefined,
          ...(key && {
            run: async (user) => String((await acting(slug, () => call(slug, key, [seenUser(user)], 20_000))) ?? t('Gotowe.')),
          }),
        });
      for (const { key, ...widget } of things.widgets ?? [])
        api.addWidget({
          ...widget,
          fields: widget.fields ?? [],
          render: async (settings, address) => html(await call(slug, key, [settings, address], 3000)),
        });
      for (const { key, ...tile } of things.tiles ?? [])
        api.addTile({
          ...(tile as Omit<Tile, 'render'>),
          render: async ({ user }) => safeHtml(String((await call(slug, key, [{ user: seenUser(user) }], 5000)) ?? ''), slug),
        });
      for (const { name, key } of things.live ?? [])
        api.addLivePart(name, async ({ user, path: address }, argument) =>
          html(await call(slug, key, [{ user: seenUser(user), path: address }, argument], 3000)),
        );
      if (needs.tools)
        for (const { key, capability, ...tool } of things.tools ?? [])
          api.addTool({
            ...(tool as Omit<Tool, 'run'>),
            title: String(tool.title ?? tool.name).slice(0, 200),
            description: String(tool.description ?? '').slice(0, 2000),
            writes: !!(tool.writes || tool.destructive),
            allowed: (user) => can(user, (capability ?? 'manage_options') as KnownCapability),
            run: (args, { user }) => acting(slug, () => call(slug, key, [args, { user: seenUser(user) }], 30_000)),
          });
      if (needs.events?.length && things.events?.length)
        api.onEvent((event, data) => {
          if (needs.events!.includes(event))
            for (const { key } of things.events!) later(call(slug, key, [event, plainArgument(data)], 10_000));
        });
      for (const { name, key } of things.channels ?? [])
        api.addChannel(name, async (data) => {
          const { refused } = dataOf(await call<unknown>(slug, key, [data], 30_000));
          if (refused) throw new Refused(String(refused).slice(0, 300));
        });
      if (needs.scripts) {
        for (const [name, type] of [
          ['client.js', 'text/javascript; charset=utf-8'],
          ['style.css', 'text/css; charset=utf-8'],
        ] as const)
          api.addRoute(name, async () => {
            const folder = await filesOf(slug, manifest.version);
            return existsSync(path.join(folder, name))
              ? new Response(readFileSync(path.join(folder, name)), {
                  headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' },
                })
              : new Response(null, { status: 404 });
          });
        api.addFilter('footer', async (text) => {
          const folder = await filesOf(slug, manifest.version);
          return `${text}${existsSync(path.join(folder, 'style.css')) ? `<link rel="stylesheet" href="/pressa/${slug}/style.css?v=${manifest.version}">` : ''}${existsSync(path.join(folder, 'client.js')) ? `<script type="module" src="/pressa/${slug}/client.js?v=${manifest.version}"></script>` : ''}`;
        });
      }
    },
  };
}
const plainArgument = (value: unknown): unknown => {
  try {
    return JSON.parse(JSON.stringify(value ?? null));
  } catch {
    return null;
  }
};
async function routeAnswer(
  slug: string,
  key: string,
  { request, url, user, address }: RequestContext,
  scripts: boolean,
): Promise<Response> {
  const body = ['GET', 'HEAD'].includes(request.method) ? null : Buffer.from(await request.arrayBuffer());
  if (body && body.length > 5 * 1048576) return new Response(null, { status: 413 });
  // Cookies would let a plugin act as the person who is signed in, so it learns only who that is.
  const headers = Object.fromEntries([...request.headers].filter(([name]) => !['cookie', 'authorization'].includes(name)));
  const answer = await call<{ status: number; headers: Record<string, string>; body: string }>(
    slug,
    key,
    [{ url: url.href, method: request.method, headers, body: body?.toString('base64') ?? null, user: seenUser(user), address }],
    15_000,
  );
  const given = new Headers(Object.entries(answer.headers ?? {}).filter(([name]) => HEADERS.includes(name.toLowerCase())));
  given.set('X-Content-Type-Options', 'nosniff');
  // A page from this address would otherwise run with the rights of the site.
  if (!scripts)
    given.set(
      'Content-Security-Policy',
      "sandbox allow-forms allow-popups; default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; form-action 'self'",
    );
  const status = Number.isInteger(answer.status) && answer.status >= 200 && answer.status < 600 ? answer.status : 200;
  return new Response([204, 304].includes(status) ? null : Buffer.from(answer.body ?? '', 'base64'), { status, headers: given });
}

/** Packaged plugins as the application sees them; made again only when the list has changed. */
export function packagedPlugins(): Plugin[] {
  const from = option<Record<string, Installed> | null>('packages', null);
  if (!from) return [];
  if (store.__pressaPackages?.from !== from)
    store.__pressaPackages = { from, list: Object.entries(from).map(([slug, item]) => pluginOf(slug, item)) };
  return store.__pressaPackages.list;
}
/** Whether a process of an earlier version still works for a plugin, for example after an update on another server. */
export const isOutdated = (slug: string): boolean => {
  const running = boxes().get(slug);
  return !!running && running.version !== installed()[slug]?.manifest.version;
};
export function stopBox(slug: string): void {
  boxes().get(slug)?.box.stop();
  boxes().delete(slug);
}

export interface Proposal {
  manifest: Manifest;
  key: string;
  /** The version that is here now. */ from: string;
  newKey: boolean;
  needs: string[];
  addedNeeds: string[];
  problem: string;
}
const wants = (needs: PackageNeeds = {}): string[] => [
  ...describeNeeds(needs),
  ...(['content', 'media', 'comments', 'tools'] as const).filter((kind) => needs[kind]).map((kind) => libraryNeed(kind)),
  ...(needs.events?.length ? [libraryNeed('events', needs)] : []),
  ...(needs.scripts ? [t('własne skrypty na stronach witryny')] : []),
];
export const packageNeeds = wants;
/** Says what a file would install, before anything is changed. */
export function propose(data: Buffer): Proposal {
  const { manifest, key } = open(data);
  const now_ = installed()[manifest.slug];
  const before = new Set(now_ ? wants(now_.manifest.needs) : []);
  const bad = badVersion(manifest.slug, manifest.version, key);
  const problem = bad
    ? t('Tej wersji nie wolno instalować. {reason}', { reason: badReason(bad) })
    : !now_ && findPlugin(manifest.slug)
      ? t('Wtyczka o tej nazwie jest częścią Pressy.')
      : !fits(VERSION, manifest.pressa)
        ? t('Ta wersja wymaga Pressy {range}, a tu jest {version}.', { range: manifest.pressa, version: VERSION })
        : now_ && !newer(manifest.version, now_.manifest.version) && manifest.version !== now_.manifest.version
          ? t('Tu jest już nowsza wersja: {version}.', { version: now_.manifest.version })
          : '';
  return {
    manifest,
    key,
    from: now_?.manifest.version ?? '',
    newKey: !!now_ && now_.key !== key,
    needs: wants(manifest.needs),
    addedNeeds: now_ ? wants(manifest.needs).filter((item) => !before.has(item)) : [],
    problem,
  };
}
/** Installs or updates a plugin from its file. `agreed` holds the key the administrator has agreed to when it is not the one from before. */
export async function installPackage(
  data: Buffer,
  { agreedKey = '', agreedNeeds = false }: { agreedKey?: string; agreedNeeds?: boolean } = {},
): Promise<Installed> {
  const proposal = propose(data);
  const { manifest, key } = proposal;
  if (proposal.problem) throw new Error(proposal.problem);
  if (proposal.newKey && agreedKey !== key) throw new Error('Tę wersję podpisał ktoś inny niż dotąd. Potwierdź nowego właściciela.');
  if (proposal.addedNeeds.length && !agreedNeeds) throw new Error('Ta wersja chce więcej niż dotąd. Potwierdź nowe uprawnienia.');
  const { slug, version } = manifest;
  const before = installed()[slug];
  rmSync(folderOf(slug, version), { recursive: true, force: true });
  unpack(open(data), folderOf(slug, version));
  // It has to start once before it takes the place of the version that works.
  const trial = new Box({
    folder: folderOf(slug, version),
    runners: runners(),
    answer: async () => {
      throw new Error('Wtyczka nie może niczego żądać przy starcie.');
    },
    cage: allowedCage,
  });
  try {
    const { about } = await trial.start();
    if (about.slug !== slug) throw new Error('Wtyczka w paczce ma inną nazwę niż w opisie.');
  } catch (error) {
    rmSync(folderOf(slug, version), { recursive: true, force: true });
    throw new Error(t('Wtyczka nie wystartowała: {problem}', { problem: (error as Error).message }), { cause: error });
  } finally {
    trial.stop();
  }
  await syncTables(slug, manifest.tables);
  const row =
    before && before.manifest.version !== version
      ? await get<{ archive: string }>('SELECT archive FROM {packages} WHERE slug = ?', slug)
      : undefined;
  await upsert('packages', ['slug'], {
    slug,
    version,
    archive: data.toString('base64'),
    previous: row?.archive ?? null,
    installed_at: now(),
  });
  const item: Installed = {
    manifest,
    key,
    at: now(),
    previous: row ? before!.manifest.version : '',
    ...(before?.translations ? { translations: before.translations } : {}),
  };
  stopPlugin(slug);
  await setOption('packages', { ...installed(), [slug]: item });
  // Secrets and other settings stay; fields that are new get their defaults.
  if (before) await setOption(`plugin_${slug}`, withDefaults(settingsFields(findPlugin(slug)!), option(`plugin_${slug}`, {})));
  syncPlugins();
  for (const old of readdirSync(path.dirname(folderOf(slug, version))))
    if (![version, item.previous].includes(old))
      rmSync(path.join(path.dirname(folderOf(slug, version)), old), { recursive: true, force: true });
  if (before && before.manifest.version !== version)
    await call(slug, 'migrate', [before.manifest.version], 5 * 6e4).catch((error) => {
      if (error.message !== 'unknown') throw error;
    });
  return item;
}
/** Brings the previous version back. Data and settings stay, because a version may only add to its tables. */
export async function goBackPackage(slug: string): Promise<string> {
  const row = await get<{ previous: string | null }>('SELECT previous FROM {packages} WHERE slug = ?', slug);
  if (!row?.previous) throw new Error('Nie ma poprzedniej wersji tej wtyczki.');
  const { manifest, key } = open(Buffer.from(row.previous, 'base64'));
  const bad = badVersion(slug, manifest.version, key);
  if (bad) throw new Error(t('Tej wersji nie wolno instalować. {reason}', { reason: badReason(bad) }));
  await upsert('packages', ['slug'], { slug, version: manifest.version, archive: row.previous, previous: null, installed_at: now() });
  stopPlugin(slug);
  const { translations } = installed()[slug] ?? {};
  await setOption('packages', {
    ...installed(),
    [slug]: { manifest, key, at: now(), previous: '', ...(translations ? { translations } : {}) } satisfies Installed,
  });
  syncPlugins();
  return manifest.version;
}
/** Takes a packaged plugin away. Its data stays until somebody removes it on the plugin screen. */
export async function removePackage(slug: string): Promise<void> {
  if (!isPackaged(slug)) throw new Error('Nie ma takiej wtyczki.');
  await setOption(
    'active_plugins',
    option('active_plugins').filter((item) => item !== slug),
  );
  syncPlugins();
  stopBox(slug);
  await setOption('packages', Object.fromEntries(Object.entries(installed()).filter(([name]) => name !== slug)));
  await run('DELETE FROM {packages} WHERE slug = ?', slug);
  rmSync(path.join(packageDir(), slug), { recursive: true, force: true });
}
export const forgetTables = dropTables;
/** Packaged plugins that a version of Pressa would leave behind. */
export const leftBehind = (version: string): string[] =>
  Object.values(installed())
    .filter(({ manifest }) => !fits(version, manifest.pressa))
    .map(({ manifest }) => `${manifest.name} ${manifest.version}`)
    .concat(
      Object.entries(installedThemes()).flatMap(([slug, { manifest }]) =>
        slug.endsWith(WAITING) || fits(version, manifest.pressa) ? [] : [`${manifest.name} ${manifest.version}`],
      ),
    );
