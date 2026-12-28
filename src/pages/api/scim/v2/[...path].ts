import type { APIRoute } from 'astro';
import { record } from '@/core/activity';
import { mainLanguage, withLanguage } from '@/core/i18n';
import { answerScim, isScimKey, ScimError } from '@/core/scim';

const TYPE = { 'Content-Type': 'application/scim+json; charset=utf-8', 'Cache-Control': 'no-store' };
const problem = (status: number, detail: string, kind?: string): Response =>
  new Response(
    JSON.stringify({
      schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'],
      status: String(status),
      detail,
      ...(kind ? { scimType: kind } : {}),
    }),
    { status, headers: { ...TYPE, ...(status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) } },
  );
/** Accounts kept by the system of a company (SCIM 2.0). */
export const ALL: APIRoute = ({ request, params, url, locals }) =>
  withLanguage(mainLanguage(), false, async () => {
    if (!isScimKey(request.headers.get('authorization'))) return problem(401, 'The key is missing or wrong');
    try {
      const body = ['POST', 'PUT', 'PATCH'].includes(request.method) ? await request.json().catch(() => null) : null;
      const { status, data } = await answerScim(request.method, params.path ?? '', url, body);
      if (request.method !== 'GET')
        await record({ id: null, name: 'SCIM' }, `${request.method} /${params.path} ${status}`, '/api/scim/v2', locals.address);
      return data === undefined ? new Response(null, { status }) : new Response(JSON.stringify(data), { status, headers: TYPE });
    } catch (error) {
      if (error instanceof ScimError) return problem(error.status, error.message, error.kind);
      console.error('[scim]', error);
      return problem(500, 'Something went wrong');
    }
  });
