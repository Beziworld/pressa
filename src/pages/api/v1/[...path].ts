import { subscribe, subscriptions, unsubscribe } from '@/core/happenings';
import { can } from '@/core/users';
import type { APIContext, APIRoute } from 'astro';
import { mainLanguage, withLanguage } from '@/core/i18n';
import { openapi } from '@/core/api-description';
import { EVENTS, eventsAfter, eventStream, isFull, lastEvent } from '@/core/events';
import { previewEntry, previewStream } from '@/core/headless';
import { once } from '@/core/once';
import { option } from '@/core/options';
import {
  about,
  authenticate,
  createEntry,
  deleteEntry,
  entryJson,
  explain,
  findEntry,
  listAuthors,
  listEntries,
  listTerms,
  mediaFolders,
  publisher,
  Refusal,
  searchMedia,
  updateEntry,
  uploadMedia,
  within,
  writer,
} from '@/core/service';
import {
  changeComment,
  createMenu,
  createTerm,
  describeMedia,
  listDiscussion,
  listMenus,
  navigation,
  readMenu,
  removeComment,
  removeMedia,
  removeMenu,
  removeTerm,
  updateMenu,
  updateTerm,
  writeComment,
} from '@/core/service-site';

const HEADERS = { 'Access-Control-Allow-Origin': '*' };
const send = (data: unknown, status = 200): Response => Response.json(data, { status, headers: HEADERS });

/**
 * REST API. Without a key it serves published content only. A key from the Security screen acts
 * as its account: `Authorization: Bearer pressa_...`.
 *
 * GET    /api/v1                           types, taxonomies and languages
 * GET    /api/v1/content/{type}            list: page, per_page, search, term, author, sort, order, language, status (with a key)
 * GET    /api/v1/content/{type}/{id|slug}  one entry with content and custom fields
 * POST   /api/v1/content/{type}            new entry
 * PATCH  /api/v1/content/{type}/{id}       changes the given properties
 * DELETE /api/v1/content/{type}/{id}       moves the entry to the trash
 * GET    /api/v1/terms/{taxonomy}, /api/v1/authors
 * POST, PATCH, DELETE /api/v1/terms/{taxonomy}/{id}, /api/v1/media/{id}, /api/v1/menus/{id}, /api/v1/comments/{id}
 * GET    /api/v1/navigation/{place}        finished links of a menu
 * GET    /api/v1/media                     library (with a key): search, folder, page, per_page; POST uploads the field `file` of a form
 * GET    /api/v1/events                    what has changed: server-sent events, or a list `after` a number
 * GET    /api/v1/preview                   unsaved text of one entry, with a pass from the editor; /events follows it
 * GET    /api/v1/openapi.json              this list for programs
 * GET    /api/v1/folders                   folders of the library (with a key)
 */
