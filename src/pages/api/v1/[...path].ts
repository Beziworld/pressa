import type { APIContext, APIRoute } from 'astro';
import { mainLanguage, withLanguage } from '@/core/i18n';
import { option } from '@/core/options';
import { about, authenticate, createEntry, deleteEntry, entryJson, explain, findEntry, listAuthors, listEntries, listTerms, mediaFolders, Refusal, searchMedia, updateEntry, uploadMedia } from '@/core/service';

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
 * GET    /api/v1/media                     library (with a key): search, folder, page, per_page; POST uploads the field `file` of a form
 * GET    /api/v1/folders                   folders of the library (with a key)
 */
async function respond({ params, url, request, locals }: APIContext): Promise<Response> {
  if (!option('api_rest')) throw new Refusal(404, 'To API jest wyłączone.');
  const [resource, name = '', key] = (params.path ?? '').split('/').filter(Boolean);
  const { method } = request;
  const access = await authenticate(request, locals.address, 'REST');
  const text = (param: string): string | undefined => url.searchParams.get(param) ?? undefined;
  const number = (param: string): number | undefined => Math.floor(Number(url.searchParams.get(param))) || undefined;

  if (!resource && method === 'GET') return send(about());
  if (resource === 'content') {
    if (method === 'POST' && !key) return send(await entryJson(access, await createEntry(access, name, await body(request)), true), 201);
    if (method === 'GET' && key) return send(await entryJson(access, await findEntry(access, name, key), true));
    if (method === 'PATCH' && key) return send(await entryJson(access, await updateEntry(access, name, key, await body(request)), true));
    if (method === 'DELETE' && key) {
      await deleteEntry(access, name, key);
      return new Response(null, { status: 204, headers: HEADERS });
    }
    if (method === 'GET') {
      const result = await listEntries(access, { type: name, search: text('search'), term: number('term'), author: number('author'), page: number('page'), per_page: number('per_page'), sort: text('sort'), order: text('order'), status: text('status'), language: text('language') });
      return send({ items: await Promise.all(result.posts.map((post) => entryJson(access, post, false))), page: result.page, pages: result.pages, total: result.total });
    }
  }
  if (resource === 'media' && !name && method === 'GET') return send(await searchMedia(access, { search: text('search'), folder: text('folder') === undefined ? undefined : Math.floor(Number(text('folder'))) || 0, page: number('page'), per_page: number('per_page') }));
  if (resource === 'media' && !name && method === 'POST') {
    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !(file instanceof File)) throw new Refusal(400, 'Wyślij plik w polu „file” formularza.');
    return send(await uploadMedia(access, file.name, Buffer.from(await file.arrayBuffer()), { alt: String(form.get('alt') ?? ''), title: String(form.get('title') ?? ''), folder: Math.floor(Number(form.get('folder'))) || undefined }), 201);
  }
  if (method === 'GET' && resource === 'folders') return send({ items: await mediaFolders(access) });
  if (method === 'GET' && resource === 'terms') return send({ items: await listTerms(name) });
  if (method === 'GET' && resource === 'authors') return send({ items: await listAuthors() });
  throw method === 'GET' ? new Refusal(404, 'Nie znaleziono zasobu.') : new Refusal(405, 'Ten adres nie obsługuje tej metody.');
}
async function body(request: Request): Promise<Record<string, unknown>> {
  const data: unknown = await request.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Refusal(400, 'Wyślij obiekt JSON.');
  return data as Record<string, unknown>;
}

export const OPTIONS: APIRoute = () => new Response(null, { status: 204, headers: { ...HEADERS, 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
/** Messages come in the main language, outside of the limits that the public site puts on lists. */
export const ALL: APIRoute = (context) =>
  withLanguage(mainLanguage(), false, () => respond(context).catch((error) => { const { status, message } = explain(error); return send({ error: message }, status); }));