async function respond({ params, url, request, locals }: APIContext): Promise<Response> {
  if (!option('api_rest')) throw new Refusal(404, 'To API jest wyłączone.');
  const [resource, name = '', key] = (params.path ?? '').split('/').filter(Boolean);
  const { method } = request;
  const token = url.searchParams.get('token') ?? /^Bearer\s+(preview\.\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  // A pass of a preview opens one entry and nothing else, so it never becomes a key.
  if (resource === 'preview' && method === 'GET') {
    const wide = { ...HEADERS, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
    if (name === 'events') return previewStream(token ?? '', request.signal);
    if (!name) return Response.json(await previewEntry(token ?? ''), { headers: wide });
  }
  if (resource === 'openapi.json' && method === 'GET') return send(openapi());
  const access = await authenticate(request, locals.address, 'REST');
  const text = (param: string): string | undefined => url.searchParams.get(param) ?? undefined;
  const number = (param: string): number | undefined => Math.floor(Number(url.searchParams.get(param))) || undefined;

  // Names of requests belong to one account, so nobody reads an answer meant for somebody else.
  const whose = (): string => String(writer(access)!.id);

  const id = (value = ''): number => {
    if (!/^\d{1,15}$/.test(value)) throw new Refusal(404, 'Nie znaleziono zasobu.');
    return Number(value);
  };
  const gone = async (work: Promise<void>): Promise<Response> => {
    await work;
    return new Response(null, { status: 204, headers: HEADERS });
  };
  const made = (work: (data: Record<string, unknown>) => Promise<unknown>, status = 201): Promise<Response> =>
    once(request, whose(), async () => send(await work(await body(request)), status));

  if (!resource && method === 'GET') return send(about());
  if (resource === 'terms' && method === 'POST' && !key) return made((data) => createTerm(access, name, data));
  if (resource === 'terms' && method === 'PATCH' && key) return made((data) => updateTerm(access, name, id(key), data), 200);
  if (resource === 'terms' && method === 'DELETE' && key) return gone(removeTerm(access, name, id(key)));
  if (resource === 'media' && method === 'PATCH' && name) return made((data) => describeMedia(access, id(name), data), 200);
  if (resource === 'media' && method === 'DELETE' && name) return gone(removeMedia(access, id(name)));
  if (resource === 'navigation' && method === 'GET' && name) return send({ items: await navigation(access, name, text('language')) });
  if (resource === 'menus') {
    if (method === 'GET') return send(name ? await readMenu(access, id(name)) : { items: await listMenus(access) });
    if (method === 'POST' && !name) return made((data) => createMenu(access, data));
    if (method === 'PATCH' && name) return made((data) => updateMenu(access, id(name), data), 200);
    if (method === 'DELETE' && name) return gone(removeMenu(access, id(name)));
  }
  if (resource === 'comments') {
    if (method === 'GET' && !name)
      return send(
        await listDiscussion(access, {
          entry: number('entry'),
          status: text('status'),
          page: number('page'),
          per_page: number('per_page'),
        }),
      );
    if (method === 'POST' && !name) return made((data) => writeComment(access, data));
    if (method === 'PATCH' && name) return made((data) => changeComment(access, id(name), data), 200);
    if (method === 'DELETE' && name) return gone(removeComment(access, id(name)));
  }
  if (resource === 'content') {
    if (method === 'POST' && !key)
      return once(request, whose(), async () =>
        send(await entryJson(access, await createEntry(access, name, await body(request)), true), 201),
      );
    if (method === 'GET' && key) return send(await entryJson(access, await findEntry(access, name, key), true));
    if (method === 'PATCH' && key)
      return once(request, whose(), async () =>
        send(await entryJson(access, await updateEntry(access, name, key, await body(request)), true)),
      );
    if (method === 'DELETE' && key) {
      await deleteEntry(access, name, key);
      return new Response(null, { status: 204, headers: HEADERS });
    }
    if (method === 'GET') {
      const result = await listEntries(access, {
        type: name,
        search: text('search'),
        term: [url.searchParams.get('terms') ?? '', number('term') ?? '']
          .join(',')
          .split(',')
          .map(Number)
          .filter(Number.isSafeInteger)
          .filter(Boolean)
          .slice(0, 50),
        author: number('author'),
        page: number('page'),
        per_page: number('per_page'),
        sort: text('sort'),
        order: text('order'),
        status: text('status'),
        language: text('language'),
      });
      return send({
        items: await Promise.all(result.posts.map((post) => entryJson(access, post, false))),
        page: result.page,
        pages: result.pages,
        total: result.total,
      });
    }
  }
  if (resource === 'events' && !name && method === 'GET') {
    const given = request.headers.get('last-event-id') ?? text('after');
    const after = given === undefined || !/^\d{1,15}$/.test(given) ? null : Number(given);
    const names = (text('names') ?? '').split(',').filter(Boolean);
    if (names.some((item) => !(EVENTS as readonly string[]).includes(item))) throw new Refusal(422, 'Nieznana nazwa zdarzenia.');
    // Hostings that cut long connections off can ask from time to time instead.
    if (!request.headers.get('accept')?.includes('text/event-stream')) {
      const items = after === null ? [] : await eventsAfter(after);
      return send({
        items: items.filter((item) => !names.length || names.includes(item.name)),
        last: items.at(-1)?.id ?? after ?? (await lastEvent()),
      });
    }
    if (isFull()) throw new Refusal(503, 'Za dużo otwartych połączeń. Spróbuj za chwilę.');
    return eventStream(request.signal, after, names);
  }
  if (resource === 'media' && !name && method === 'GET')
    return send(
      await searchMedia(access, {
        search: text('search'),
        folder: text('folder') === undefined ? undefined : Math.floor(Number(text('folder'))) || 0,
        page: number('page'),
        per_page: number('per_page'),
      }),
    );
  if (resource === 'media' && !name && method === 'POST')
    return once(request, whose(), async () => {
      const form = await request.formData().catch(() => null);
      const file = form?.get('file');
      if (!form || !(file instanceof File)) throw new Refusal(400, 'Wyślij plik w polu „file” formularza.');
      return send(
        await uploadMedia(access, file.name, Buffer.from(await file.arrayBuffer()), {
          alt: String(form.get('alt') ?? ''),
          title: String(form.get('title') ?? ''),
          folder: Math.floor(Number(form.get('folder'))) || undefined,
        }),
        201,
      );
    });
  if (resource === 'hooks') {
    within(access, 'hooks');
    // Everything said here leaves the site, so a key for drafts is not enough.
    const user = method === 'GET' ? access.user : publisher(access);
    // What comes this way holds data of people who wrote to the site or bought something.
    if (!can(user, 'manage_options')) throw new Refusal(user ? 403 : 401, 'Nie masz uprawnień do tej operacji.');
    if (method === 'GET' && !name)
      return send({ items: subscriptions().map(({ id, url: address, event, created_at }) => ({ id, url: address, event, created_at })) });
    if (method === 'POST' && !name) {
      const { url: address = '', event = '' } = await body(request);
      return send(await subscribe(String(address), String(event), user!.id), 201);
    }
    if (method === 'DELETE' && name) {
      if (!(await unsubscribe(name))) throw new Refusal(404, 'Nie znaleziono zasobu.');
      return new Response(null, { status: 204, headers: HEADERS });
    }
  }
  if (method === 'GET' && resource === 'folders') return send({ items: await mediaFolders(access) });
  if (method === 'GET' && resource === 'terms') return send({ items: await listTerms(name, access) });
  if (method === 'GET' && resource === 'authors') return send({ items: await listAuthors() });
  throw method === 'GET' ? new Refusal(404, 'Nie znaleziono zasobu.') : new Refusal(405, 'Ten adres nie obsługuje tej metody.');
}
async function body(request: Request): Promise<Record<string, unknown>> {
  const data: unknown = await request.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Refusal(400, 'Wyślij obiekt JSON.');
  return data as Record<string, unknown>;
}

export const OPTIONS: APIRoute = () =>
  new Response(null, {
    status: 204,
    headers: {
      ...HEADERS,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
      'Access-Control-Max-Age': '86400',
    },
  });
/** Messages come in the main language, outside of the limits that the public site puts on lists. */
export const ALL: APIRoute = (context) =>
  withLanguage(mainLanguage(), false, () =>
    respond(context).catch((error) => {
      const { status, message } = explain(error);
      return send({ error: message }, status);
    }),
  );
